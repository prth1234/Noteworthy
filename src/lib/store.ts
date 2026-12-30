import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { activeNoteAfterRefresh } from "./noteHistory";
import { createAutoSaveScheduler, shouldConfirmSyncedEntry } from "./autoSave";
import type { Folder, Note, Settings, Tag } from "./types";
import { DEFAULT_SETTINGS } from "./types";
import { welcomeNote } from "./blocks";
import { migrateSmartUrl } from "./urls";
import { isTauri, uid } from "./utils";
import { readBrowserWorkspace, writeBrowserWorkspace } from "./browserWorkspace";

/*
 * Local cache for the Google Drive library:
 *
 *  - Inside Tauri (macOS .app): SQLite via @tauri-apps/plugin-sql.
 *    Schema: notes(id, title, body_md, tags, favorite, folder_id,
 *    created_at, updated_at) + FTS5 virtual table for instant search,
 *    plus folders / settings / tabs tables. See src-tauri/src/db.rs
 *    and the SQL bootstrap in `bootstrapSqlite()`.
 *  - In the browser: IndexedDB stores the library and sync queue atomically.
 *
 * Blocks are serialized to Markdown for storage (no proprietary lock-in:
 * every note exports cleanly to .md). This keeps the "Markdown
 * underneath, blocks on top" guarantee.
 */
import { blocksToMarkdown, isEffectivelyEmpty, markdownToBlocks, resolveNewNote } from "./blocks";
import { normalizeStyleSpans } from "./rich";
import {
  DriveUpdateError, clearGoogleAuth, deleteDriveNote, deleteVisibleMarkdownFile, ensureVisibleMarkdownFolder,
  getDataDir, getSharedDbUrl, getValidAccessToken, listAppDataFileMap, listAppDataNoteIds, listVisibleMarkdownFiles,
  noteContentHash, pickDataDir, pullDriveIndex, pullDriveNote, pushDriveIndex, pushDriveNote,
  readGoogleAuth, setDataDir, signInWithGoogle, upsertVisibleMarkdownFile, writeGoogleAuth,
  type DriveIndex, type DriveIndexEntry, type GoogleAuthState,
} from "./driveSync";
import {
  clearSyncEntries, deleteSyncQueueSqlite, enqueueSyncEntries, loadSyncQueueSqlite, markSyncEntriesFailed,
  readSyncQueueLocal, SYNC_QUEUE_SQL, upsertSyncQueueSqlite, writeSyncQueueLocal,
  type SavedContent, type SyncOp, type SyncQueueEntry, type SyncQueueMap,
} from "./syncQueue";

const LS_KEY = "noto.v1";
const SETTINGS_LS_KEY = "noto.settings.v1";

function readSettingsCache(): Partial<Settings> | null {
  try {
    const raw = localStorage.getItem(SETTINGS_LS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as Partial<Settings>) : null;
  } catch {
    return null;
  }
}

function writeSettingsCache(settings: Settings): void {
  try {
    localStorage.setItem(SETTINGS_LS_KEY, JSON.stringify(settings));
  } catch { /* quota or disabled storage */ }
}
const SMART_URL_MENTION_FLAG = "noto.smartUrlMention.v1";

/**
 * One-time carry-over: before "mention" existed, the inline chip was called
 * "bookmark". People who had that selected keep the exact behavior (now named
 * Mention); the bookmark card is something they opt into afterwards.
 */
function withMentionMigration<T extends { settings: Settings }>(p: T): T {
  try {
    if (localStorage.getItem(SMART_URL_MENTION_FLAG)) return p;
    localStorage.setItem(SMART_URL_MENTION_FLAG, "1");
  } catch { /* storage disabled: keep whatever is stored */ return p; }
  const next = migrateSmartUrl(p.settings.smartUrl, false);
  if (next === p.settings.smartUrl) return p;
  const migrated = { ...p, settings: { ...p.settings, smartUrl: next } };
  if (!web) writeSettingsCache(migrated.settings);
  return migrated;
}

const WEB_WELCOME_ID = "noteworthy-web-welcome";
const web = !isTauri();
export const TRASH_TTL_MS = 24 * 60 * 60 * 1000;

interface Persisted {
  notes: (Omit<Note, "blocks"> & { body: string })[];
  folders: Folder[];
  tags: Tag[];
  openTabs: string[];
  activeId: string | null;
  settings: Settings;
}

function seed(): Persisted {
  const w = welcomeNote();
  const { blocks: _omit, ...rest } = w;
  void _omit;
  if (web) rest.id = WEB_WELCOME_ID;
  return {
    notes: [{ ...rest, body: blocksToMarkdown(w.title, w.blocks, false) }],
    folders: [{ id: "quick", name: "Quick notes" }],
    tags: [],
    openTabs: [rest.id],
    activeId: rest.id,
    settings: DEFAULT_SETTINGS,
  };
}

function load(): Persisted {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) {
      const s = seed();
      if (!web) localStorage.setItem(LS_KEY, JSON.stringify(s));
      return s;
    }
    const p = JSON.parse(raw) as Persisted;
    if (!p.settings) p.settings = DEFAULT_SETTINGS;
    // One-time migration: notes auto-titled "Untitled" by older builds that
    // were never actually written in revert to empty titles (placeholder-only),
    // so the user never has to select-delete placeholder text again.
    let migrated = false;
    p.notes = (p.notes ?? []).map((n) => {
      let body = n.body ?? "";
      // Heal text stored before execCommand-style spans were understood.
      // Fenced code samples are left byte-identical.
      const parts = body.split(/(```[\s\S]*?```)/g);
      const healed = parts
        .map((part, i) => (i % 2 === 1 ? part : normalizeStyleSpans(part)))
        .join("");
      if (healed !== body) {
        migrated = true;
        body = healed;
      }
      let title = n.title;
      if (title === "Untitled" && isEffectivelyEmpty(body)) {
        migrated = true;
        title = "";
      }
      return { ...n, title, body };
    });
    const cachedSettings = !web ? readSettingsCache() : null;
    const out = withMentionMigration({ ...seed(), ...p, settings: { ...DEFAULT_SETTINGS, ...p.settings, ...(cachedSettings ?? {}) } });
    const cutoff = Date.now() - TRASH_TTL_MS;
    const beforeLen = out.notes.length;
    out.notes = out.notes.filter((n) => !n.deletedAt || n.deletedAt > cutoff);
    if (out.notes.length !== beforeLen) migrated = true;
    if (!Array.isArray(out.tags)) out.tags = [];
    // Default note icon moved to the first registry entry ("apps");
    // early installs stored the interim "squares" default — carry them over.
    if (out.settings.noteIcon === "squares") out.settings.noteIcon = "apps";
    try {
      if (out.settings.sidebarSelectionStyle === "highlight" && !localStorage.getItem("noto.squiggleDefault.v1")) {
        out.settings.sidebarSelectionStyle = "squiggle";
        migrated = true;
      }
      localStorage.setItem("noto.squiggleDefault.v1", "1");
    } catch { /* quota */ }
    if (migrated && !web) {
      try { localStorage.setItem(LS_KEY, JSON.stringify(out)); } catch { /* quota */ }
    }
    return out;
  } catch {
    return seed();
  }
}

