import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { resolveNewNote, uid, type Note, type Tag } from "./blocks";
import {
  clearGoogleAuth, deleteDriveNote, getValidAccessToken, listAppDataFileMap, listAppDataNoteIds, noteContentHash,
  pullDriveIndex, pullDriveNote, pushDriveIndex, pushDriveNote, readGoogleAuth, signInWithGoogle, writeGoogleAuth,
  type DriveIndex, type DriveIndexEntry, type GoogleAuthState,
} from "./driveSync";
import {
  clearSyncEntries, deleteSyncQueueSqlite, enqueueSyncEntries, loadSyncQueueSqlite, markSyncEntriesFailed,
  readSyncQueueLocal, SYNC_QUEUE_SQL, upsertSyncQueueSqlite, writeSyncQueueLocal,
  type SyncOp, type SyncQueueEntry, type SyncQueueMap,
} from "./syncQueue";

const LS_KEY = "noto.lite.v1";
const MIGRATED_KEY = "noto.lite.shared_migrated";
export const TRASH_TTL_MS = 24 * 60 * 60 * 1000;

interface SharedTag extends Tag {
  icon?: string;
}

interface Persisted {
  notes: Note[];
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
        body: "Ultra-lightweight, local-first Markdown notes.\n\n- Type `/` for headings, checklists, tables, code blocks, or images\n- Paste images directly (`⌘V`) or drop an image URL\n- Press `⌘K` to search, `⌘N` for a new note, `⌘B` to toggle sidebar, `⌘1–9` to jump",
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

async function openSharedDb() {
  const { invoke } = await import("@tauri-apps/api/core");
  const { default: Database } = await import("@tauri-apps/plugin-sql");
  const url = await invoke<string>("shared_db_url");
  const db = await Database.load(url);
  await db.execute(BOOTSTRAP_SQL);
  for (const sql of [
    "ALTER TABLE notes ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE notes ADD COLUMN deleted_at INTEGER",
    "ALTER TABLE notes ADD COLUMN wide INTEGER",
    "ALTER TABLE notes ADD COLUMN locked INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE notes ADD COLUMN parent_id TEXT",
  ]) {
    try { await db.execute(sql); } catch { /* already exists */ }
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
      favorite: number; pinned?: number; wide?: number | null; locked?: number; parent_id?: string | null; created_at: number; updated_at: number; deleted_at?: number | null;
    }[]>("SELECT id, title, body_md, tags, favorite, pinned, wide, locked, parent_id, created_at, updated_at, deleted_at FROM notes");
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
          createdAt: r.created_at,
          updatedAt: r.updated_at,
          deletedAt: r.deleted_at ?? null,
        };
      });

    const stateRows = await db.select<{ key: string; value: string }[]>("SELECT key, value FROM app_state WHERE key IN ('tags','tabs')");
    let tags = localState.tags;
    let activeId = localState.activeId;
    for (const sr of stateRows) {
      if (sr.key === "tags") {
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
    if (!activeId || !activeSet.has(activeId)) activeId = notes.find((n) => !n.deletedAt)?.id ?? null;
    return { notes, tags, activeId };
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
      }
    }
    for (const n of p.notes) {
      await db.execute(
        "INSERT INTO notes(id,title,body_md,tags,favorite,pinned,folder_id,parent_id,created_at,updated_at,deleted_at,wide,locked) VALUES(?,?,?,?,?,?,NULL,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title, body_md=excluded.body_md, tags=excluded.tags, favorite=excluded.favorite, pinned=excluded.pinned, parent_id=excluded.parent_id, updated_at=excluded.updated_at, deleted_at=excluded.deleted_at, wide=excluded.wide, locked=excluded.locked",
        [n.id, n.title, n.body, JSON.stringify(n.tags), n.favorite ? 1 : 0, n.pinned ? 1 : 0, n.parentId ?? null, n.createdAt, n.updatedAt, n.deletedAt ?? null, n.wide === undefined || n.wide === null ? null : n.wide ? 1 : 0, n.locked ? 1 : 0],
      );
    }
    const tagsWithIcons = p.tags.map((t) => ({ id: t.id, name: t.name, icon: t.icon ?? "dot" }));
    await db.execute("INSERT INTO app_state(key,value) VALUES('tags',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", [JSON.stringify(tagsWithIcons)]);
  } catch {
    /* localStorage remains source of truth */
  }
}

