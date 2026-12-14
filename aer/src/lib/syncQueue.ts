export type SyncOp = "upsert" | "delete" | "index";

export interface SavedContent {
  title: string;
  body: string;
  editorBody: string;
  updatedAt: number;
}

export interface SyncQueueEntry {
  noteId: string;
  op: SyncOp;
  updatedAt: number;
  retryCount: number;
  lastError: string | null;
  savedContent?: SavedContent;
}

export const SYNC_QUEUE_LS_KEY = "noto.sync_queue.v1";

export const SYNC_QUEUE_SQL = `
CREATE TABLE IF NOT EXISTS sync_queue(
  note_id TEXT PRIMARY KEY,
  op TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  retry_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT
);
`;

export type SyncQueueMap = Map<string, SyncQueueEntry>;

export function enqueueSyncEntries(
  queue: SyncQueueMap,
  noteIds: string[],
  op: SyncOp = "upsert",
  now = Date.now(),
): SyncQueueEntry[] {
  const updated: SyncQueueEntry[] = [];
  for (const noteId of noteIds) {
    if (!noteId) continue;
    const prev = queue.get(noteId);
    const entry: SyncQueueEntry = {
      noteId,
      op: op === "delete" ? "delete" : prev?.op === "delete" && op === "index" ? "delete" : op,
      updatedAt: Math.max(now, (prev?.updatedAt ?? -1) + 1),
      retryCount: 0,
      lastError: null,
    };
    queue.set(noteId, entry);
    updated.push(entry);
  }
  return updated;
}

export function markSyncEntriesFailed(
  queue: SyncQueueMap,
  noteIds: string[],
  error: string,
): SyncQueueEntry[] {
  const updated: SyncQueueEntry[] = [];
  for (const noteId of noteIds) {
    const prev = queue.get(noteId);
    if (!prev) continue;
    const entry: SyncQueueEntry = {
      ...prev,
      retryCount: prev.retryCount + 1,
      lastError: error,
    };
    queue.set(noteId, entry);
    updated.push(entry);
  }
  return updated;
}

export function clearSyncEntries(queue: SyncQueueMap, noteIds: string[]): void {
  for (const noteId of noteIds) {
    queue.delete(noteId);
  }
}

export function readSyncQueueLocal(lsKey = SYNC_QUEUE_LS_KEY): SyncQueueMap {
  const map: SyncQueueMap = new Map();
  try {
    if (typeof localStorage === "undefined") return map;
    const raw = localStorage.getItem(lsKey);
    if (!raw) return map;
    const parsed = JSON.parse(raw) as SyncQueueEntry[];
    if (!Array.isArray(parsed)) return map;
    for (const e of parsed) {
      if (e && typeof e.noteId === "string" && e.noteId) {
        map.set(e.noteId, {
          noteId: e.noteId,
          op: e.op === "delete" || e.op === "index" ? e.op : "upsert",
          updatedAt: Number(e.updatedAt) || 0,
          retryCount: Number(e.retryCount) || 0,
          lastError: typeof e.lastError === "string" ? e.lastError : null,
        });
      }
    }
  } catch { /* ignore malformed storage */ }
  return map;
}

export function writeSyncQueueLocal(queue: SyncQueueMap, lsKey = SYNC_QUEUE_LS_KEY): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(lsKey, JSON.stringify(Array.from(queue.values(), ({ savedContent, ...entry }) => entry)));
  } catch { /* quota */ }
}

interface SqlDb {
  execute: (sql: string, bind?: unknown[]) => Promise<unknown>;
  select: <T>(sql: string, bind?: unknown[]) => Promise<T>;
}

export async function loadSyncQueueSqlite(db: SqlDb, into: SyncQueueMap): Promise<SyncQueueMap> {
  await db.execute(SYNC_QUEUE_SQL);
  const rows = await db.select<{
    note_id: string;
    op: string;
    updated_at: number;
    retry_count: number;
    last_error: string | null;
  }[]>("SELECT note_id, op, updated_at, retry_count, last_error FROM sync_queue");
  for (const r of rows) {
    const existing = into.get(r.note_id);
    if (!existing || r.updated_at >= existing.updatedAt) {
      into.set(r.note_id, {
        noteId: r.note_id,
        op: r.op === "delete" || r.op === "index" ? r.op : "upsert",
        updatedAt: r.updated_at,
        retryCount: r.retry_count ?? 0,
        lastError: r.last_error ?? null,
      });
    }
  }
  return into;
}

export async function upsertSyncQueueSqlite(db: SqlDb, entries: SyncQueueEntry[]): Promise<void> {
  if (entries.length === 0) return;
  await db.execute(SYNC_QUEUE_SQL);
  for (const e of entries) {
    await db.execute(
      "INSERT INTO sync_queue(note_id,op,updated_at,retry_count,last_error) VALUES(?,?,?,?,?) ON CONFLICT(note_id) DO UPDATE SET op=excluded.op, updated_at=excluded.updated_at, retry_count=excluded.retry_count, last_error=excluded.last_error",
      [e.noteId, e.op, e.updatedAt, e.retryCount, e.lastError],
    );
  }
}

export async function deleteSyncQueueSqlite(db: SqlDb, noteIds: string[], expectedRevision?: number): Promise<void> {
  if (noteIds.length === 0) return;
  await db.execute(SYNC_QUEUE_SQL);
  for (const id of noteIds) {
    if (expectedRevision === undefined) {
      await db.execute("DELETE FROM sync_queue WHERE note_id = ?", [id]);
    } else {
      await db.execute("DELETE FROM sync_queue WHERE note_id = ? AND updated_at = ?", [id, expectedRevision]);
    }
  }
}