export function useStore() {
  const [persisted, setRenderedState] = useState<Persisted>(() => web ? seed() : load());
  const stateRef = useRef(persisted);
  if (!web) stateRef.current = persisted;
  const [workspaceReady, setWorkspaceReady] = useState(!web);
  const [storageError, setStorageError] = useState<string | null>(null);
  const webReadyRef = useRef(false);
  const webAccountRef = useRef<string | null>(null);
  const webWriteScheduled = useRef(false);
  const syncQueueRef = useRef<SyncQueueMap>(new Map());
  const desktopQueueLoaded = useRef(false);
  if (!web && !desktopQueueLoaded.current) {
    syncQueueRef.current = readSyncQueueLocal();
    desktopQueueLoaded.current = true;
  }
  const flushBrowser = useCallback(async () => {
    webWriteScheduled.current = false;
    if (!webReadyRef.current) return;
    try {
      await writeBrowserWorkspace({
        library: stateRef.current,
        queue: Array.from(syncQueueRef.current.values()),
        account: webAccountRef.current,
      });
      setStorageError(null);
    } catch (error) {
      setStorageError("Noteworthy couldn’t save to this browser. Keep this tab open and download a backup from Settings → Data.");
      throw error;
    }
  }, []);
  const scheduleBrowserWrite = useCallback(() => {
    if (!webReadyRef.current || webWriteScheduled.current) return;
    webWriteScheduled.current = true;
    queueMicrotask(() => {
      if (webWriteScheduled.current) void flushBrowser().catch(() => {});
    });
  }, [flushBrowser]);
  const setPersisted = useCallback((value: Persisted | ((previous: Persisted) => Persisted)) => {
    const next = typeof value === "function" ? value(stateRef.current) : value;
    stateRef.current = next;
    tagsRef.current = next.tags ?? [];
    setRenderedState(next);
    if (web) scheduleBrowserWrite();
  }, [scheduleBrowserWrite]);
  const [query, setQuery] = useState("");
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Synchronous mirror for pre-patch validation (updaters must stay pure).
  const tagsRef = useRef<Tag[]>(persisted.tags ?? []);
  tagsRef.current = persisted.tags ?? [];
  const autoSaveEnabled = persisted.settings.autoSave ?? true;
  const autoSaveRef = useRef(autoSaveEnabled);
  autoSaveRef.current = autoSaveEnabled;
  // Undo history per note (previous title+body snapshots, capped).
  const historyRef = useRef<Record<string, { title: string; body: string }[]>>({});
  const skipNextWrite = useRef(false);
  const [refreshSeq, setRefreshSeq] = useState(0);
  const [auth, setAuth] = useState<GoogleAuthState | null>(null);
  const [authLoaded, setAuthLoaded] = useState(false);
  const [driveLoaded, setDriveLoaded] = useState(false);
  const [syncStatus, setSyncStatus] = useState<"idle" | "syncing" | "error">("idle");
  const [syncError, setSyncError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(() => {
    try {
      const raw = Number(localStorage.getItem("noto.last_synced_at.v1"));
      return Number.isFinite(raw) && raw > 0 ? raw : null;
    } catch { return null; }
  });
  const markSynced = useCallback(() => {
    const now = Date.now();
    setLastSyncedAt(now);
    try { localStorage.setItem("noto.last_synced_at.v1", String(now)); } catch { /* quota */ }
  }, []);
  const clearLastSynced = useCallback(() => {
    setLastSyncedAt(null);
    try { localStorage.removeItem("noto.last_synced_at.v1"); } catch { /* quota */ }
  }, []);
  const [hydratingId, setHydratingId] = useState<string | null>(null);
  const [dataDir, setDataDirState] = useState<string | null>(null);
  const authRef = useRef<GoogleAuthState | null>(null);
  authRef.current = auth;
  const [pendingSyncIds, setPendingSyncIds] = useState<Set<string>>(
    () => new Set(Array.from(syncQueueRef.current.values()).filter((e) => e.op === "upsert").map((e) => e.noteId)),
  );
  const refreshPendingSyncIds = useCallback(() => {
    setPendingSyncIds(
      new Set(Array.from(syncQueueRef.current.values()).filter((e) => e.op === "upsert").map((e) => e.noteId)),
    );
  }, []);
  const driveIndexFileIdRef = useRef<string | null>(null);
  const noteFileIdMapRef = useRef<Map<string, string>>(new Map());
  const visibleFolderIdRef = useRef<string | null>(null);
  const visibleMdFileMapRef = useRef<Map<string, { fileId: string; name: string }> | null>(null);
  const baseSyncedUpdatedAtRef = useRef<Map<string, number>>(new Map());
  const syncingRef = useRef(false);
  const pushingRef = useRef(false);
  const repushRef = useRef(false);
  const pendingSyncAfterPushRef = useRef(false);
  const pendingPushAfterSyncRef = useRef(false);
  const pushDirtyNotesRef = useRef<() => Promise<boolean>>(() => Promise.resolve(true));
  const syncDriveNowRef = useRef<() => Promise<void>>(() => Promise.resolve());
  const autoSaveSchedulerRef = useRef<ReturnType<typeof createAutoSaveScheduler> | null>(null);
  if (!autoSaveSchedulerRef.current) {
    autoSaveSchedulerRef.current = createAutoSaveScheduler(() => {
      void pushDirtyNotesRef.current();
    });
  }
  useEffect(() => () => { autoSaveSchedulerRef.current?.cancel(); }, []);

  useEffect(() => {
    if (web) return;
    if (skipNextWrite.current) {
      skipNextWrite.current = false;
      return;
    }
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      try { localStorage.setItem(LS_KEY, JSON.stringify(persisted)); } catch { /* quota */ }
      // When running inside Tauri, mirror to SQLite (fire-and-forget).
      void mirrorToSqlite(persisted);
    }, 200);
  }, [persisted]);

  // Hydrate from shared SQLite (noto.db) on startup and window focus so
  // Noteworthy and Noteworthy Aer share the exact same live note library.
  useEffect(() => {
    if (!isTauri()) return;
    let alive = true;
    const syncIn = async (preserveSelection = false) => {
      const fromDb = await loadFromSqlite(stateRef.current, preserveSelection);
      if (!alive || !fromDb) return;
      const seen = new Set(fromDb.notes.map((n) => n.id));
      const merged = [...fromDb.notes];
      const now = Date.now();
      for (const local of stateRef.current.notes) {
        if (!seen.has(local.id) && (syncQueueRef.current.get(local.id)?.op === "upsert" || now - local.createdAt < 5000)) {
          seen.add(local.id);
          merged.unshift(local);
        }
      }
      const curActive = stateRef.current.activeId;
      const activeId = curActive && merged.some((n) => n.id === curActive && !n.deletedAt) ? curActive : fromDb.activeId;
      const next: Persisted = { ...fromDb, notes: merged, activeId };
      skipNextWrite.current = true;
      try { localStorage.setItem(LS_KEY, JSON.stringify(next)); } catch { /* quota */ }
      stateRef.current = next;
      setPersisted(next);
    };
    void syncIn(false);
    const onFocus = () => { if (!authRef.current?.accessToken) void syncIn(true); };
    window.addEventListener("focus", onFocus);
    return () => { alive = false; window.removeEventListener("focus", onFocus); };
  }, []);

  const hideLocalUntilDrive = !web && (!authLoaded || (!!auth?.accessToken && !driveLoaded && syncStatus !== "error"));

  const notes: Note[] = useMemo(
    () =>
      hideLocalUntilDrive
        ? []
        : persisted.notes
            .filter((n) => !n.deletedAt)
        .map((n) => ({
          id: n.id, title: n.title, tags: n.tags ?? [], favorite: !!n.favorite,
          pinned: !!n.pinned,
          icon: n.icon ?? null,
          fullWidth: n.fullWidth,
          locked: !!n.locked,
          folderId: n.folderId ?? null, parentId: n.parentId ?? null, createdAt: n.createdAt, updatedAt: n.updatedAt,
          pendingRemote: n.pendingRemote,
          blocks: markdownToBlocks(n.body ?? "", n.title),
        })),
    [persisted.notes, hideLocalUntilDrive],
  );

  const trashedNotes = useMemo(() => {
    if (hideLocalUntilDrive) return [];
    const cutoff = Date.now() - TRASH_TTL_MS;
    return persisted.notes
      .filter((n): n is typeof n & { deletedAt: number } => !!n.deletedAt && n.deletedAt > cutoff)
      .sort((a, b) => b.deletedAt - a.deletedAt)
      .map((n) => ({
        id: n.id,
        title: n.title,
        deletedAt: n.deletedAt,
        icon: n.icon,
        tags: n.tags,
        favorite: n.favorite,
        pinned: n.pinned,
        fullWidth: n.fullWidth,
        locked: true,
        folderId: n.folderId ?? null,
        parentId: n.parentId ?? null,
        createdAt: n.createdAt,
        updatedAt: n.updatedAt,
        pendingRemote: n.pendingRemote,
        blocks: markdownToBlocks(n.body ?? "", n.title),
      }));
  }, [persisted.notes, hideLocalUntilDrive]);

  const patch = setPersisted;

  const activeNote = notes.find((n) => n.id === persisted.activeId) ?? null;

  const toDriveEntry = (n: Persisted["notes"][number]): DriveIndexEntry => ({
    id: n.id,
    title: n.title,
    createdAt: n.createdAt,
    updatedAt: n.updatedAt,
    deletedAt: n.deletedAt ?? undefined,
    pinned: n.pinned,
    favorite: n.favorite,
    tags: n.tags,
    fullWidth: n.fullWidth,
    locked: !!n.locked,
    icon: n.icon,
    parentId: n.parentId ?? null,
    hash: noteContentHash(n.title, n.body ?? ""),
  });

  const queueWriteRef = useRef(Promise.resolve());
  const persistQueueUpsert = useCallback((entries: SyncQueueEntry[]) => {
    if (web) return scheduleBrowserWrite();
    writeSyncQueueLocal(syncQueueRef.current);
    if (entries.length === 0) return;
    queueWriteRef.current = queueWriteRef.current.then(async () => {
      try {
        const { default: Database } = await import("@tauri-apps/plugin-sql");
        const db = await Database.load(await getSharedDbUrl());
        await upsertSyncQueueSqlite(db, entries);
      } catch { /* fallback to localStorage */ }
    });
  }, [scheduleBrowserWrite]);

  const persistQueueDelete = useCallback((ids: string[], expectedRevision?: number) => {
    if (web) return scheduleBrowserWrite();
    writeSyncQueueLocal(syncQueueRef.current);
    if (ids.length === 0) return;
    queueWriteRef.current = queueWriteRef.current.then(async () => {
      try {
        const { default: Database } = await import("@tauri-apps/plugin-sql");
        const db = await Database.load(await getSharedDbUrl());
        await deleteSyncQueueSqlite(db, ids, expectedRevision);
      } catch { /* fallback to localStorage */ }
    });
  }, [scheduleBrowserWrite]);

  const mirrorVisibleMarkdownNotes = useCallback(async (token: string, ops: { id: string; op: SyncOp }[]) => {
    try {
      if (!visibleFolderIdRef.current) {
        visibleFolderIdRef.current = await ensureVisibleMarkdownFolder(token);
      }
      const folderId = visibleFolderIdRef.current;
      if (!folderId) return;
      if (!visibleMdFileMapRef.current) {
        visibleMdFileMapRef.current = await listVisibleMarkdownFiles(token, folderId);
      }
      const mdMap = visibleMdFileMapRef.current;
      const missing = stateRef.current.notes
        .filter((x) => !x.deletedAt && !x.pendingRemote && !mdMap.has(x.id))
        .map((x) => ({ id: x.id, op: "upsert" as SyncOp }));
      const targets = ops.length === 0 ? missing : [
        ...ops,
        ...missing.filter((m) => !ops.some((o) => o.id === m.id)),
      ];
      for (const item of targets) {
        const existing = mdMap.get(item.id) ?? null;
        const n = stateRef.current.notes.find((x) => x.id === item.id);
        if (item.op === "delete" || !n || n.deletedAt) {
          if (existing) {
            await deleteVisibleMarkdownFile(token, existing.fileId);
            mdMap.delete(item.id);
          }
          continue;
        }
        const updated = await upsertVisibleMarkdownFile(token, folderId, n.id, n.title, n.body ?? "", existing);
        if (updated) mdMap.set(n.id, updated);
      }
    } catch { /* best-effort visible markdown mirror */ }
  }, []);

  const pushDirtyNotes = useCallback(async (): Promise<boolean> => {
    autoSaveSchedulerRef.current?.cancel();
    const curAuth = authRef.current;
    if (!curAuth?.accessToken || syncQueueRef.current.size === 0) return true;
    if (web && !navigator.onLine) return false;
    if (syncingRef.current) {
      pendingPushAfterSyncRef.current = true;
      return false;
    }
    if (pushingRef.current) {
      repushRef.current = true;
      return true;
    }
    pushingRef.current = true;
    const pending = Array.from(syncQueueRef.current.values());
    // Once an upload starts its outcome may be uncertain. Don't discard a
    // later edit based on the revision that was saved before this attempt.
    for (const entry of pending) delete entry.savedContent;
    const ids = pending.map((e) => e.noteId);
    setSyncStatus("syncing");
    try {
      if (web) await flushBrowser();
      const { token, auth: nextAuth } = await getValidAccessToken(curAuth);
      if (nextAuth !== authRef.current) setAuth(nextAuth);
      const noteOps = pending.filter((e) => e.op !== "index");
      const needsFileMap =
        !driveIndexFileIdRef.current ||
        noteOps.some(
          (e) =>
            !noteFileIdMapRef.current.has(e.noteId) &&
            (e.op === "delete" || baseSyncedUpdatedAtRef.current.has(e.noteId)),
        );
      const [fileMap, { fileId: remoteIdxId, index: remoteIdx }] = await Promise.all([
        needsFileMap ? listAppDataFileMap(token) : Promise.resolve(null),
        pullDriveIndex(token, driveIndexFileIdRef.current),
      ]);
      if (fileMap) {
        for (const [name, fid] of fileMap.entries()) {
          if (name.startsWith("note-") && name.endsWith(".json")) {
            noteFileIdMapRef.current.set(name.slice(5, -5), fid);
          } else if (name === "noteworthy-index.json" && !driveIndexFileIdRef.current) {
            driveIndexFileIdRef.current = fid;
          }
        }
      }
      if (remoteIdxId) driveIndexFileIdRef.current = remoteIdxId;

      const uploadedRevs = new Map<string, number | undefined>();
      const uploadedEntries = new Map<string, DriveIndexEntry>();
      const localTags = stateRef.current.tags;

      const uploadNote = async (entry: SyncQueueEntry) => {
        const knownId = noteFileIdMapRef.current.get(entry.noteId) ?? null;
        const snapshotRev = syncQueueRef.current.get(entry.noteId)?.updatedAt;
        if (entry.op === "delete") {
          await deleteDriveNote(token, entry.noteId, knownId);
          noteFileIdMapRef.current.delete(entry.noteId);
          uploadedRevs.set(entry.noteId, snapshotRev);
          baseSyncedUpdatedAtRef.current.delete(entry.noteId);
          return;
        }
        const n = stateRef.current.notes.find((x) => x.id === entry.noteId);
        if (!n) {
          uploadedRevs.set(entry.noteId, snapshotRev);
          return;
        }
        const driveEntry = toDriveEntry(n);
        const payload = { ...driveEntry, body: n.body ?? "" };
        let savedFileId: string;
        try {
          savedFileId = await pushDriveNote(token, payload, web ? knownId ?? undefined : knownId);
        } catch (err) {
          if (!knownId || !(err instanceof DriveUpdateError) || err.status !== 404) throw err;
          noteFileIdMapRef.current.delete(entry.noteId);
          savedFileId = await pushDriveNote(token, payload, undefined);
        }
        noteFileIdMapRef.current.set(n.id, savedFileId);
        uploadedRevs.set(entry.noteId, snapshotRev);
        uploadedEntries.set(n.id, driveEntry);
        baseSyncedUpdatedAtRef.current.set(n.id, n.updatedAt);
      };

      // Keep four requests in flight without waiting for the slowest in a batch.
      let nextUpload = 0;
      const uploads = await Promise.allSettled(
        Array.from({ length: Math.min(4, noteOps.length) }, async () => {
          while (nextUpload < noteOps.length) {
            await uploadNote(noteOps[nextUpload++]);
          }
        }),
      );
      const failedUpload = uploads.find((result) => result.status === "rejected");
      if (failedUpload?.status === "rejected") throw failedUpload.reason;

      for (const e of pending) {
        if (e.op === "index") uploadedRevs.set(e.noteId, e.updatedAt);
      }

      // Merge remote index with only the entries uploaded in this push so a
      // stale local snapshot can never overwrite a newer remote index entry.
      const mergedMap = new Map<string, DriveIndexEntry>();
      for (const r of remoteIdx.notes) {
        if (syncQueueRef.current.get(r.id)?.op === "delete" || pendingDbDeletes.has(r.id)) continue;
        mergedMap.set(r.id, r);
      }
      for (const [id, entry] of uploadedEntries) {
        mergedMap.set(id, entry);
      }

      const nextIndex: DriveIndex = {
        rev: Date.now(),
        notes: Array.from(mergedMap.values()),
        tags: web
          ? uploadedRevs.has("__index__") ? localTags : remoteIdx.tags
          : stateRef.current.tags ?? remoteIdx.tags ?? [],
      };
      driveIndexFileIdRef.current = await pushDriveIndex(token, nextIndex, driveIndexFileIdRef.current);
      void mirrorVisibleMarkdownNotes(token, noteOps.map((e) => ({ id: e.noteId, op: e.op })));
      const confirmedIds = pending
        .filter((e) => uploadedRevs.has(e.noteId) && shouldConfirmSyncedEntry(syncQueueRef.current.get(e.noteId), uploadedRevs.get(e.noteId)))
        .map((e) => e.noteId);
      clearSyncEntries(syncQueueRef.current, confirmedIds);
      refreshPendingSyncIds();
      persistQueueDelete(confirmedIds);
      setSyncStatus("idle");
      setSyncError(null);
      markSynced();
      if (!visibleMdFileMapRef.current) {
        void mirrorVisibleMarkdownNotes(token, []);
      }
      return true;
    } catch (e) {
      if (web && authRef.current !== curAuth) return false;
      const msg = e instanceof Error ? e.message : "Sync failed";
      const failed = markSyncEntriesFailed(syncQueueRef.current, ids, msg);
      persistQueueUpsert(failed);
      setSyncStatus("error");
      setSyncError(msg);
      return false;
    } finally {
      pushingRef.current = false;
      const repush = repushRef.current;
      repushRef.current = false;
      if (repush && syncQueueRef.current.size > 0) {
        void pushDirtyNotes();
      } else if (pendingSyncAfterPushRef.current) {
        pendingSyncAfterPushRef.current = false;
        void syncDriveNowRef.current();
      }
    }
  }, [flushBrowser, persistQueueDelete, persistQueueUpsert, refreshPendingSyncIds]);
  pushDirtyNotesRef.current = pushDirtyNotes;

  const markDirty = useCallback((ids: string[], op: SyncOp = "upsert", autoPush = false, savedContent?: SavedContent) => {
    const entries = enqueueSyncEntries(syncQueueRef.current, ids, op);
    if (entries.length === 0) return;
    if (savedContent) entries[0].savedContent = savedContent;
    if (!web) {
      try { localStorage.setItem(LS_KEY, JSON.stringify(stateRef.current)); } catch { /* quota */ }
    }
    refreshPendingSyncIds();
    persistQueueUpsert(entries);
    if (!authRef.current?.accessToken) return;
    if (autoPush) {
      autoSaveSchedulerRef.current?.cancel();
      void pushDirtyNotes();
      return;
    }
    if (web || autoSaveRef.current) {
      autoSaveSchedulerRef.current?.schedule();
    }
  }, [persistQueueUpsert, pushDirtyNotes, refreshPendingSyncIds]);

  const flushAutoSave = useCallback(() => {
    window.dispatchEvent(new Event("noto:flush-editor"));
    if ((web || autoSaveRef.current) && syncQueueRef.current.size > 0 && authRef.current?.accessToken) {
      autoSaveSchedulerRef.current?.cancel();
      void pushDirtyNotes();
    }
  }, [pushDirtyNotes]);

  const saveNote = useCallback(async (_id?: string | null) => {
    window.dispatchEvent(new Event("noto:flush-editor"));
    autoSaveSchedulerRef.current?.cancel();
    if (web) await flushBrowser().catch(() => {});
    if (syncQueueRef.current.size > 0 && authRef.current?.accessToken) {
      await pushDirtyNotes();
    }
  }, [flushBrowser, pushDirtyNotes]);

  const hydrateRemoteNote = useCallback(async (noteId: string, knownFileId?: string | null) => {
    const curAuth = authRef.current;
    if (!curAuth?.accessToken) return;
    const startUpdatedAt = stateRef.current.notes.find((n) => n.id === noteId)?.updatedAt ?? 0;
    setHydratingId(noteId);
    try {
      const { token, auth: nextAuth } = await getValidAccessToken(curAuth);
      if (nextAuth !== authRef.current) setAuth(nextAuth);
      const remote = await pullDriveNote(token, noteId, knownFileId);
      if (remote) {
        const curLocal = stateRef.current.notes.find((n) => n.id === noteId);
        if (
          syncQueueRef.current.has(noteId) ||
          (curLocal && !curLocal.pendingRemote && curLocal.updatedAt > Math.max(startUpdatedAt, remote.updatedAt))
        ) {
          return;
        }
        baseSyncedUpdatedAtRef.current.set(noteId, remote.updatedAt);
        setPersisted((p) => ({
          ...p,
          notes: p.notes.map((n) =>
            n.id === noteId && !syncQueueRef.current.has(noteId)
              ? {
                  ...n,
                  title: remote.title,
                  body: remote.body,
                  updatedAt: remote.updatedAt,
                  deletedAt: remote.deletedAt ?? null,
                  pinned: !!remote.pinned,
                  favorite: !!remote.favorite,
                  tags: remote.tags ?? [],
                  fullWidth: remote.fullWidth,
                  locked: !!remote.locked,
                  icon: remote.icon ?? null,
                  parentId: remote.parentId ?? null,
                  pendingRemote: false,
                }
              : n,
          ),
        }));
      }
    } catch {
      /* keep cached copy and pendingRemote flag so a future sync/click retries */
    } finally {
      setHydratingId((cur) => (cur === noteId ? null : cur));
    }
  }, []);

  const syncDriveNow = useCallback(async () => {
    const curAuth = authRef.current;
    if (!curAuth?.accessToken || syncingRef.current || (web && !navigator.onLine)) return;
    if (pushingRef.current) {
      pendingSyncAfterPushRef.current = true;
      return;
    }
    syncingRef.current = true;
    let syncSucceeded = false;
    setSyncStatus("syncing");
    try {
      const { token, auth: nextAuth } = await getValidAccessToken(curAuth);
      if (nextAuth !== authRef.current) setAuth(nextAuth);
      const { fileId, index } = await pullDriveIndex(token);
      if (web && authRef.current !== curAuth) return;
      driveIndexFileIdRef.current = fileId;

      const localMap = new Map(stateRef.current.notes.map((n) => [n.id, n]));
      const remoteIds = new Set(index.notes.map((r) => r.id));
      const toFetch: string[] = [];
      const nextNotes: Persisted["notes"] = [];

      if (fileId && index.notes.length > 0) {
        for (const r of index.notes) {
          const queued = syncQueueRef.current.get(r.id);
          if (queued?.op === "delete") {
            continue;
          }
          const local = localMap.get(r.id);
          if (local && queued) {
            nextNotes.push(local);
            continue;
          }
          const localHash = local ? noteContentHash(local.title, local.body ?? "") : "";
          const metaChanged = !!local && (
            local.title !== r.title ||
            !!local.pinned !== !!r.pinned ||
            !!local.favorite !== !!r.favorite ||
            !!local.locked !== !!r.locked ||
            (local.parentId ?? null) !== (r.parentId ?? null) ||
            (local.deletedAt ?? null) !== (r.deletedAt ?? null) ||
            (local.icon ?? null) !== (r.icon ?? null) ||
            local.fullWidth !== r.fullWidth ||
            JSON.stringify(local.tags ?? []) !== JSON.stringify(r.tags ?? [])
          );
          if (!local || (r.hash !== localHash && r.updatedAt >= local.updatedAt) || local.pendingRemote) {
            if (local && r.hash === localHash) baseSyncedUpdatedAtRef.current.set(r.id, r.updatedAt);
            nextNotes.push({
              id: r.id,
              title: r.title,
              body: local?.body ?? "",
              tags: r.tags ?? [],
              favorite: !!r.favorite,
              pinned: !!r.pinned,
              icon: r.icon ?? null,
              parentId: r.parentId ?? null,
              fullWidth: r.fullWidth,
              locked: !!r.locked,
              folderId: local?.folderId ?? "quick",
              createdAt: r.createdAt,
              updatedAt: r.updatedAt,
              deletedAt: r.deletedAt ?? null,
              pendingRemote: !local || r.hash !== localHash || !!local.pendingRemote,
            });
            if (!local || r.hash !== localHash || local.pendingRemote) {
              toFetch.push(r.id);
            }
          } else if (metaChanged && r.updatedAt >= local.updatedAt) {
            baseSyncedUpdatedAtRef.current.set(r.id, r.updatedAt);
            nextNotes.push({
              ...local,
              title: r.title,
              tags: r.tags ?? [],
              favorite: !!r.favorite,
              pinned: !!r.pinned,
              icon: r.icon ?? null,
              parentId: r.parentId ?? null,
              fullWidth: r.fullWidth,
              locked: !!r.locked,
              updatedAt: r.updatedAt,
              deletedAt: r.deletedAt ?? null,
            });
          } else {
            baseSyncedUpdatedAtRef.current.set(r.id, r.updatedAt);
            nextNotes.push(local);
            if (r.hash !== localHash && local.updatedAt > r.updatedAt) {
              const entries = enqueueSyncEntries(syncQueueRef.current, [r.id], "upsert");
              refreshPendingSyncIds();
              persistQueueUpsert(entries);
            }
          }
        }
        // Recover any orphaned note-<id>.json files if index was clobbered to a tiny list
        if (index.notes.length <= 2) {
          const allDriveIds = await listAppDataNoteIds(token);
          const missingIds = allDriveIds.filter((id) => !remoteIds.has(id) && syncQueueRef.current.get(id)?.op !== "delete");
          if (missingIds.length > 0) {
            const fMap = await listAppDataFileMap(token);
            for (let i = 0; i < missingIds.length; i += 4) {
              const batch = await Promise.all(
                missingIds.slice(i, i + 4).map((id) => pullDriveNote(token, id, fMap.get(`note-${id}.json`) ?? null)),
              );
              for (const remote of batch) {
                if (!remote) continue;
                remoteIds.add(remote.id);
                nextNotes.push({
                  id: remote.id,
                  title: remote.title,
                  body: remote.body,
                  tags: remote.tags ?? [],
                  favorite: !!remote.favorite,
                  pinned: !!remote.pinned,
                  icon: remote.icon ?? null,
                  parentId: remote.parentId ?? null,
                  fullWidth: remote.fullWidth,
                  locked: !!remote.locked,
                  folderId: "quick",
                  createdAt: remote.createdAt,
                  updatedAt: remote.updatedAt,
                  deletedAt: remote.deletedAt ?? null,
                });
              }
            }
            const recoveredEntries = nextNotes.filter((note) => missingIds.includes(note.id)).map(toDriveEntry);
            driveIndexFileIdRef.current = await pushDriveIndex(
              token,
              { rev: Date.now(), notes: [...index.notes, ...recoveredEntries], tags: index.tags ?? stateRef.current.tags ?? [] },
              fileId,
            );
          }
        }
        // Keep unsynced local notes that are queued in the durable sync queue
        for (const local of stateRef.current.notes) {
          if (!remoteIds.has(local.id) && syncQueueRef.current.get(local.id)?.op === "upsert") {
            nextNotes.push(local);
          }
        }
        setPersisted((p) => {
          const mergedNotes = nextNotes.filter((n) => syncQueueRef.current.get(n.id)?.op !== "delete");
          const positions = new Map(mergedNotes.map((n, index) => [n.id, index]));
          for (const local of p.notes) {
            const queued = syncQueueRef.current.get(local.id);
            if (queued?.op !== "upsert") continue;
            const index = positions.get(local.id);
            if (index !== undefined) mergedNotes[index] = local;
            else mergedNotes.push(local);
          }
          const nextTags = index.tags && !syncQueueRef.current.has("__index__")
            ? index.tags.map((t) => ({ id: t.id, name: t.name, icon: t.icon ?? "dot" }))
            : p.tags;
          const nextActive = activeNoteAfterRefresh(p, mergedNotes);
          return {
            ...p,
            notes: mergedNotes,
            tags: nextTags,
            activeId: nextActive,
            openTabs: p.openTabs.filter((id) => mergedNotes.some((n) => n.id === id && !n.deletedAt)),
          };
        });
        setDriveLoaded(true);
      } else {
        // Check if orphaned note-<id>.json files already exist on Drive before assuming empty
        const orphanIds = await listAppDataNoteIds(token);
        if (orphanIds.length > 0) {
          const recovered: Persisted["notes"] = [];
          for (let i = 0; i < orphanIds.length; i += 6) {
            const batch = await Promise.all(orphanIds.slice(i, i + 6).map((id) => pullDriveNote(token, id)));
            for (const remote of batch) {
              if (!remote || syncQueueRef.current.get(remote.id)?.op === "delete") continue;
              recovered.push({
                id: remote.id,
                title: remote.title,
                body: remote.body,
                tags: remote.tags ?? [],
                favorite: !!remote.favorite,
                pinned: !!remote.pinned,
                icon: remote.icon ?? null,
                parentId: remote.parentId ?? null,
                fullWidth: remote.fullWidth,
                locked: !!remote.locked,
                folderId: "quick",
                createdAt: remote.createdAt,
                updatedAt: remote.updatedAt,
                deletedAt: remote.deletedAt ?? null,
              });
            }
          }
          for (const local of stateRef.current.notes) {
            if (syncQueueRef.current.get(local.id)?.op === "upsert" && !recovered.some((r) => r.id === local.id)) {
              recovered.push(local);
            }
          }
          setPersisted((p) => {
            const nextActive = activeNoteAfterRefresh(p, recovered);
            return { ...p, notes: recovered, activeId: nextActive, openTabs: nextActive ? [nextActive] : [] };
          });
          driveIndexFileIdRef.current = await pushDriveIndex(token, { rev: Date.now(), notes: recovered.map(toDriveEntry), tags: stateRef.current.tags ?? [] }, null);
        } else if (!fileId && stateRef.current.notes.length <= 1 && syncQueueRef.current.size === 0) {
          // Brand-new Google Drive user with no pending local changes: Drive starts empty as ground truth
          setPersisted((p) => ({ ...p, notes: [], tags: [], openTabs: [], activeId: null }));
          driveIndexFileIdRef.current = await pushDriveIndex(token, { rev: Date.now(), notes: [], tags: [] }, null);
        }
        setDriveLoaded(true);
      }

      const fileMap = toFetch.length > 0 ? await listAppDataFileMap(token) : null;
      const active = stateRef.current.activeId;
      if (active && toFetch.includes(active)) {
        await hydrateRemoteNote(active, fileMap?.get(`note-${active}.json`) ?? null);
      }

      const rest = toFetch.filter((id) => id !== active);
      for (let i = 0; i < rest.length; i += 3) {
        await Promise.all(rest.slice(i, i + 3).map((id) => hydrateRemoteNote(id, fileMap?.get(`note-${id}.json`) ?? null)));
      }

      setSyncStatus("idle");
      setSyncError(null);
      markSynced();
      syncSucceeded = true;
      if (!visibleMdFileMapRef.current) {
        void mirrorVisibleMarkdownNotes(token, []);
      }
    } catch (e) {
      if (!web || authRef.current === curAuth) {
        setSyncStatus("error");
        setSyncError(e instanceof Error ? e.message : "Sync failed");
      }
      return;
    } finally {
      syncingRef.current = false;
      const wantPush = pendingPushAfterSyncRef.current;
      pendingPushAfterSyncRef.current = false;
      if ((wantPush || (syncSucceeded && (web || autoSaveRef.current))) && syncQueueRef.current.size > 0) {
        void pushDirtyNotes();
      }
    }
  }, [hydrateRemoteNote, persistQueueUpsert, pushDirtyNotes, refreshPendingSyncIds, setPersisted]);
  syncDriveNowRef.current = syncDriveNow;

  useEffect(() => {
    const flushForSuspend = () => {
      window.dispatchEvent(new Event("noto:flush-editor"));
      if (web) {
        if (webWriteScheduled.current) void flushBrowser().catch(() => {});
        if (syncQueueRef.current.size > 0 && authRef.current?.accessToken) {
          autoSaveSchedulerRef.current?.cancel();
          void pushDirtyNotes();
        }
        return;
      }
      if (saveTimer.current) {
        clearTimeout(saveTimer.current);
        saveTimer.current = null;
      }
      try { localStorage.setItem(LS_KEY, JSON.stringify(stateRef.current)); } catch { /* quota */ }
      writeSyncQueueLocal(syncQueueRef.current);
      if (isTauri()) void mirrorToSqlite(stateRef.current);
      if (autoSaveRef.current && syncQueueRef.current.size > 0 && authRef.current?.accessToken) {
        autoSaveSchedulerRef.current?.cancel();
        void pushDirtyNotes();
      }
    };
    const handleResume = () => {
      if (!authRef.current?.accessToken) return;
      if (web) {
        void syncDriveNow();
        return;
      }
      if (autoSaveRef.current && syncQueueRef.current.size > 0) {
        autoSaveSchedulerRef.current?.cancel();
        void pushDirtyNotes().then((ok) => {
          if (ok) void syncDriveNow();
        });
      } else {
        void syncDriveNow();
      }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") flushForSuspend();
      else if (document.visibilityState === "visible") handleResume();
    };
    window.addEventListener("pagehide", flushForSuspend);
    window.addEventListener("pageshow", handleResume);
    window.addEventListener("online", handleResume);
    document.addEventListener("visibilitychange", onVisibilityChange);
    const poll = web ? window.setInterval(() => {
      if (document.visibilityState === "visible" && authRef.current && authRef.current.expiresAt > Date.now() + 60_000) handleResume();
    }, 60_000) : undefined;
    return () => {
      if (poll !== undefined) clearInterval(poll);
      window.removeEventListener("pagehide", flushForSuspend);
      window.removeEventListener("pageshow", handleResume);
      window.removeEventListener("online", handleResume);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [flushBrowser, pushDirtyNotes, syncDriveNow]);

  useEffect(() => {
    let alive = true;
    const init = async () => {
      if (web) {
        try {
          const saved = await readBrowserWorkspace<Persisted>();
          if (!alive) return;
          if (saved) {
            stateRef.current = withMentionMigration(saved.library);
            syncQueueRef.current = new Map(saved.queue.map((entry) => [entry.noteId, entry]));
            webAccountRef.current = saved.account;
          } else {
            stateRef.current = load();
            syncQueueRef.current = readSyncQueueLocal();
            try { webAccountRef.current = localStorage.getItem("noto.auth_email")?.toLowerCase() ?? null; }
            catch { /* Legacy storage unavailable. */ }
          }
          webReadyRef.current = true;
          setRenderedState(stateRef.current);
          refreshPendingSyncIds();
          if (!saved) {
            await flushBrowser();
            try {
              localStorage.removeItem(LS_KEY);
              localStorage.removeItem("noto.sync_queue.v1");
              localStorage.removeItem("noto.google_auth.v1");
              localStorage.removeItem("noto.auth_email");
            } catch { /* Migration already committed. */ }
          }
          if (!alive) return;
          setWorkspaceReady(true);
          const auth = await readGoogleAuth();
          if (!alive) return;
          if (auth && auth.email === webAccountRef.current) {
            authRef.current = auth;
            setAuth(auth);
            void syncDriveNow();
          }
        } catch {
          setStorageError("Noteworthy couldn’t open browser storage. Allow site data and reload to open your workspace.");
        } finally {
          if (alive) setAuthLoaded(true);
        }
        return;
      }
      if (isTauri()) {
        try {
          const { default: Database } = await import("@tauri-apps/plugin-sql");
          const db = await Database.load(await getSharedDbUrl());
          await loadSyncQueueSqlite(db, syncQueueRef.current);
          refreshPendingSyncIds();
          writeSyncQueueLocal(syncQueueRef.current);
        } catch { /* fallback to localStorage queue */ }
        void getDataDir().then((d) => { if (alive) setDataDirState(d); });
        const fromDb = await loadFromSqlite(stateRef.current, false);
        if (alive && fromDb) {
          skipNextWrite.current = true;
          try { localStorage.setItem(LS_KEY, JSON.stringify(fromDb)); } catch { /* quota */ }
          stateRef.current = fromDb;
          setPersisted(fromDb);
        }
      }
      const a = await readGoogleAuth();
      if (!alive) return;
      if (a?.email) {
        const prevEmail = localStorage.getItem("noto.auth_email");
        if (prevEmail && prevEmail !== a.email) {
          syncQueueRef.current.clear();
          baseSyncedUpdatedAtRef.current.clear();
          driveIndexFileIdRef.current = null;
      noteFileIdMapRef.current.clear();
      visibleFolderIdRef.current = null;
      visibleMdFileMapRef.current = null;
          refreshPendingSyncIds();
          writeSyncQueueLocal(syncQueueRef.current);
          setPersisted((p) => ({ ...p, notes: [], tags: [], openTabs: [], activeId: null }));
        }
        try { localStorage.setItem("noto.auth_email", a.email); } catch { /* quota */ }
      }
      authRef.current = a;
      setAuth(a);
      setAuthLoaded(true);
      if (a?.accessToken) void syncDriveNow();
    };
    void init();

    return () => {
      alive = false;
    };
  }, [flushBrowser, refreshPendingSyncIds, setPersisted, syncDriveNow]);

  useEffect(() => {
    const active = stateRef.current.notes.find((n) => n.id === persisted.activeId);
    if (active?.pendingRemote && authRef.current?.accessToken) {
      void hydrateRemoteNote(active.id);
    }
  }, [persisted.activeId, persisted.notes, hydrateRemoteNote]);

  const signInGoogle = useCallback(async (clientId: string, clientSecret?: string) => {
    const next = await signInWithGoogle(clientId, clientSecret);
    if (web) {
      if (webAccountRef.current && next.email !== webAccountRef.current) {
        throw new Error(`This workspace belongs to ${webAccountRef.current}. Connect that account or open Noteworthy in a separate browser profile.`);
      }
      if (!webAccountRef.current) {
        webAccountRef.current = next.email;
        // Import local work on the first connection. The built-in welcome
        // note stays local unless it was edited.
        const ids = stateRef.current.notes.filter((note) => note.id !== WEB_WELCOME_ID || syncQueueRef.current.has(note.id)).map((note) => note.id);
        for (const id of ids) {
          if (!syncQueueRef.current.has(id)) enqueueSyncEntries(syncQueueRef.current, [id]);
        }
        if (stateRef.current.tags.length && !syncQueueRef.current.has("__index__")) {
          enqueueSyncEntries(syncQueueRef.current, ["__index__"], "index");
        }
        refreshPendingSyncIds();
      }
      await flushBrowser();
      await writeGoogleAuth(next);
      authRef.current = next;
      setAuth(next);
      void syncDriveNow();
      return next;
    }
    const prevEmail = localStorage.getItem("noto.auth_email");
    if (next.email && prevEmail && prevEmail !== next.email) {
      syncQueueRef.current.clear();
      baseSyncedUpdatedAtRef.current.clear();
      driveIndexFileIdRef.current = null;
      noteFileIdMapRef.current.clear();
      visibleFolderIdRef.current = null;
      visibleMdFileMapRef.current = null;
      refreshPendingSyncIds();
      writeSyncQueueLocal(syncQueueRef.current);
      setPersisted((p) => ({ ...p, notes: [], tags: [], openTabs: [], activeId: null }));
    }
    if (next.email) {
      try { localStorage.setItem("noto.auth_email", next.email); } catch { /* quota */ }
    }
    setAuth(next);
    authRef.current = next;
    void syncDriveNow();
    return next;
  }, [flushBrowser, refreshPendingSyncIds, setPersisted, syncDriveNow]);

  const signOutGoogle = useCallback(async () => {
    autoSaveSchedulerRef.current?.cancel();
    if (web) {
      window.dispatchEvent(new Event("noto:flush-editor"));
      authRef.current = null;
      setAuth(null);
      setSyncStatus("idle");
      setSyncError(null);
      await clearGoogleAuth();
      await flushBrowser().catch(() => {});
      return;
    }
    syncQueueRef.current.clear();
    baseSyncedUpdatedAtRef.current.clear();
    driveIndexFileIdRef.current = null;
    refreshPendingSyncIds();
    writeSyncQueueLocal(syncQueueRef.current);
    try {
      localStorage.removeItem(LS_KEY);
      localStorage.removeItem("noto.auth_email");
    } catch { /* quota */ }
    if (isTauri()) {
      try {
        const { default: Database } = await import("@tauri-apps/plugin-sql");
        const db = await Database.load(await getSharedDbUrl());
        await db.execute("DELETE FROM sync_queue");
        await db.execute("DELETE FROM notes");
        resetMirrorCache();
      } catch { /* noop */ }
    }
    setPersisted((p) => ({ ...p, notes: [], tags: [], openTabs: [], activeId: null }));
    await clearGoogleAuth();
    authRef.current = null;
    setAuth(null);
    setDriveLoaded(false);
    setSyncStatus("idle");
    setSyncError(null);
    clearLastSynced();
  }, [flushBrowser, refreshPendingSyncIds, setPersisted]);

  const createNote = useCallback((folderId: string | null = null): string => {
    const now = Date.now();
    const res = resolveNewNote(stateRef.current.notes, stateRef.current.activeId, () => ({
      id: uid(), title: "", body: "", tags: [], favorite: false, pinned: false, icon: null, folderId, createdAt: now, updatedAt: now,
    }));
    const nextState: Persisted = {
      ...stateRef.current,
      notes: res.notes,
      openTabs: stateRef.current.openTabs.includes(res.targetId) ? stateRef.current.openTabs : [...stateRef.current.openTabs, res.targetId],
      activeId: res.targetId,
    };
    stateRef.current = nextState;
    setPersisted(nextState);
    void mirrorToSqlite(nextState);
    markDirty([res.targetId]);
    return res.targetId;
  }, [markDirty]);

  const createChildNote = useCallback((parentId: string, title = "", open = true) => {
    const now = Date.now();
    const id = uid();
    const note: Persisted["notes"][number] = {
      id, title, body: "", tags: [], favorite: false, pinned: false, icon: null,
      folderId: "quick", parentId, createdAt: now, updatedAt: now,
    };
    const nextState: Persisted = {
      ...stateRef.current,
      notes: [note, ...stateRef.current.notes],
      openTabs: open && !stateRef.current.openTabs.includes(id)
        ? [...stateRef.current.openTabs, id]
        : stateRef.current.openTabs,
      activeId: open ? id : stateRef.current.activeId,
    };
    stateRef.current = nextState;
    setPersisted(nextState);
    void mirrorToSqlite(nextState);
    markDirty([id]);
    return id;
  }, [markDirty]);

  const updateBlocks = useCallback((id: string, title: string, body: string, recordHistory = true) => {
    const state = stateRef.current;
    const cur = state.notes.find((n) => n.id === id);
    if (!cur || (cur.title === title && cur.body === body)) return;

    const queued = syncQueueRef.current.get(id);
    const savedContent = queued ? queued.savedContent : cur.pendingRemote ? undefined : {
      title: cur.title,
      body: cur.body,
      editorBody: blocksToMarkdown(cur.title, markdownToBlocks(cur.body, cur.title), false),
      updatedAt: cur.updatedAt,
    };
    const reverted = savedContent && title === savedContent.title &&
      (body === savedContent.body || body === savedContent.editorBody);
    if (reverted && !queued) return;

    if (recordHistory) {
      const stack = historyRef.current[id] ?? [];
      stack.push({ title: cur.title, body: cur.body });
      if (stack.length > 50) stack.shift();
      historyRef.current[id] = stack;
    }
    const next = {
      ...state,
      notes: state.notes.map((n) => n.id === id ? {
        ...n, title, body: reverted ? savedContent.body : body,
        pendingRemote: false, updatedAt: reverted ? savedContent.updatedAt : Date.now(),
      } : n),
    };
    stateRef.current = next;
    setPersisted(next);
    if (reverted && queued) {
      if (!web) {
        try { localStorage.setItem(LS_KEY, JSON.stringify(next)); } catch { /* quota */ }
      }
      clearSyncEntries(syncQueueRef.current, [id]);
      if (syncQueueRef.current.size === 0) autoSaveSchedulerRef.current?.cancel();
      refreshPendingSyncIds();
      persistQueueDelete([id], queued.updatedAt);
    } else {
      markDirty([id], "upsert", false, savedContent);
    }
  }, [markDirty, persistQueueDelete, refreshPendingSyncIds]);

  /** Undo the last content change of a note (menu-driven; native ⌘Z still works inline). */
  const undoNote = useCallback((id: string): boolean => {
    const prev = historyRef.current[id]?.pop();
    if (!prev) return false;
    updateBlocks(id, prev.title, prev.body, false);
    return true;
  }, [updateBlocks]);

  const duplicateNote = useCallback((id: string): string | null => {
    const src = stateRef.current.notes.find((n) => n.id === id);
    if (!src) return null;
    const newId = uid();
    const now = Date.now();
    patch((p) => {
      const current = p.notes.find((n) => n.id === id);
      if (!current) return p;
      const copy = {
        ...current,
        id: newId,
        title: current.title ? `${current.title} copy` : "",
        favorite: false,
        pinned: false,
        createdAt: now,
        updatedAt: now,
      };
      return { ...p, notes: [copy, ...p.notes], openTabs: [...p.openTabs, newId], activeId: newId };
    });
    markDirty([newId]);
    return newId;
  }, [patch, markDirty]);

  const removeNote = useCallback((id: string, visibleNeighborId?: string | null) => {
    const now = Date.now();
    const cutoff = now - TRASH_TTL_MS;
    const expiredIds = stateRef.current.notes
      .filter((n) => n.id !== id && !!n.deletedAt && n.deletedAt <= cutoff)
      .map((n) => n.id);
    const childIds = stateRef.current.notes
      .filter((n) => n.parentId === id && !n.deletedAt)
      .map((n) => n.id);
    patch((p) => {
      const ordered = p.notes
        .filter((n) => !n.deletedAt)
        .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updatedAt - a.updatedAt);
      const idx = ordered.findIndex((n) => n.id === id);
      const notes = p.notes
        .filter((n) => !n.deletedAt || n.deletedAt > cutoff)
        .map((n) => (n.id === id ? { ...n, deletedAt: now, pinned: false } : n.parentId === id ? { ...n, parentId: null } : n));
      const openTabs = p.openTabs.filter((t) => t !== id);
      const neighbor = idx >= 0 ? (ordered[idx + 1] ?? ordered[idx - 1]) : null;
      const nextActive = visibleNeighborId === null ? null
        : notes.find((n) => n.id === visibleNeighborId && !n.deletedAt)?.id
          ?? neighbor?.id ?? notes.find((n) => !n.deletedAt)?.id ?? null;
      const nextTabs = p.activeId === id && nextActive && !openTabs.includes(nextActive)
        ? [...openTabs, nextActive]
        : openTabs;
      return { ...p, notes, openTabs: nextTabs, activeId: p.activeId === id ? nextActive : p.activeId };
    });
    markDirty([id, ...childIds], "upsert", true);
    if (expiredIds.length > 0) markDirty(expiredIds, "delete", true);
  }, [patch, markDirty]);

  const refreshNotes = useCallback(async () => {
    window.dispatchEvent(new Event("noto:flush-editor"));
    if (autoSaveRef.current && syncQueueRef.current.size > 0 && authRef.current?.accessToken) {
      autoSaveSchedulerRef.current?.cancel();
      await pushDirtyNotes();
    }
    if (isTauri()) {
      const fromDb = await loadFromSqlite(stateRef.current, true);
      if (fromDb) {
        skipNextWrite.current = true;
        try { localStorage.setItem(LS_KEY, JSON.stringify(fromDb)); } catch { /* quota */ }
        stateRef.current = fromDb;
        setPersisted(fromDb);
      }
    }
    if (authRef.current?.accessToken) {
      await syncDriveNow();
    }
    setRefreshSeq((s) => s + 1);
  }, [pushDirtyNotes, syncDriveNow]);

  const restoreNote = useCallback((id: string) => {
    patch((p) => {
      const target = p.notes.find((n) => n.id === id);
      if (!target) return p;
      const notes = p.notes.map((n) => (n.id === id ? { ...n, deletedAt: null } : n));
      const openTabs = p.openTabs.includes(id) ? p.openTabs : [...p.openTabs, id];
      return { ...p, notes, openTabs, activeId: id };
    });
    markDirty([id], "upsert", true);
  }, [patch, markDirty]);

  const purgeNote = useCallback((id: string) => {
    pendingDbDeletes.add(id);
    patch((p) => ({
      ...p,
      notes: p.notes.filter((n) => n.id !== id),
      openTabs: p.openTabs.filter((t) => t !== id),
    }));
    markDirty([id], "delete", true);
  }, [patch, markDirty]);

  const emptyTrash = useCallback(() => {
    const trashedIds = stateRef.current.notes.filter((n) => !!n.deletedAt).map((n) => n.id);
    for (const id of trashedIds) pendingDbDeletes.add(id);
    patch((p) => ({
      ...p,
      notes: p.notes.filter((n) => !n.deletedAt),
    }));
    if (trashedIds.length > 0) markDirty(trashedIds, "delete", true);
  }, [patch, markDirty]);

  const toggleFavorite = useCallback((id: string) => {
    patch((p) => ({ ...p, notes: p.notes.map((n) => (n.id === id ? { ...n, favorite: !n.favorite } : n)) }));
    markDirty([id]);
  }, [patch, markDirty]);

  const togglePin = useCallback((id: string) => {
    patch((p) => ({ ...p, notes: p.notes.map((n) => (n.id === id ? { ...n, pinned: !n.pinned } : n)) }));
    markDirty([id]);
  }, [patch, markDirty]);

  const lockAllNotes = useCallback(() => {
    window.dispatchEvent(new Event("noto:flush-editor"));
    const state = stateRef.current;
    const unlocked = state.notes.filter((note) => !note.deletedAt && !note.locked);
    if (!unlocked.length || unlocked.some((note) => note.pendingRemote)) return;
    const ids = new Set(unlocked.map((note) => note.id));
    const next = {
      ...state,
      notes: state.notes.map((note) => ids.has(note.id) ? { ...note, locked: true } : note),
    };
    stateRef.current = next;
    setPersisted(next);
    markDirty([...ids], "upsert", true);
  }, [markDirty]);

  const toggleLock = useCallback((id: string) => {
    const wasLocked = !!stateRef.current.notes.find((n) => n.id === id)?.locked;
    patch((p) => ({ ...p, notes: p.notes.map((n) => (n.id === id ? { ...n, locked: !n.locked } : n)) }));
    markDirty([id], "upsert", !wasLocked);
  }, [patch, markDirty]);

  const setNoteIcon = useCallback((id: string, icon: string | null) => {
    // Metadata only: updatedAt is untouched so icon changes never reorder notes.
    patch((p) => ({ ...p, notes: p.notes.map((n) => (n.id === id ? { ...n, icon } : n)) }));
    markDirty([id]);
  }, [patch, markDirty]);

  const setNoteWide = useCallback((id: string, wide: boolean | null) => {
    patch((p) => ({
      ...p,
      notes: p.notes.map((n) => (n.id === id ? { ...n, fullWidth: wide === null ? undefined : wide } : n)),
    }));
    markDirty([id]);
  }, [patch, markDirty]);

  // ---- Custom tags (registry + many-to-many via note.tags ids) ----

  const addTag = useCallback((name: string, icon = "dot"): string | null => {
    const clean = name.trim().replace(/\s+/g, " ").slice(0, 40);
    if (!clean) return null;
    if (tagsRef.current.some((t) => t.name.toLowerCase() === clean.toLowerCase())) return null;
    const id = uid();
    patch((p) => {
      if (p.tags.some((t) => t.name.toLowerCase() === clean.toLowerCase())) return p;
      return { ...p, tags: [...p.tags, { id, name: clean, icon }] };
    });
    markDirty(["__index__"], "index");
    return id;
  }, [patch, markDirty]);

  const renameTag = useCallback((id: string, name: string): boolean => {
    const clean = name.trim().replace(/\s+/g, " ").slice(0, 40);
    if (!clean) return false;
    if (tagsRef.current.some((t) => t.id !== id && t.name.toLowerCase() === clean.toLowerCase())) return false;
    patch((p) => ({ ...p, tags: p.tags.map((t) => (t.id === id ? { ...t, name: clean } : t)) }));
    markDirty(["__index__"], "index");
    return true;
  }, [patch, markDirty]);

  const setTagIcon = useCallback((id: string, icon: string) => {
    patch((p) => ({ ...p, tags: p.tags.map((t) => (t.id === id ? { ...t, icon } : t)) }));
    markDirty(["__index__"], "index");
  }, [patch, markDirty]);

  const setTagColor = useCallback((id: string, color: string) => {
    const next = color.trim() || undefined;
    patch((p) => ({ ...p, tags: p.tags.map((t) => (t.id === id ? { ...t, color: next, customColor: undefined } : t)) }));
    markDirty(["__index__"], "index");
  }, [patch, markDirty]);

  const updateTag = useCallback((id: string, changes: Partial<Omit<Tag, "id">>) => {
    patch((p) => ({
      ...p,
      tags: p.tags.map((t) => (t.id === id ? { ...t, ...changes } : t)),
    }));
    markDirty(["__index__"], "index");
  }, [patch, markDirty]);

  const moveTag = useCallback((id: string, dir: 1 | -1) => {
    patch((p) => {
      const i = p.tags.findIndex((t) => t.id === id);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= p.tags.length) return p;
      const tags = [...p.tags];
      [tags[i], tags[j]] = [tags[j], tags[i]];
      return { ...p, tags };
    });
    markDirty(["__index__"], "index");
  }, [patch, markDirty]);

  const deleteTag = useCallback((id: string) => {
    // Removes the tag + its relationships; notes themselves are untouched.
    const snapshot = { tags: stateRef.current.tags, notes: stateRef.current.notes.map((n) => ({ id: n.id, tags: n.tags })) };
    const affectedIds = stateRef.current.notes.filter((n) => (n.tags ?? []).includes(id)).map((n) => n.id);
    patch((p) => ({
      ...p,
      tags: p.tags.filter((t) => t.id !== id),
      notes: p.notes.map((n) => ({ ...n, tags: (n.tags ?? []).filter((t) => t !== id) })),
    }));
    markDirty(["__index__"], "index");
    if (affectedIds.length > 0) markDirty(affectedIds);
    return () => {
      patch((p) => ({
        ...p,
        tags: snapshot.tags,
        notes: p.notes.map((n) => {
          const s = snapshot.notes.find((x) => x.id === n.id);
          return s ? { ...n, tags: s.tags } : n;
        }),
      }));
      markDirty(["__index__"], "index");
      if (affectedIds.length > 0) markDirty(affectedIds);
    };
  }, [patch, markDirty]);

  const toggleNoteTag = useCallback((noteId: string, tagId: string) => {
    // Metadata only: updatedAt is untouched so (un)tagging never reorders notes.
    patch((p) => ({
      ...p,
      notes: p.notes.map((n) => {
        if (n.id !== noteId) return n;
        const tags = n.tags ?? [];
        return { ...n, tags: tags.includes(tagId) ? tags.filter((t) => t !== tagId) : [...tags, tagId] };
      }),
    }));
    markDirty([noteId]);
  }, [patch, markDirty]);

  const exportBackup = useCallback(() => {
    window.dispatchEvent(new Event("noto:flush-editor"));
    return JSON.stringify(stateRef.current);
  }, []);

  const replaceBrowserLibrary = useCallback(async (backup?: string) => {
    let next = seed();
    if (backup !== undefined) {
      const imported = JSON.parse(backup) as Partial<Persisted>;
      if (!Array.isArray(imported?.notes) || imported.notes.some((note) =>
        !note || typeof note.id !== "string" || typeof note.title !== "string" || typeof note.body !== "string"
      )) throw new Error("Choose a valid Noteworthy JSON backup.");
      next = {
        ...next, ...imported,
        settings: { ...DEFAULT_SETTINGS, ...imported.settings },
        tags: Array.isArray(imported.tags) ? imported.tags : [],
        folders: Array.isArray(imported.folders) ? imported.folders : next.folders,
        openTabs: Array.isArray(imported.openTabs) ? imported.openTabs : [],
      };
    }
    if (authRef.current?.accessToken) throw new Error("Disconnect Google Drive before replacing this browser’s library.");
    if (syncingRef.current || pushingRef.current) throw new Error("Wait for the current sync to finish and try again.");
    autoSaveSchedulerRef.current?.cancel();
    const account = backup === undefined ? null : webAccountRef.current;
    const queue = new Map<string, SyncQueueEntry>();
    if (backup !== undefined && account) {
      enqueueSyncEntries(queue, next.notes.map((note) => note.id));
      if (next.tags.length) enqueueSyncEntries(queue, ["__index__"], "index");
    }
    await writeBrowserWorkspace({ library: next, queue: Array.from(queue.values()), account });
    window.location.reload();
  }, []);

  const setSettings = useCallback((s: Partial<Settings>) => {
    const wasAutoSave = stateRef.current.settings.autoSave ?? true;
    patch((p) => {
      const settings = { ...p.settings, ...s };
      if (!web) writeSettingsCache(settings);
      return { ...p, settings };
    });
    if (s.autoSave === false) {
      autoSaveSchedulerRef.current?.cancel();
    } else if (s.autoSave === true && !wasAutoSave) {
      autoSaveRef.current = true;
      window.dispatchEvent(new Event("noto:flush-editor"));
      if (syncQueueRef.current.size > 0 && authRef.current?.accessToken) {
        autoSaveSchedulerRef.current?.cancel();
        void pushDirtyNotes();
      }
    }
  }, [patch, pushDirtyNotes]);

  const applyDataDir = useCallback(async (path: string | null) => {
    const next = await setDataDir(path);
    if (next) setDataDirState(next);
    resetMirrorCache();
    if (isTauri()) {
      const fromDb = await loadFromSqlite(stateRef.current, true);
      if (fromDb) {
        skipNextWrite.current = true;
        try { localStorage.setItem(LS_KEY, JSON.stringify(fromDb)); } catch { /* quota */ }
        stateRef.current = fromDb;
        setPersisted(fromDb);
      }
      const a = await readGoogleAuth();
      setAuth(a);
      authRef.current = a;
      if (a?.accessToken) void syncDriveNow();
    }
    return next;
  }, [syncDriveNow]);

  const chooseDataDir = useCallback(async () => {
    const picked = await pickDataDir();
    if (!picked) return null;
    return applyDataDir(picked);
  }, [applyDataDir]);

  const resetDataDir = useCallback(async () => applyDataDir(null), [applyDataDir]);

  const updatingNoteIds = useMemo(() => {
    const out = new Set<string>();
    if (hydratingId) out.add(hydratingId);
    for (const n of persisted.notes) {
      if (n.pendingRemote) out.add(n.id);
    }
    if (auth?.accessToken) {
      for (const id of pendingSyncIds) out.add(id);
    }
    return out;
  }, [hydratingId, persisted.notes, auth?.accessToken, pendingSyncIds]);

  const unlockedNotes = notes.filter((note) => !note.locked);

  return {
    lockAllNotes,
    canLockAllNotes: unlockedNotes.length > 0 && unlockedNotes.every((note) => !note.pendingRemote),
    notes, trashedNotes, folders: persisted.folders, tags: persisted.tags ?? [], openTabs: persisted.openTabs,
    activeId: persisted.activeId, activeNote, settings: persisted.settings,
    query, setQuery, patch, setPersisted,
    createNote, createChildNote, updateBlocks, undoNote, duplicateNote, removeNote, restoreNote, purgeNote, emptyTrash, saveNote, flushAutoSave,
    toggleFavorite, togglePin, toggleLock, setNoteIcon, setNoteWide, setSettings,
    addTag, renameTag, setTagIcon, setTagColor, updateTag, moveTag, deleteTag, toggleNoteTag,
    refreshNotes, refreshSeq,
    auth, authLoaded, driveLoaded, syncStatus, syncError, lastSyncedAt, hydratingId, updatingNoteIds, dataDir,
    signInGoogle, signOutGoogle, syncDriveNow, chooseDataDir, resetDataDir,
    workspaceReady, storageError, exportBackup, replaceBrowserLibrary,
  };
}