export function useStore() {
  const [data, setData] = useState<Persisted>(load);
  const timer = useRef<number | null>(null);
  const skipNextWrite = useRef(false);
  const [refreshSeq, setRefreshSeq] = useState(0);
  const [auth, setAuth] = useState<GoogleAuthState | null>(null);
  const [authLoaded, setAuthLoaded] = useState(false);
  const [syncStatus, setSyncStatus] = useState<"idle" | "syncing" | "error">("idle");
  const [syncError, setSyncError] = useState<string | null>(null);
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
  const drivePushTimerRef = useRef<number | null>(null);
  const syncingRef = useRef(false);
  const pushingRef = useRef(false);
  const repushRef = useRef(false);

  const stateRef = useRef<Persisted>(data);
  stateRef.current = data;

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
    locked: !!n.locked,
    parentId: n.parentId ?? null,
    hash: noteContentHash(n.title, n.body ?? ""),
  });

  const persistQueueUpsert = useCallback((entries: SyncQueueEntry[]) => {
    writeSyncQueueLocal(syncQueueRef.current);
    if (!isTauri() || entries.length === 0) return;
    void openSharedDb().then((db) => upsertSyncQueueSqlite(db, entries)).catch(() => {});
  }, []);

  const persistQueueDelete = useCallback((ids: string[]) => {
    writeSyncQueueLocal(syncQueueRef.current);
    if (!isTauri() || ids.length === 0) return;
    void openSharedDb().then((db) => deleteSyncQueueSqlite(db, ids)).catch(() => {});
  }, []);

  const pushDirtyNotes = useCallback(async () => {
    const curAuth = authRef.current;
    if (!curAuth?.accessToken || syncQueueRef.current.size === 0) return;
    if (pushingRef.current) {
      repushRef.current = true;
      return;
    }
    pushingRef.current = true;
    const pending = Array.from(syncQueueRef.current.values());
    const ids = pending.map((e) => e.noteId);
    setSyncStatus("syncing");
    try {
      const { token, auth: nextAuth } = await getValidAccessToken(curAuth);
      if (nextAuth !== authRef.current) setAuth(nextAuth);
      const fileMap = await listAppDataFileMap(token);
      const noteOps = pending.filter((e) => e.op !== "index");
      for (let i = 0; i < noteOps.length; i += 4) {
        await Promise.all(
          noteOps.slice(i, i + 4).map(async (entry) => {
            const knownId = fileMap.get(`note-${entry.noteId}.json`) ?? null;
            if (entry.op === "delete") {
              await deleteDriveNote(token, entry.noteId, knownId);
              return;
            }
            const n = stateRef.current.notes.find((x) => x.id === entry.noteId);
            if (!n) return;
            await pushDriveNote(token, { ...toDriveEntry(n), body: n.body ?? "" }, knownId);
          }),
        );
      }
      const nextIndex: DriveIndex = {
        rev: Date.now(),
        notes: stateRef.current.notes.map(toDriveEntry),
        tags: stateRef.current.tags ?? [],
      };
      driveIndexFileIdRef.current = await pushDriveIndex(token, nextIndex, driveIndexFileIdRef.current ?? fileMap.get("noteworthy-index.json") ?? null);
      const confirmedIds = pending
        .filter((e) => syncQueueRef.current.get(e.noteId)?.updatedAt === e.updatedAt)
        .map((e) => e.noteId);
      clearSyncEntries(syncQueueRef.current, confirmedIds);
      refreshPendingSyncIds();
      persistQueueDelete(confirmedIds);
      setSyncStatus("idle");
      setSyncError(null);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Sync failed";
      const failed = markSyncEntriesFailed(syncQueueRef.current, ids, msg);
      persistQueueUpsert(failed);
      setSyncStatus("error");
      setSyncError(msg);
    } finally {
      pushingRef.current = false;
      if (repushRef.current && syncQueueRef.current.size > 0) {
        repushRef.current = false;
        void pushDirtyNotes();
      }
    }
  }, [persistQueueDelete, persistQueueUpsert, refreshPendingSyncIds]);

  const markDirty = useCallback((ids: string[], op: SyncOp = "upsert") => {
    const entries = enqueueSyncEntries(syncQueueRef.current, ids, op);
    if (entries.length === 0) return;
    refreshPendingSyncIds();
    persistQueueUpsert(entries);
    if (!authRef.current?.accessToken) return;
    if (drivePushTimerRef.current) window.clearTimeout(drivePushTimerRef.current);
    drivePushTimerRef.current = window.setTimeout(() => { void pushDirtyNotes(); }, 500);
  }, [persistQueueUpsert, pushDirtyNotes, refreshPendingSyncIds]);

  const hydrateRemoteNote = useCallback(async (noteId: string, knownFileId?: string | null) => {
    const curAuth = authRef.current;
    if (!curAuth?.accessToken) return;
    setHydratingId(noteId);
    try {
      const { token, auth: nextAuth } = await getValidAccessToken(curAuth);
      if (nextAuth !== authRef.current) setAuth(nextAuth);
      const remote = await pullDriveNote(token, noteId, knownFileId);
      if (remote) {
        setData((p) => ({
          ...p,
          notes: p.notes.map((n) =>
            n.id === noteId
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
    syncingRef.current = true;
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
          if (!local || (r.hash !== localHash && r.updatedAt >= local.updatedAt) || local.pendingRemote) {
            nextNotes.push({
              id: r.id,
              title: r.title,
              body: local?.body ?? "",
              tags: r.tags ?? [],
              favorite: !!r.favorite,
              pinned: !!r.pinned,
              wide: r.wide ?? r.fullWidth ?? null,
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
          } else {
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
          const activeValid = p.activeId && mergedNotes.some((n) => n.id === p.activeId && !n.deletedAt);
          const nextActive = activeValid ? p.activeId : (mergedNotes.find((n) => !n.deletedAt)?.id ?? null);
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
          const nextActive = recovered.find((n) => !n.deletedAt)?.id ?? null;
          setData((p) => ({ ...p, notes: recovered, activeId: nextActive }));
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

      if (syncQueueRef.current.size > 0) {
        await pushDirtyNotes();
      }
      setSyncStatus("idle");
      setSyncError(null);
    } catch (e) {
      setSyncStatus("error");
      setSyncError(e instanceof Error ? e.message : "Sync failed");
    } finally {
      syncingRef.current = false;
    }
  }, [hydrateRemoteNote, persistQueueUpsert, pushDirtyNotes, refreshPendingSyncIds]);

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
      setAuth(a);
      setAuthLoaded(true);
      if (a?.accessToken) void syncDriveNow();
    };
    void init();

    const flushAndSync = () => {
      if (isTauri() && !authRef.current?.accessToken) {
        void loadSharedSqlite(stateRef.current, true).then((fromDb) => {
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
          setData(next);
        });
      }
      if (!authRef.current?.accessToken) return;
      if (syncQueueRef.current.size > 0) {
        void pushDirtyNotes().then(() => syncDriveNow());
      } else {
        void syncDriveNow();
      }
    };
    const onFocus = () => flushAndSync();
    const onVisibility = () => { if (document.visibilityState === "visible") flushAndSync(); };
    const onOnline = () => flushAndSync();
    const onBeforeUnload = () => {
      if (authRef.current?.accessToken && syncQueueRef.current.size > 0) {
        if (drivePushTimerRef.current) window.clearTimeout(drivePushTimerRef.current);
        void pushDirtyNotes();
      }
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", onOnline);
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      alive = false;
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, [pushDirtyNotes, refreshPendingSyncIds, syncDriveNow]);

  useEffect(() => {
    const active = stateRef.current.notes.find((n) => n.id === data.activeId);
    if (active?.pendingRemote && authRef.current?.accessToken) {
      void hydrateRemoteNote(active.id);
    }
  }, [data.activeId, data.notes, hydrateRemoteNote]);

  const signInGoogle = useCallback(async (clientId: string, clientSecret?: string) => {
    const next = await signInWithGoogle(clientId, clientSecret);
    setAuth(next);
    authRef.current = next;
    void syncDriveNow();
    return next;
  }, [syncDriveNow]);

  const continueOffline = useCallback(async () => {
    const next: GoogleAuthState = {
      clientId: authRef.current?.clientId ?? "",
      clientSecret: authRef.current?.clientSecret,
      accessToken: "",
      refreshToken: "",
      expiresAt: 0,
      email: "",
      offlineMode: true,
    };
    await writeGoogleAuth(next);
    setAuth(next);
  }, []);

  const signOutGoogle = useCallback(async () => {
    await clearGoogleAuth();
    setAuth(null);
    setSyncStatus("idle");
    setSyncError(null);
  }, []);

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

  const refreshNotes = useCallback(async () => {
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
  }, [syncDriveNow]);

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
    setData((d) => ({
      ...d,
      notes: d.notes.map((n) => (n.id === id ? { ...n, title, body, pendingRemote: false, updatedAt: Date.now() } : n)),
    }));
    markDirty([id]);
  }, [markDirty]);

  const deleteNote = useCallback((id: string) => {
    const now = Date.now();
    const cutoff = now - TRASH_TTL_MS;
    const expiredIds = stateRef.current.notes
      .filter((n) => n.id !== id && !!n.deletedAt && n.deletedAt <= cutoff)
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
      const nextActive = neighbor?.id ?? notes.find((n) => !n.deletedAt)?.id ?? null;
      const activeId = d.activeId === id ? nextActive : d.activeId;
      return { ...d, notes, activeId };
    });
    markDirty([id]);
    if (expiredIds.length > 0) markDirty(expiredIds, "delete");
  }, [markDirty]);

  const restoreNote = useCallback((id: string) => {
    setData((d) => ({
      ...d,
      notes: d.notes.map((n) => (n.id === id ? { ...n, deletedAt: null } : n)),
      activeId: id,
    }));
    markDirty([id]);
  }, [markDirty]);

  const purgeNote = useCallback((id: string) => {
    pendingDbDeletes.add(id);
    setData((d) => ({ ...d, notes: d.notes.filter((n) => n.id !== id) }));
    markDirty([id], "delete");
  }, [markDirty]);

  const emptyTrash = useCallback(() => {
    const trashedIds = stateRef.current.notes.filter((n) => !!n.deletedAt).map((n) => n.id);
    for (const id of trashedIds) pendingDbDeletes.add(id);
    setData((d) => ({ ...d, notes: d.notes.filter((n) => !n.deletedAt) }));
    if (trashedIds.length > 0) markDirty(trashedIds, "delete");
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

  const toggleLock = useCallback((id: string) => {
    setData((d) => ({ ...d, notes: d.notes.map((n) => (n.id === id ? { ...n, locked: !n.locked } : n)) }));
    markDirty([id]);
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
  const activeNotes = data.notes.filter((n) => !n.deletedAt);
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

  return {
    notes: activeNotes,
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
    hydratingId,
    updatingNoteIds,
    signInGoogle,
    signOutGoogle,
    continueOffline,
    syncDriveNow,
  };
}
