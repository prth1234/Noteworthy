import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { resolveNewNote, uid, type Note, type Tag } from "./blocks";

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

const BOOTSTRAP_SQL = `
CREATE TABLE IF NOT EXISTS notes(id TEXT PRIMARY KEY, title TEXT NOT NULL DEFAULT '', body_md TEXT NOT NULL DEFAULT '', tags TEXT NOT NULL DEFAULT '[]', favorite INTEGER NOT NULL DEFAULT 0, folder_id TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(title, body_md, tags, content='notes', content_rowid='rowid');
CREATE TABLE IF NOT EXISTS folders(id TEXT PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS app_state(key TEXT PRIMARY KEY, value TEXT NOT NULL);
`;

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
      favorite: number; pinned?: number; wide?: number | null; created_at: number; updated_at: number; deleted_at?: number | null;
    }[]>("SELECT id, title, body_md, tags, favorite, pinned, wide, created_at, updated_at, deleted_at FROM notes");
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
    const existing = await db.select<{ id: string }[]>("SELECT id FROM notes");
    for (const row of existing) {
      if (!ids.has(row.id)) await db.execute("DELETE FROM notes WHERE id = ?", [row.id]);
    }
    for (const n of p.notes) {
      await db.execute(
        "INSERT INTO notes(id,title,body_md,tags,favorite,pinned,folder_id,created_at,updated_at,deleted_at,wide) VALUES(?,?,?,?,?,?,NULL,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title, body_md=excluded.body_md, tags=excluded.tags, favorite=excluded.favorite, pinned=excluded.pinned, updated_at=excluded.updated_at, deleted_at=excluded.deleted_at, wide=excluded.wide",
        [n.id, n.title, n.body, JSON.stringify(n.tags), n.favorite ? 1 : 0, n.pinned ? 1 : 0, n.createdAt, n.updatedAt, n.deletedAt ?? null, n.wide === undefined || n.wide === null ? null : n.wide ? 1 : 0],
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

  const stateRef = useRef<Persisted>(data);
  stateRef.current = data;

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

  // Hydrate from shared noto.db on startup and window focus so Noteworthy & Noteworthy Aer stay in sync.
  useEffect(() => {
    if (!isTauri()) return;
    let alive = true;
    const syncIn = async (preserveSelection = false) => {
      const fromDb = await loadSharedSqlite(stateRef.current, preserveSelection);
      if (!alive || !fromDb) return;
      skipNextWrite.current = true;
      try { localStorage.setItem(LS_KEY, JSON.stringify(fromDb)); } catch { /* quota */ }
      stateRef.current = fromDb;
      setData(fromDb);
    };
    void syncIn(false);
    const onFocus = () => { void syncIn(true); };
    window.addEventListener("focus", onFocus);
    return () => { alive = false; window.removeEventListener("focus", onFocus); };
  }, []);

  const refreshNotes = useCallback(async () => {
    if (!isTauri()) { setRefreshSeq((s) => s + 1); return; }
    const fromDb = await loadSharedSqlite(stateRef.current, true);
    if (fromDb) {
      skipNextWrite.current = true;
      try { localStorage.setItem(LS_KEY, JSON.stringify(fromDb)); } catch { /* quota */ }
      stateRef.current = fromDb;
      setData(fromDb);
    }
    setRefreshSeq((s) => s + 1);
  }, []);

  const setActive = useCallback((id: string | null) => setData((d) => ({ ...d, activeId: id })), []);

  const createNote = useCallback((): string => {
    const now = Date.now();
    const res = resolveNewNote(stateRef.current.notes, stateRef.current.activeId, () => ({
      id: uid(), title: "", body: "", tags: [], favorite: false, pinned: false, createdAt: now, updatedAt: now,
    }));
    const next: Persisted = { ...stateRef.current, notes: res.notes, activeId: res.targetId };
    stateRef.current = next;
    setData(next);
    return res.targetId;
  }, []);

  const updateNote = useCallback((id: string, title: string, body: string) => {
    setData((d) => ({
      ...d,
      notes: d.notes.map((n) => (n.id === id ? { ...n, title, body, updatedAt: Date.now() } : n)),
    }));
  }, []);

  const deleteNote = useCallback((id: string) => {
    const now = Date.now();
    const cutoff = now - TRASH_TTL_MS;
    setData((d) => {
      const notes = d.notes
        .filter((n) => !n.deletedAt || n.deletedAt > cutoff)
        .map((n) => (n.id === id ? { ...n, deletedAt: now, pinned: false } : n));
      const activeId = d.activeId === id ? (notes.find((n) => !n.deletedAt)?.id ?? null) : d.activeId;
      return { ...d, notes, activeId };
    });
  }, []);

  const restoreNote = useCallback((id: string) => {
    setData((d) => ({
      ...d,
      notes: d.notes.map((n) => (n.id === id ? { ...n, deletedAt: null } : n)),
      activeId: id,
    }));
  }, []);

  const purgeNote = useCallback((id: string) => {
    setData((d) => ({ ...d, notes: d.notes.filter((n) => n.id !== id) }));
  }, []);

  const emptyTrash = useCallback(() => {
    setData((d) => ({ ...d, notes: d.notes.filter((n) => !n.deletedAt) }));
  }, []);

  const duplicateNote = useCallback((id: string) => {
    const nid = uid();
    const now = Date.now();
    setData((d) => {
      const src = d.notes.find((n) => n.id === id);
      if (!src) return d;
      const copy: Note = { ...src, id: nid, title: src.title ? `${src.title} copy` : "Untitled copy", pinned: false, createdAt: now, updatedAt: now };
      return { ...d, notes: [copy, ...d.notes], activeId: nid };
    });
  }, []);

  const toggleFavorite = useCallback((id: string) => {
    setData((d) => ({ ...d, notes: d.notes.map((n) => (n.id === id ? { ...n, favorite: !n.favorite } : n)) }));
  }, []);

  const togglePin = useCallback((id: string) => {
    setData((d) => ({ ...d, notes: d.notes.map((n) => (n.id === id ? { ...n, pinned: !n.pinned } : n)) }));
  }, []);

  const setNoteWide = useCallback((id: string, wide: boolean | null) => {
    setData((d) => ({ ...d, notes: d.notes.map((n) => (n.id === id ? { ...n, wide } : n)) }));
  }, []);

  const addTag = useCallback((raw: string) => {
    const name = raw.trim();
    if (!name) return false;
    let added = false;
    setData((d) => {
      if (d.tags.some((t) => t.name.toLowerCase() === name.toLowerCase())) return d;
      added = true;
      return { ...d, tags: [...d.tags, { id: uid(), name, icon: "dot" }] };
    });
    return added;
  }, []);

  const deleteTag = useCallback((tagId: string) => {
    setData((d) => ({
      ...d,
      tags: d.tags.filter((t) => t.id !== tagId),
      notes: d.notes.map((n) => ({ ...n, tags: n.tags.filter((x) => x !== tagId) })),
    }));
  }, []);

  const toggleNoteTag = useCallback((noteId: string, tagId: string) => {
    setData((d) => ({
      ...d,
      notes: d.notes.map((n) =>
        n.id === noteId
          ? { ...n, tags: n.tags.includes(tagId) ? n.tags.filter((x) => x !== tagId) : [...n.tags, tagId] }
          : n,
      ),
    }));
  }, []);

  const cutoff = Date.now() - TRASH_TTL_MS;
  const activeNotes = data.notes.filter((n) => !n.deletedAt);
  const trashedNotes = data.notes
    .filter((n) => !!n.deletedAt && n.deletedAt > cutoff)
    .sort((a, b) => (b.deletedAt ?? 0) - (a.deletedAt ?? 0));
  const activeNote = activeNotes.find((n) => n.id === data.activeId) ?? null;

  return {
    notes: activeNotes,
    trashedNotes,
    tags: data.tags,
    activeId: data.activeId,
    activeNote,
    setActive,
    createNote,
    updateNote,
    deleteNote,
    restoreNote,
    purgeNote,
    emptyTrash,
    duplicateNote,
    toggleFavorite,
    togglePin,
    setNoteWide,
    addTag,
    deleteTag,
    toggleNoteTag,
    refreshNotes,
    refreshSeq,
  };
}