export type Store = ReturnType<typeof useStore>;

const pendingDbDeletes = new Set<string>();
const initializedDbUrls = new Set<string>();
const mirroredNoteSnapshots = new Map<string, Map<string, string>>();
const mirroredAppStateSnapshots = new Map<string, Map<string, string>>();

function resetMirrorCache(url?: string) {
  if (url) {
    initializedDbUrls.delete(url);
    mirroredNoteSnapshots.delete(url);
    mirroredAppStateSnapshots.delete(url);
    return;
  }
  initializedDbUrls.clear();
  mirroredNoteSnapshots.clear();
  mirroredAppStateSnapshots.clear();
}

function noteMirrorFingerprint(n: Persisted["notes"][number]): string {
  return `${n.updatedAt}\0${n.title}\0${n.body}\0${JSON.stringify(n.tags)}\0${n.favorite ? 1 : 0}\0${n.pinned ? 1 : 0}\0${n.folderId ?? ""}\0${n.parentId ?? ""}\0${n.deletedAt ?? ""}\0${n.fullWidth === undefined ? "" : n.fullWidth ? 1 : 0}\0${n.locked ? 1 : 0}\0${n.icon ?? ""}`;
}

export const BOOTSTRAP_SQL = `
CREATE TABLE IF NOT EXISTS notes(id TEXT PRIMARY KEY, title TEXT, body_md TEXT, tags TEXT, favorite INTEGER, folder_id TEXT, created_at INTEGER, updated_at INTEGER);
CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(title, body_md, tags, content='notes', content_rowid='rowid');
CREATE TABLE IF NOT EXISTS folders(id TEXT PRIMARY KEY, name TEXT);
CREATE TABLE IF NOT EXISTS app_state(key TEXT PRIMARY KEY, value TEXT);
` + SYNC_QUEUE_SQL;

