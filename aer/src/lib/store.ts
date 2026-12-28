import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { activeNoteAfterRefresh } from "../../../src/lib/noteHistory";
import { createAutoSaveScheduler, shouldConfirmSyncedEntry } from "../../../src/lib/autoSave";
import { BULLET_GLYPHS, type BulletStyle } from "../../../src/lib/types";
import { blocksToMarkdown, markdownToBlocks, resolveNewNote, uid, type Note, type Tag } from "./blocks";
import {
  DriveUpdateError, clearGoogleAuth, deleteDriveNote, deleteVisibleMarkdownFile, ensureVisibleMarkdownFolder,
  getValidAccessToken, listAppDataFileMap, listAppDataNoteIds, listVisibleMarkdownFiles, noteContentHash,
  pullDriveIndex, pullDriveNote, pushDriveIndex, pushDriveNote, readGoogleAuth, signInWithGoogle,
  upsertVisibleMarkdownFile, writeGoogleAuth,
  type DriveIndex, type DriveIndexEntry, type GoogleAuthState,
} from "./driveSync";
import {
  clearSyncEntries, deleteSyncQueueSqlite, enqueueSyncEntries, loadSyncQueueSqlite, markSyncEntriesFailed,
  readSyncQueueLocal, SYNC_QUEUE_SQL, upsertSyncQueueSqlite, writeSyncQueueLocal,
  type SavedContent, type SyncOp, type SyncQueueEntry, type SyncQueueMap,
} from "./syncQueue";

const LS_KEY = "noto.lite.v1";
const AUTO_SAVE_LS_KEY = "noto.lite.autoSave";
const MIGRATED_KEY = "noto.lite.shared_migrated";
export const TRASH_TTL_MS = 24 * 60 * 60 * 1000;

function readInitialAutoSave(): boolean {
  try {
    const raw = localStorage.getItem(AUTO_SAVE_LS_KEY);
    if (raw === "0" || raw === "false") return false;
    if (raw === "1" || raw === "true") return true;
  } catch { /* ignore */ }
  return true;
}

interface SharedTag extends Tag {
  icon?: string;
}

interface Persisted {
  notes: Note[];
  defaultNoteIcon?: string;
  bulletStyle?: BulletStyle;
  tags: SharedTag[];
  activeId: string | null;
}

const isTauri = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

function seed(): Persisted {
  const now = Date.now();
  const id = uid();
  return {
    notes: [
      {
        id,
        title: "Welcome to Noteworthy Aer",
        body: "Ultra-lightweight Markdown notes backed by Google Drive.\n\n- Type `/` for headings, checklists, tables, code blocks, or images\n- Paste images directly (`⌘V`) or drop an image URL\n- Press `⌘K` to search, `⌘N` for a new note, `⌘B` to toggle sidebar, `⌘1–9` to jump",
        tags: [],
        favorite: false,
        pinned: false,
        createdAt: now,
        updatedAt: now,
      },
    ],
    tags: [],
    activeId: id,
  };
}

function load(): Persisted {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return seed();
    const p = JSON.parse(raw) as Persisted;
    const cutoff = Date.now() - TRASH_TTL_MS;
    const notes = (Array.isArray(p.notes) ? p.notes : []).filter((n) => !n.deletedAt || n.deletedAt > cutoff);
    return {
      notes,
      defaultNoteIcon: p.defaultNoteIcon,
      bulletStyle: p.bulletStyle && p.bulletStyle in BULLET_GLYPHS ? p.bulletStyle : undefined,
      tags: Array.isArray(p.tags) ? p.tags : [],
      activeId: p.activeId ?? null,
    };
  } catch {
    return seed();
  }
}

const pendingDbDeletes = new Set<string>();

const BOOTSTRAP_SQL = `
CREATE TABLE IF NOT EXISTS notes(id TEXT PRIMARY KEY, title TEXT NOT NULL DEFAULT '', body_md TEXT NOT NULL DEFAULT '', tags TEXT NOT NULL DEFAULT '[]', favorite INTEGER NOT NULL DEFAULT 0, folder_id TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(title, body_md, tags, content='notes', content_rowid='rowid');
CREATE TABLE IF NOT EXISTS folders(id TEXT PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS app_state(key TEXT PRIMARY KEY, value TEXT NOT NULL);
` + SYNC_QUEUE_SQL;

const initializedDbUrls = new Set<string>();
const mirroredNoteSnapshots = new Map<string, string>();
let mirroredTagsSnapshot: string | null = null;

function resetMirrorCache() {
  initializedDbUrls.clear();
  mirroredNoteSnapshots.clear();
  mirroredTagsSnapshot = null;
}

function noteMirrorFingerprint(n: Note): string {
  return `${n.updatedAt}\0${n.title}\0${n.body}\0${JSON.stringify(n.tags)}\0${n.favorite ? 1 : 0}\0${n.pinned ? 1 : 0}\0${n.parentId ?? ""}\0${n.deletedAt ?? ""}\0${n.wide === undefined || n.wide === null ? "" : n.wide ? 1 : 0}\0${n.locked ? 1 : 0}\0${n.icon === null ? "__NULL__" : n.icon ?? ""}`;
}