async function ensureSchema(db: { execute: (sql: string, bind?: unknown[]) => Promise<unknown> }, url: string) {
  if (initializedDbUrls.has(url)) return;
  await db.execute(BOOTSTRAP_SQL);
  for (const sql of [
    "ALTER TABLE notes ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE notes ADD COLUMN deleted_at INTEGER",
    "ALTER TABLE notes ADD COLUMN wide INTEGER",
    "ALTER TABLE notes ADD COLUMN locked INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE notes ADD COLUMN parent_id TEXT",
    "ALTER TABLE notes ADD COLUMN icon TEXT",
  ]) {
    try { await db.execute(sql); } catch { /* column already exists */ }
  }
  for (const sql of [
    "CREATE INDEX IF NOT EXISTS idx_notes_updated_at ON notes(updated_at DESC)",
    "CREATE INDEX IF NOT EXISTS idx_notes_deleted_at ON notes(deleted_at)",
    "CREATE INDEX IF NOT EXISTS idx_notes_parent_id ON notes(parent_id)",
    "CREATE INDEX IF NOT EXISTS idx_notes_pinned_created ON notes(pinned DESC, created_at DESC)",
  ]) {
    try { await db.execute(sql); } catch { /* index creation skipped */ }
  }
  initializedDbUrls.add(url);
}

async function loadFromSqlite(current: Persisted, preserveSelection = false): Promise<Persisted | null> {
  try {
    const { default: Database } = await import("@tauri-apps/plugin-sql");
    const url = await getSharedDbUrl();
    const db = await Database.load(url);
    await ensureSchema(db, url);
    const rows = await db.select<{
      id: string; title: string; body_md: string; tags: string;
      favorite: number; pinned?: number; wide?: number | null; locked?: number; folder_id: string | null; parent_id?: string | null; icon?: string | null;
      created_at: number; updated_at: number; deleted_at?: number | null;
    }[]>("SELECT id, title, body_md, tags, favorite, pinned, wide, locked, folder_id, parent_id, icon, created_at, updated_at, deleted_at FROM notes ORDER BY updated_at DESC");
    if (rows.length === 0) return null;
    const cutoff = Date.now() - TRASH_TTL_MS;
    const prevById = new Map(current.notes.map((n) => [n.id, n]));
    const notes: Persisted["notes"] = rows
      .filter((r) => !r.deleted_at || r.deleted_at > cutoff)
      .map((r) => {
        const prev = prevById.get(r.id);
        let parsedTags: string[] = [];
        try { parsedTags = JSON.parse(r.tags || "[]"); } catch { parsedTags = []; }
        return {
          id: r.id,
          title: r.title ?? "",
          body: r.body_md ?? "",
          tags: Array.isArray(parsedTags) ? parsedTags : [],
          favorite: !!r.favorite,
          pinned: !!r.pinned,
          icon: r.icon === "" ? null : r.icon ?? prev?.icon ?? null,
          fullWidth: r.wide === null || r.wide === undefined ? undefined : !!r.wide,
          locked: !!r.locked,
          folderId: r.folder_id ?? null,
          parentId: r.parent_id ?? null,
          createdAt: r.created_at,
          updatedAt: r.updated_at,
          deletedAt: r.deleted_at ?? null,
        };
      });
    const noteCache = new Map<string, string>();
    for (const n of notes) noteCache.set(n.id, noteMirrorFingerprint(n));
    mirroredNoteSnapshots.set(url, noteCache);
    const stateRows = await db.select<{ key: string; value: string }[]>("SELECT key, value FROM app_state WHERE key IN ('tags','tabs','settings')");
    let tags = current.tags;
    let activeId = current.activeId;
    let openTabs = current.openTabs;
    let settings = current.settings;
    const appStateCache = new Map<string, string>();
    for (const sr of stateRows) {
      appStateCache.set(sr.key, sr.value);
      if (sr.key === "tags") {
        try {
          const t = JSON.parse(sr.value);
          if (Array.isArray(t)) tags = t;
        } catch { /* noop */ }
      } else if (sr.key === "tabs" && !preserveSelection) {
        try {
          const tb = JSON.parse(sr.value);
          if (Array.isArray(tb.openTabs) && current.openTabs.length === 0) openTabs = tb.openTabs;
          if (!current.activeId && tb.activeId !== undefined) activeId = tb.activeId;
        } catch { /* noop */ }
      } else if (sr.key === "settings" && !preserveSelection && !readSettingsCache()) {
        try {
          const st = JSON.parse(sr.value);
          if (st && typeof st === "object") settings = { ...DEFAULT_SETTINGS, ...st, ...current.settings };
        } catch { /* noop */ }
      }
    }
    mirroredAppStateSnapshots.set(url, appStateCache);
    const activeSet = new Set(notes.filter((n) => !n.deletedAt).map((n) => n.id));
    if (activeId && !activeSet.has(activeId)) activeId = notes.find((n) => !n.deletedAt)?.id ?? null;
    return { ...current, notes, tags, settings, openTabs: openTabs.filter((id) => activeSet.has(id)), activeId };
  } catch {
    return null;
  }
}