async function openSharedDb() {
  const { invoke } = await import("@tauri-apps/api/core");
  const { default: Database } = await import("@tauri-apps/plugin-sql");
  const url = await invoke<string>("shared_db_url");
  const db = await Database.load(url);
  if (!initializedDbUrls.has(url)) {
    await db.execute(BOOTSTRAP_SQL);
    for (const sql of [
      "ALTER TABLE notes ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0",
      "ALTER TABLE notes ADD COLUMN deleted_at INTEGER",
      "ALTER TABLE notes ADD COLUMN wide INTEGER",
      "ALTER TABLE notes ADD COLUMN locked INTEGER NOT NULL DEFAULT 0",
      "ALTER TABLE notes ADD COLUMN parent_id TEXT",
      "ALTER TABLE notes ADD COLUMN icon TEXT",
    ]) {
      try { await db.execute(sql); } catch { /* already exists */ }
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
  return db;
}

async function loadSharedSqlite(localState: Persisted, preserveSelection = false): Promise<Persisted | null> {
  if (!isTauri()) return null;
  try {
    const db = await openSharedDb();
    // One-time migration: push any pre-existing Aer notes into shared noto.db
    if (!localStorage.getItem(MIGRATED_KEY)) {
      for (const n of localState.notes) {
        await db.execute(
          "INSERT INTO notes(id,title,body_md,tags,favorite,pinned,folder_id,created_at,updated_at,deleted_at) VALUES(?,?,?,?,?,?,NULL,?,?,?) ON CONFLICT(id) DO NOTHING",
          [n.id, n.title, n.body, JSON.stringify(n.tags), n.favorite ? 1 : 0, n.pinned ? 1 : 0, n.createdAt, n.updatedAt, n.deletedAt ?? null],
        );
      }
      localStorage.setItem(MIGRATED_KEY, "1");
    }

    const rows = await db.select<{
      id: string; title: string; body_md: string; tags: string;
      favorite: number; pinned?: number; wide?: number | null; locked?: number; parent_id?: string | null; icon?: string | null; created_at: number; updated_at: number; deleted_at?: number | null;
    }[]>("SELECT id, title, body_md, tags, favorite, pinned, wide, locked, parent_id, icon, created_at, updated_at, deleted_at FROM notes ORDER BY updated_at DESC");
    if (rows.length === 0) return null;

    const cutoff = Date.now() - TRASH_TTL_MS;
    const notes: Note[] = rows
      .filter((r) => !r.deleted_at || r.deleted_at > cutoff)
      .map((r) => {
        let parsedTags: string[] = [];
        try { parsedTags = JSON.parse(r.tags || "[]"); } catch { parsedTags = []; }
        return {
          id: r.id,
          title: r.title ?? "",
          body: r.body_md ?? "",
          tags: Array.isArray(parsedTags) ? parsedTags : [],
          favorite: !!r.favorite,
          pinned: !!r.pinned,
          wide: r.wide === null || r.wide === undefined ? null : !!r.wide,
          locked: !!r.locked,
          parentId: r.parent_id ?? null,
          icon: r.icon === "" ? null : r.icon ?? undefined,
          createdAt: r.created_at,
          updatedAt: r.updated_at,
          deletedAt: r.deleted_at ?? null,
        };
      });

    mirroredNoteSnapshots.clear();
    for (const n of notes) mirroredNoteSnapshots.set(n.id, noteMirrorFingerprint(n));

    const stateRows = await db.select<{ key: string; value: string }[]>("SELECT key, value FROM app_state WHERE key IN ('tags','tabs','settings')");
    let defaultNoteIcon = localState.defaultNoteIcon;
    let bulletStyle = localState.bulletStyle;
    let tags = localState.tags;
    let activeId = localState.activeId;
    for (const sr of stateRows) {
      if (sr.key === "settings") {
        try {
          const parsed = JSON.parse(sr.value);
          if (typeof parsed.noteIcon === "string") defaultNoteIcon = parsed.noteIcon;
          if (typeof parsed.bulletStyle === "string" && parsed.bulletStyle in BULLET_GLYPHS) {
            bulletStyle = parsed.bulletStyle as BulletStyle;
          }
        } catch { /* keep cache */ }
      } else if (sr.key === "tags") {
        mirroredTagsSnapshot = sr.value;
        try {
          const t = JSON.parse(sr.value);
          if (Array.isArray(t)) tags = t;
        } catch { /* noop */ }
      } else if (sr.key === "tabs" && !preserveSelection && !localState.activeId) {
        try {
          const tb = JSON.parse(sr.value);
          if (tb.activeId !== undefined) activeId = tb.activeId;
        } catch { /* noop */ }
      }
    }
    const activeSet = new Set(notes.filter((n) => !n.deletedAt).map((n) => n.id));
    if (activeId ? !activeSet.has(activeId) : !preserveSelection) {
      activeId = notes.find((n) => !n.deletedAt)?.id ?? null;
    }
    return { notes, tags, activeId, defaultNoteIcon, bulletStyle };
  } catch {
    return null;
  }
}

async function mirrorSqlite(p: Persisted) {
  if (!isTauri()) return;
  try {
    const db = await openSharedDb();
    const ids = new Set(p.notes.map((n) => n.id));
    for (const delId of pendingDbDeletes) {
      if (!ids.has(delId)) {
        await db.execute("DELETE FROM notes WHERE id = ?", [delId]);
        pendingDbDeletes.delete(delId);
        mirroredNoteSnapshots.delete(delId);
      }
    }
    for (const n of p.notes) {
      const fp = noteMirrorFingerprint(n);
      if (mirroredNoteSnapshots.get(n.id) === fp) continue;
      await db.execute(
        "INSERT INTO notes(id,title,body_md,tags,favorite,pinned,folder_id,parent_id,created_at,updated_at,deleted_at,wide,locked,icon) VALUES(?,?,?,?,?,?,NULL,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title, body_md=excluded.body_md, tags=excluded.tags, favorite=excluded.favorite, pinned=excluded.pinned, parent_id=excluded.parent_id, updated_at=excluded.updated_at, deleted_at=excluded.deleted_at, wide=excluded.wide, locked=excluded.locked, icon=COALESCE(excluded.icon, notes.icon)",
        [n.id, n.title, n.body, JSON.stringify(n.tags), n.favorite ? 1 : 0, n.pinned ? 1 : 0, n.parentId ?? null, n.createdAt, n.updatedAt, n.deletedAt ?? null, n.wide === undefined || n.wide === null ? null : n.wide ? 1 : 0, n.locked ? 1 : 0, n.icon === null ? "" : n.icon ?? null],
      );
      mirroredNoteSnapshots.set(n.id, fp);
    }
    const tagsWithIcons = p.tags.map((t) => ({ id: t.id, name: t.name, icon: t.icon ?? "dot" }));
    const tagsJson = JSON.stringify(tagsWithIcons);
    if (mirroredTagsSnapshot !== tagsJson) {
      await db.execute("INSERT INTO app_state(key,value) VALUES('tags',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", [tagsJson]);
      mirroredTagsSnapshot = tagsJson;
    }
  } catch {
    /* localStorage remains source of truth */
  }
}

export function useStore() {
  const [data, setDataRaw] = useState<Persisted>(load);
  const stateRef = useRef<Persisted>(data);
  stateRef.current = data;
  const setData = useCallback((value: Persisted | ((previous: Persisted) => Persisted)) => {
    const next = typeof value === "function" ? value(stateRef.current) : value;
    stateRef.current = next;
    setDataRaw(next);
  }, []);
  const [autoSave, setAutoSaveState] = useState<boolean>(readInitialAutoSave);
  const autoSaveRef = useRef<boolean>(autoSave);
  autoSaveRef.current = autoSave;
  const timer = useRef<number | null>(null);
  const skipNextWrite = useRef(false);
  const [refreshSeq, setRefreshSeq] = useState(0);
  const [auth, setAuth] = useState<GoogleAuthState | null>(null);
  const [authLoaded, setAuthLoaded] = useState(false);
  const [syncStatus, setSyncStatus] = useState<"idle" | "syncing" | "error">("idle");
  const [syncError, setSyncError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(() => {
    try {
      const raw = Number(localStorage.getItem("noto.lite.last_synced_at.v1"));
      return Number.isFinite(raw) && raw > 0 ? raw : null;
    } catch { return null; }
  });
  const markSynced = useCallback(() => {
    const now = Date.now();
    setLastSyncedAt(now);
    try { localStorage.setItem("noto.lite.last_synced_at.v1", String(now)); } catch { /* quota */ }
  }, []);
  const clearLastSynced = useCallback(() => {
    setLastSyncedAt(null);
    try { localStorage.removeItem("noto.lite.last_synced_at.v1"); } catch { /* quota */ }
  }, []);
  const [hydratingId, setHydratingId] = useState<string | null>(null);
  const authRef = useRef<GoogleAuthState | null>(null);
  authRef.current = auth;
  const syncQueueRef = useRef<SyncQueueMap>(readSyncQueueLocal());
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

  const toDriveEntry = (n: Note): DriveIndexEntry => ({
    id: n.id,
    title: n.title,
    createdAt: n.createdAt,
    updatedAt: n.updatedAt,
    deletedAt: n.deletedAt ?? undefined,
    pinned: n.pinned,
    favorite: n.favorite,
    tags: n.tags,
    wide: n.wide ?? undefined,
    icon: n.icon,
    locked: !!n.locked,
    parentId: n.parentId ?? null,
    hash: noteContentHash(n.title, n.body ?? ""),
  });

  const queueWriteRef = useRef(Promise.resolve());
  const persistQueueUpsert = useCallback((entries: SyncQueueEntry[]) => {
    writeSyncQueueLocal(syncQueueRef.current);
    if (!isTauri() || entries.length === 0) return;
    queueWriteRef.current = queueWriteRef.current.then(openSharedDb)
      .then((db) => upsertSyncQueueSqlite(db, entries)).catch(() => {});
  }, []);

  const persistQueueDelete = useCallback((ids: string[], expectedRevision?: number) => {
    writeSyncQueueLocal(syncQueueRef.current);
    if (!isTauri() || ids.length === 0) return;
    queueWriteRef.current = queueWriteRef.current.then(openSharedDb)
      .then((db) => deleteSyncQueueSqlite(db, ids, expectedRevision)).catch(() => {});
  }, []);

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

      const remoteIcons = new Map(remoteIdx.notes.map((entry) => [entry.id, entry.icon]));
      const entryWithIcon = (note: Note): DriveIndexEntry => {
        const icon = remoteIcons.get(note.id);
        return { ...toDriveEntry(note), icon: icon === undefined ? note.icon : icon };
      };
      const uploadedRevs = new Map<string, number | undefined>();
      const uploadedEntries = new Map<string, DriveIndexEntry>();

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
        const driveEntry = entryWithIcon(n);
        const payload = { ...driveEntry, body: n.body ?? "" };
        let savedFileId: string;
        try {
          savedFileId = await pushDriveNote(token, payload, knownId);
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
      for (const [id, driveEntry] of uploadedEntries) {
        mergedMap.set(id, driveEntry);
      }

      const nextIndex: DriveIndex = {
        rev: Date.now(),
        notes: Array.from(mergedMap.values()),
        tags: stateRef.current.tags ?? remoteIdx.tags ?? [],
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
  }, [persistQueueDelete, persistQueueUpsert, refreshPendingSyncIds]);
  pushDirtyNotesRef.current = pushDirtyNotes;

  const markDirty = useCallback((ids: string[], op: SyncOp = "upsert", autoPush = false, savedContent?: SavedContent) => {
    const entries = enqueueSyncEntries(syncQueueRef.current, ids, op);
    if (entries.length === 0) return;
    if (savedContent) entries[0].savedContent = savedContent;
    try { localStorage.setItem(LS_KEY, JSON.stringify(stateRef.current)); } catch { /* quota */ }
    refreshPendingSyncIds();
    persistQueueUpsert(entries);
    if (!authRef.current?.accessToken) return;
    if (autoPush) {
      autoSaveSchedulerRef.current?.cancel();
      void pushDirtyNotes();
      return;
    }
    if (autoSaveRef.current) {
      autoSaveSchedulerRef.current?.schedule();
    }
  }, [persistQueueUpsert, pushDirtyNotes, refreshPendingSyncIds]);

  const flushAutoSave = useCallback(() => {
    window.dispatchEvent(new Event("noto:flush-editor"));
    if (autoSaveRef.current && syncQueueRef.current.size > 0 && authRef.current?.accessToken) {
      autoSaveSchedulerRef.current?.cancel();
      void pushDirtyNotes();
    }
  }, [pushDirtyNotes]);

  const setAutoSave = useCallback((next: boolean) => {
    const wasAutoSave = autoSaveRef.current;
    autoSaveRef.current = next;
    setAutoSaveState(next);
    try { localStorage.setItem(AUTO_SAVE_LS_KEY, next ? "1" : "0"); } catch { /* quota */ }
    if (!next) {
      autoSaveSchedulerRef.current?.cancel();
    } else if (!wasAutoSave) {
      window.dispatchEvent(new Event("noto:flush-editor"));
      if (syncQueueRef.current.size > 0 && authRef.current?.accessToken) {
        autoSaveSchedulerRef.current?.cancel();
        void pushDirtyNotes();
      }
    }
  }, [pushDirtyNotes]);

  const saveNote = useCallback(async (_id?: string | null) => {
    window.dispatchEvent(new Event("noto:flush-editor"));
    autoSaveSchedulerRef.current?.cancel();
    if (syncQueueRef.current.size > 0 && authRef.current?.accessToken) {
      await pushDirtyNotes();
    }
  }, [pushDirtyNotes]);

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
        setData((p) => ({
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
                  wide: remote.wide ?? remote.fullWidth ?? n.wide,
                  icon: remote.icon === undefined ? n.icon : remote.icon,
                  locked: !!remote.locked,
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
    if (!curAuth?.accessToken || syncingRef.current) return;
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
      driveIndexFileIdRef.current = fileId;

      const localMap = new Map(stateRef.current.notes.map((n) => [n.id, n]));
      const remoteIds = new Set(index.notes.map((r) => r.id));
      const toFetch: string[] = [];
      const nextNotes: Note[] = [];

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
            (r.icon !== undefined && (local.icon ?? null) !== r.icon) ||
            !!local.pinned !== !!r.pinned ||
            !!local.favorite !== !!r.favorite ||
            !!local.locked !== !!r.locked ||
            (local.parentId ?? null) !== (r.parentId ?? null) ||
            (local.deletedAt ?? null) !== (r.deletedAt ?? null) ||
            (local.wide ?? null) !== (r.wide ?? r.fullWidth ?? null) ||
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
              wide: r.wide ?? r.fullWidth ?? null,
              icon: r.icon === undefined ? local?.icon : r.icon,
              locked: !!r.locked,
              parentId: r.parentId ?? null,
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
              wide: r.wide ?? r.fullWidth ?? null,
              icon: r.icon === undefined ? local?.icon : r.icon,
              locked: !!r.locked,
              parentId: r.parentId ?? null,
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
                  wide: remote.wide ?? remote.fullWidth ?? null,
                icon: remote.icon,
                  locked: !!remote.locked,
                  parentId: remote.parentId ?? null,
                  createdAt: remote.createdAt,
                  updatedAt: remote.updatedAt,
                  deletedAt: remote.deletedAt ?? null,
                });
              }
            }
            driveIndexFileIdRef.current = await pushDriveIndex(
              token,
              { rev: Date.now(), notes: nextNotes.map(toDriveEntry), tags: index.tags ?? stateRef.current.tags ?? [] },
              fileId,
            );
          }
        }
        for (const local of stateRef.current.notes) {
          if (!remoteIds.has(local.id) && syncQueueRef.current.get(local.id)?.op === "upsert") {
            nextNotes.push(local);
          }
        }
        setData((p) => {
          const seen = new Set(nextNotes.map((n) => n.id));
          const mergedNotes = [...nextNotes];
          for (const local of p.notes) {
            if (!seen.has(local.id) && syncQueueRef.current.get(local.id)?.op === "upsert") {
              seen.add(local.id);
              mergedNotes.unshift(local);
            }
          }
          const nextTags = index.tags && !syncQueueRef.current.has("__index__") ? index.tags : p.tags;
          const nextActive = activeNoteAfterRefresh(p, mergedNotes);
          return { ...p, notes: mergedNotes, tags: nextTags, activeId: nextActive };
        });
      } else {
        const orphanIds = await listAppDataNoteIds(token);
        if (orphanIds.length > 0) {
          const recovered: Note[] = [];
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
                wide: remote.wide ?? remote.fullWidth ?? null,
                icon: remote.icon,
                locked: !!remote.locked,
                parentId: remote.parentId ?? null,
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
          setData((p) => ({ ...p, notes: recovered, activeId: activeNoteAfterRefresh(p, recovered) }));
          driveIndexFileIdRef.current = await pushDriveIndex(token, { rev: Date.now(), notes: recovered.map(toDriveEntry), tags: stateRef.current.tags ?? [] }, null);
        } else if (!fileId && stateRef.current.notes.length <= 1 && syncQueueRef.current.size === 0) {
          setData((p) => ({ ...p, notes: [], tags: [], activeId: null }));
          driveIndexFileIdRef.current = await pushDriveIndex(token, { rev: Date.now(), notes: [], tags: [] }, null);
        }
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
      setSyncStatus("error");
      setSyncError(e instanceof Error ? e.message : "Sync failed");
    } finally {
      syncingRef.current = false;
      const wantPush = pendingPushAfterSyncRef.current;
      pendingPushAfterSyncRef.current = false;
      if ((wantPush || (syncSucceeded && autoSaveRef.current)) && syncQueueRef.current.size > 0) {
        void pushDirtyNotes();
      }
    }
  }, [hydrateRemoteNote, persistQueueUpsert, pushDirtyNotes, refreshPendingSyncIds, setData]);
  syncDriveNowRef.current = syncDriveNow;

  useEffect(() => {
    let alive = true;
    const init = async () => {
      if (isTauri()) {
        try {
          const db = await openSharedDb();
          await loadSyncQueueSqlite(db, syncQueueRef.current);
          refreshPendingSyncIds();
          writeSyncQueueLocal(syncQueueRef.current);
        } catch { /* fallback to localStorage */ }
        const fromDb = await loadSharedSqlite(stateRef.current, false);
        if (alive && fromDb) {
          skipNextWrite.current = true;
          try { localStorage.setItem(LS_KEY, JSON.stringify(fromDb)); } catch { /* quota */ }
          stateRef.current = fromDb;
          setData(fromDb);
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
          setData((p) => ({ ...p, notes: [], tags: [], activeId: null }));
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
  }, [refreshPendingSyncIds, syncDriveNow]);

  useEffect(() => {
    const active = stateRef.current.notes.find((n) => n.id === data.activeId);
    if (active?.pendingRemote && authRef.current?.accessToken) {
      void hydrateRemoteNote(active.id);
    }
  }, [data.activeId, data.notes, hydrateRemoteNote]);

  const signInGoogle = useCallback(async (clientId: string, clientSecret?: string) => {
    const next = await signInWithGoogle(clientId, clientSecret);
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
      setData((p) => ({ ...p, notes: [], tags: [], activeId: null }));
    }
    if (next.email) {
      try { localStorage.setItem("noto.auth_email", next.email); } catch { /* quota */ }
    }
    setAuth(next);
    authRef.current = next;
    void syncDriveNow();
    return next;
  }, [refreshPendingSyncIds, syncDriveNow]);

  const signOutGoogle = useCallback(async () => {
    autoSaveSchedulerRef.current?.cancel();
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
        const db = await openSharedDb();
        await db.execute("DELETE FROM sync_queue");
        await db.execute("DELETE FROM notes");
        resetMirrorCache();
      } catch { /* noop */ }
    }
    setData((p) => ({ ...p, notes: [], tags: [], activeId: null }));
    await clearGoogleAuth();
    authRef.current = null;
    setAuth(null);
    setSyncStatus("idle");
    setSyncError(null);
    clearLastSynced();
  }, [refreshPendingSyncIds]);

  useEffect(() => {
    if (skipNextWrite.current) {
      skipNextWrite.current = false;
      return;
    }
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      try { localStorage.setItem(LS_KEY, JSON.stringify(data)); } catch { /* quota */ }
      void mirrorSqlite(data);
    }, 220);
  }, [data]);

  useEffect(() => {
    const flushForSuspend = () => {
      window.dispatchEvent(new Event("noto:flush-editor"));
      if (timer.current) {
        window.clearTimeout(timer.current);
        timer.current = null;
      }
      try { localStorage.setItem(LS_KEY, JSON.stringify(stateRef.current)); } catch { /* quota */ }
      writeSyncQueueLocal(syncQueueRef.current);
      if (isTauri()) void mirrorSqlite(stateRef.current);
      if (autoSaveRef.current && syncQueueRef.current.size > 0 && authRef.current?.accessToken) {
        autoSaveSchedulerRef.current?.cancel();
        void pushDirtyNotes();
      }
    };
    const handleResume = () => {
      if (!authRef.current?.accessToken) return;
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
    return () => {
      window.removeEventListener("pagehide", flushForSuspend);
      window.removeEventListener("pageshow", handleResume);
      window.removeEventListener("online", handleResume);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [pushDirtyNotes, syncDriveNow]);

  const refreshNotes = useCallback(async () => {
    window.dispatchEvent(new Event("noto:flush-editor"));
    if (autoSaveRef.current && syncQueueRef.current.size > 0 && authRef.current?.accessToken) {
      autoSaveSchedulerRef.current?.cancel();
      await pushDirtyNotes();
    }
    if (isTauri()) {
      const fromDb = await loadSharedSqlite(stateRef.current, true);
      if (fromDb) {
        skipNextWrite.current = true;
        try { localStorage.setItem(LS_KEY, JSON.stringify(fromDb)); } catch { /* quota */ }
        stateRef.current = fromDb;
        setData(fromDb);
      }
    }
    if (authRef.current?.accessToken) {
      await syncDriveNow();
    }
    setRefreshSeq((s) => s + 1);
  }, [pushDirtyNotes, setData, syncDriveNow]);

  const setActive = useCallback((id: string | null) => setData((d) => ({ ...d, activeId: id })), []);

  const createNote = useCallback((): string => {
    const now = Date.now();
    const res = resolveNewNote(stateRef.current.notes, stateRef.current.activeId, () => ({
      id: uid(), title: "", body: "", tags: [], favorite: false, pinned: false, createdAt: now, updatedAt: now,
    }));
    const next: Persisted = { ...stateRef.current, notes: res.notes, activeId: res.targetId };
    stateRef.current = next;
    setData(next);
    void mirrorSqlite(next);
    markDirty([res.targetId]);
    return res.targetId;
  }, [markDirty]);

  const createChildNote = useCallback((parentId: string, title = "", open = true) => {
    const now = Date.now();
    const id = uid();
    const note: Note = {
      id, title, body: "", tags: [], favorite: false, pinned: false,
      parentId, createdAt: now, updatedAt: now,
    };
    const next: Persisted = {
      ...stateRef.current,
      notes: [note, ...stateRef.current.notes],
      activeId: open ? id : stateRef.current.activeId,
    };
    stateRef.current = next;
    setData(next);
    void mirrorSqlite(next);
    markDirty([id]);
    return id;
  }, [markDirty]);

  const updateNote = useCallback((id: string, title: string, body: string) => {
    const state = stateRef.current;
    const cur = state.notes.find((n) => n.id === id);
    if (!cur || (cur.title === title && cur.body === body)) return;

    const queued = syncQueueRef.current.get(id);
    const savedContent = queued ? queued.savedContent : cur.pendingRemote ? undefined : {
      title: cur.title,
      body: cur.body,
      editorBody: blocksToMarkdown(markdownToBlocks(cur.body)),
      updatedAt: cur.updatedAt,
    };
    const reverted = savedContent && title === savedContent.title &&
      (body === savedContent.body || body === savedContent.editorBody);
    if (reverted && !queued) return;

    const next = {
      ...state,
      notes: state.notes.map((n) => n.id === id ? {
        ...n, title, body: reverted ? savedContent.body : body,
        pendingRemote: false, updatedAt: reverted ? savedContent.updatedAt : Date.now(),
      } : n),
    };
    stateRef.current = next;
    setData(next);
    if (reverted && queued) {
      try { localStorage.setItem(LS_KEY, JSON.stringify(next)); } catch { /* quota */ }
      clearSyncEntries(syncQueueRef.current, [id]);
      if (syncQueueRef.current.size === 0) autoSaveSchedulerRef.current?.cancel();
      refreshPendingSyncIds();
      persistQueueDelete([id], queued.updatedAt);
    } else {
      markDirty([id], "upsert", false, savedContent);
    }
  }, [markDirty, persistQueueDelete, refreshPendingSyncIds]);

  const deleteNote = useCallback((id: string, visibleNeighborId?: string | null) => {
    const now = Date.now();
    const cutoff = now - TRASH_TTL_MS;
    const expiredIds = stateRef.current.notes
      .filter((n) => n.id !== id && !!n.deletedAt && n.deletedAt <= cutoff)
      .map((n) => n.id);
    const childIds = stateRef.current.notes
      .filter((n) => n.parentId === id && !n.deletedAt)
      .map((n) => n.id);
    setData((d) => {
      const ordered = d.notes
        .filter((n) => !n.deletedAt)
        .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.createdAt - a.createdAt);
      const idx = ordered.findIndex((n) => n.id === id);
      const notes = d.notes
        .filter((n) => !n.deletedAt || n.deletedAt > cutoff)
        .map((n) => (n.id === id ? { ...n, deletedAt: now, pinned: false } : n.parentId === id ? { ...n, parentId: null } : n));
      const neighbor = idx >= 0 ? (ordered[idx + 1] ?? ordered[idx - 1]) : null;
      const nextActive = visibleNeighborId === null ? null
        : notes.find((n) => n.id === visibleNeighborId && !n.deletedAt)?.id
          ?? neighbor?.id ?? notes.find((n) => !n.deletedAt)?.id ?? null;
      const activeId = d.activeId === id ? nextActive : d.activeId;
      return { ...d, notes, activeId };
    });
    markDirty([id, ...childIds], "upsert", true);
    if (expiredIds.length > 0) markDirty(expiredIds, "delete", true);
  }, [markDirty]);

  const restoreNote = useCallback((id: string) => {
    setData((d) => ({
      ...d,
      notes: d.notes.map((n) => (n.id === id ? { ...n, deletedAt: null } : n)),
      activeId: id,
    }));
    markDirty([id], "upsert", true);
  }, [markDirty]);

  const purgeNote = useCallback((id: string) => {
    pendingDbDeletes.add(id);
    setData((d) => ({ ...d, notes: d.notes.filter((n) => n.id !== id) }));
    markDirty([id], "delete", true);
  }, [markDirty]);

  const emptyTrash = useCallback(() => {
    const trashedIds = stateRef.current.notes.filter((n) => !!n.deletedAt).map((n) => n.id);
    for (const id of trashedIds) pendingDbDeletes.add(id);
    setData((d) => ({ ...d, notes: d.notes.filter((n) => !n.deletedAt) }));
    if (trashedIds.length > 0) markDirty(trashedIds, "delete", true);
  }, [markDirty]);

  const duplicateNote = useCallback((id: string) => {
    if (!stateRef.current.notes.some((n) => n.id === id)) return;
    const nid = uid();
    const now = Date.now();
    setData((d) => {
      const src = d.notes.find((n) => n.id === id);
      if (!src) return d;
      const copy: Note = { ...src, id: nid, title: src.title ? `${src.title} copy` : "Untitled copy", pinned: false, createdAt: now, updatedAt: now };
      return { ...d, notes: [copy, ...d.notes], activeId: nid };
    });
    markDirty([nid]);
  }, [markDirty]);

  const toggleFavorite = useCallback((id: string) => {
    setData((d) => ({ ...d, notes: d.notes.map((n) => (n.id === id ? { ...n, favorite: !n.favorite } : n)) }));
    markDirty([id]);
  }, [markDirty]);

  const togglePin = useCallback((id: string) => {
    setData((d) => ({ ...d, notes: d.notes.map((n) => (n.id === id ? { ...n, pinned: !n.pinned } : n)) }));
    markDirty([id]);
  }, [markDirty]);

  const lockAllNotes = useCallback(() => {
    const state = stateRef.current;
    const unlocked = state.notes.filter((note) => !note.deletedAt && !note.locked);
    if (!unlocked.length || unlocked.some((note) => note.pendingRemote)) return;
    const ids = new Set(unlocked.map((note) => note.id));
    const next = {
      ...state,
      notes: state.notes.map((note) => ids.has(note.id) ? { ...note, locked: true } : note),
    };
    stateRef.current = next;
    setData(next);
    markDirty([...ids], "upsert", true);
  }, [markDirty]);

  const toggleLock = useCallback((id: string) => {
    const wasLocked = !!stateRef.current.notes.find((n) => n.id === id)?.locked;
    setData((d) => ({ ...d, notes: d.notes.map((n) => (n.id === id ? { ...n, locked: !n.locked } : n)) }));
    markDirty([id], "upsert", !wasLocked);
  }, [markDirty]);

  const setNoteWide = useCallback((id: string, wide: boolean | null) => {
    setData((d) => ({ ...d, notes: d.notes.map((n) => (n.id === id ? { ...n, wide } : n)) }));
    markDirty([id]);
  }, [markDirty]);

  const addTag = useCallback((raw: string) => {
    const name = raw.trim();
    if (!name) return false;
    if (stateRef.current.tags.some((t) => t.name.toLowerCase() === name.toLowerCase())) return false;
    setData((d) => {
      if (d.tags.some((t) => t.name.toLowerCase() === name.toLowerCase())) return d;
      return { ...d, tags: [...d.tags, { id: uid(), name, icon: "dot" }] };
    });
    markDirty(["__index__"], "index");
    return true;
  }, [markDirty]);

  const deleteTag = useCallback((tagId: string) => {
    const affectedIds = stateRef.current.notes.filter((n) => n.tags.includes(tagId)).map((n) => n.id);
    setData((d) => ({
      ...d,
      tags: d.tags.filter((t) => t.id !== tagId),
      notes: d.notes.map((n) => ({ ...n, tags: n.tags.filter((x) => x !== tagId) })),
    }));
    markDirty(["__index__"], "index");
    if (affectedIds.length > 0) markDirty(affectedIds);
  }, [markDirty]);

  const toggleNoteTag = useCallback((noteId: string, tagId: string) => {
    setData((d) => ({
      ...d,
      notes: d.notes.map((n) =>
        n.id === noteId
          ? { ...n, tags: n.tags.includes(tagId) ? n.tags.filter((x) => x !== tagId) : [...n.tags, tagId] }
          : n,
      ),
    }));
    markDirty([noteId]);
  }, [markDirty]);

  const cutoff = Date.now() - TRASH_TTL_MS;
  const activeNotes = useMemo(() => data.notes.filter((n) => !n.deletedAt), [data.notes]);
  const trashedNotes = data.notes
    .filter((n) => !!n.deletedAt && n.deletedAt > cutoff)
    .sort((a, b) => (b.deletedAt ?? 0) - (a.deletedAt ?? 0));
  const activeNote = activeNotes.find((n) => n.id === data.activeId) ?? null;

  const updatingNoteIds = useMemo(() => {
    const out = new Set<string>();
    if (hydratingId) out.add(hydratingId);
    for (const n of data.notes) {
      if (n.pendingRemote) out.add(n.id);
    }
    if (auth?.accessToken) {
      for (const id of pendingSyncIds) out.add(id);
    }
    return out;
  }, [hydratingId, data.notes, auth?.accessToken, pendingSyncIds]);

  const unlockedNotes = activeNotes.filter((note) => !note.locked);

  const setBulletStyle = useCallback((bulletStyle: BulletStyle) => {
    setData((prev) => ({ ...prev, bulletStyle }));
    try { localStorage.setItem(LS_KEY, JSON.stringify({ ...stateRef.current, bulletStyle })); } catch { /* quota */ }
  }, [setData]);

  return {
    lockAllNotes,
    canLockAllNotes: unlockedNotes.length > 0 && unlockedNotes.every((note) => !note.pendingRemote),
    notes: activeNotes,
    defaultNoteIcon: data.defaultNoteIcon ?? "apps",
    bulletStyle: data.bulletStyle ?? "dot",
    setBulletStyle,
    trashedNotes,
    tags: data.tags,
    activeId: data.activeId,
    activeNote,
    setActive,
    createNote,
    createChildNote,
    updateNote,
    deleteNote,
    restoreNote,
    purgeNote,
    emptyTrash,
    saveNote,
    flushAutoSave,
    autoSave,
    setAutoSave,
    duplicateNote,
    toggleFavorite,
    togglePin,
    toggleLock,
    setNoteWide,
    addTag,
    deleteTag,
    toggleNoteTag,
    refreshNotes,
    refreshSeq,
    auth,
    authLoaded,
    syncStatus,
    syncError,
    lastSyncedAt,
    hydratingId,
    updatingNoteIds,
    signInGoogle,
    signOutGoogle,
    syncDriveNow,
  };
}