async function mirrorToSqlite(p: Persisted) {
  if (!isTauri()) return;
  try {
    const { default: Database } = await import("@tauri-apps/plugin-sql");
    const url = await getSharedDbUrl();
    const db = await Database.load(url);
    await ensureSchema(db, url);
    let noteCache = mirroredNoteSnapshots.get(url);
    if (!noteCache) {
      noteCache = new Map<string, string>();
      mirroredNoteSnapshots.set(url, noteCache);
    }
    let stateCache = mirroredAppStateSnapshots.get(url);
    if (!stateCache) {
      stateCache = new Map<string, string>();
      mirroredAppStateSnapshots.set(url, stateCache);
    }
    const keepIds = new Set(p.notes.map((n) => n.id));
    for (const delId of pendingDbDeletes) {
      if (!keepIds.has(delId)) {
        await db.execute("DELETE FROM notes WHERE id = ?", [delId]);
        pendingDbDeletes.delete(delId);
        noteCache.delete(delId);
      }
    }
    for (const n of p.notes) {
      const fp = noteMirrorFingerprint(n);
      if (noteCache.get(n.id) === fp) continue;
      await db.execute(
        "INSERT INTO notes(id,title,body_md,tags,favorite,pinned,folder_id,parent_id,created_at,updated_at,deleted_at,wide,locked,icon) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title, body_md=excluded.body_md, tags=excluded.tags, favorite=excluded.favorite, pinned=excluded.pinned, parent_id=excluded.parent_id, updated_at=excluded.updated_at, deleted_at=excluded.deleted_at, wide=excluded.wide, locked=excluded.locked, icon=COALESCE(excluded.icon, notes.icon)",
        [n.id, n.title, n.body, JSON.stringify(n.tags), n.favorite ? 1 : 0, n.pinned ? 1 : 0, n.folderId, n.parentId ?? null, n.createdAt, n.updatedAt, n.deletedAt ?? null, n.fullWidth === undefined ? null : n.fullWidth ? 1 : 0, n.locked ? 1 : 0, n.icon ?? ""],
      );
      noteCache.set(n.id, fp);
    }
    for (const [key, value] of [
      ["tabs", JSON.stringify({ openTabs: p.openTabs, activeId: p.activeId })],
      ["settings", JSON.stringify(p.settings)],
      ["tags", JSON.stringify(p.tags ?? [])],
    ] as const) {
      if (stateCache.get(key) === value) continue;
      await db.execute("INSERT INTO app_state(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", [key, value]);
      stateCache.set(key, value);
    }
  } catch {
    // SQLite unavailable (e.g. plugin not wired yet) — localStorage remains source of truth.
  }
}
