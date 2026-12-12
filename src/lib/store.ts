import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Folder, Note, Settings, Tag } from "./types";
import { DEFAULT_SETTINGS } from "./types";
import { welcomeNote } from "./blocks";
import { isTauri, uid } from "./utils";

/*
 * Persistence architecture (offline-first, local-first):
 *
 *  - Inside Tauri (macOS .app): SQLite via @tauri-apps/plugin-sql.
 *    Schema: notes(id, title, body_md, tags, favorite, folder_id,
 *    created_at, updated_at) + FTS5 virtual table for instant search,
 *    plus folders / settings / tabs tables. See src-tauri/src/db.rs
 *    and the SQL bootstrap in `bootstrapSqlite()`.
 *  - In the browser (dev / fallback): the SAME shape is mirrored to
 *    localStorage so the app is fully usable without the Rust shell.
 *
 * Blocks are serialized to Markdown for storage (no proprietary lock-in:
 * every note exports cleanly to .md). This keeps the "Markdown
 * underneath, blocks on top" guarantee.
 */
import { blocksToMarkdown, isEffectivelyEmpty, markdownToBlocks, resolveNewNote } from "./blocks";
import { normalizeStyleSpans } from "./rich";

const LS_KEY = "noto.v1";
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
  return {
    notes: [{ ...rest, body: blocksToMarkdown(w.title, w.blocks, false) }],
    folders: [{ id: "quick", name: "Quick notes" }],
    tags: [],
    openTabs: [w.id],
    activeId: w.id,
    settings: DEFAULT_SETTINGS,
  };
}

function load(): Persisted {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) {
      const s = seed();
      localStorage.setItem(LS_KEY, JSON.stringify(s));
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
    const out = { ...seed(), ...p, settings: { ...DEFAULT_SETTINGS, ...p.settings } };
    const cutoff = Date.now() - TRASH_TTL_MS;
    const beforeLen = out.notes.length;
    out.notes = out.notes.filter((n) => !n.deletedAt || n.deletedAt > cutoff);
    if (out.notes.length !== beforeLen) migrated = true;
    if (!Array.isArray(out.tags)) out.tags = [];
    // Default note icon moved to the first registry entry ("apps");
    // early installs stored the interim "squares" default — carry them over.
    if (out.settings.noteIcon === "squares") out.settings.noteIcon = "apps";
    if (migrated) {
      try { localStorage.setItem(LS_KEY, JSON.stringify(out)); } catch { /* quota */ }
    }
    return out;
  } catch {
    return seed();
  }
}

export function useStore() {
  const [persisted, setPersisted] = useState<Persisted>(() => load());
  const [query, setQuery] = useState("");
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Synchronous mirror for pre-patch validation (updaters must stay pure).
  const tagsRef = useRef<Tag[]>(persisted.tags ?? []);
  tagsRef.current = persisted.tags ?? [];
  // Undo history per note (previous title+body snapshots, capped).
  const historyRef = useRef<Record<string, { title: string; body: string }[]>>({});
  const skipNextWrite = useRef(false);
  const [refreshSeq, setRefreshSeq] = useState(0);

  useEffect(() => {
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
      skipNextWrite.current = true;
      try { localStorage.setItem(LS_KEY, JSON.stringify(fromDb)); } catch { /* quota */ }
      stateRef.current = fromDb;
      setPersisted(fromDb);
    };
    void syncIn(false);
    const onFocus = () => { void syncIn(true); };
    window.addEventListener("focus", onFocus);
    return () => { alive = false; window.removeEventListener("focus", onFocus); };
  }, []);

  const notes: Note[] = useMemo(
    () =>
      persisted.notes
        .filter((n) => !n.deletedAt)
        .map((n) => ({
          id: n.id, title: n.title, tags: n.tags ?? [], favorite: !!n.favorite,
          pinned: !!n.pinned,
          icon: n.icon ?? null,
          fullWidth: n.fullWidth,
          folderId: n.folderId ?? null, createdAt: n.createdAt, updatedAt: n.updatedAt,
          blocks: markdownToBlocks(n.body ?? "", n.title),
        })),
    [persisted.notes],
  );

  const trashedNotes = useMemo(() => {
    const cutoff = Date.now() - TRASH_TTL_MS;
    return persisted.notes
      .filter((n): n is typeof n & { deletedAt: number } => !!n.deletedAt && n.deletedAt > cutoff)
      .sort((a, b) => b.deletedAt - a.deletedAt)
      .map((n) => ({ id: n.id, title: n.title, deletedAt: n.deletedAt }));
  }, [persisted.notes]);

  const patch = useCallback((fn: (p: Persisted) => Persisted) => setPersisted((p) => fn(p)), []);

  const activeNote = notes.find((n) => n.id === persisted.activeId) ?? null;

  // Synchronous mirror for atomic check-and-create across rapid Cmd+N presses.
  const stateRef = useRef<Persisted>(persisted);
  stateRef.current = persisted;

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
    return res.targetId;
  }, []);

  const updateBlocks = useCallback((id: string, title: string, body: string) => {
    patch((p) => {
      const cur = p.notes.find((n) => n.id === id);
      if (cur) {
        const stack = historyRef.current[id] ?? [];
        stack.push({ title: cur.title, body: cur.body });
        if (stack.length > 50) stack.shift();
        historyRef.current[id] = stack;
      }
      return {
        ...p,
        notes: p.notes.map((n) => (n.id === id ? { ...n, title, body, updatedAt: Date.now() } : n)),
      };
    });
  }, [patch]);

  /** Undo the last content change of a note (menu-driven; native ⌘Z still works inline). */
  const undoNote = useCallback((id: string): boolean => {
    const stack = historyRef.current[id];
    const prev = stack?.pop();
    if (!prev) return false;
    patch((p) => ({
      ...p,
      notes: p.notes.map((n) => (n.id === id ? { ...n, title: prev.title, body: prev.body, updatedAt: Date.now() } : n)),
    }));
    return true;
  }, [patch]);

  const duplicateNote = useCallback((id: string): string | null => {
    let newId: string | null = null;
    patch((p) => {
      const src = p.notes.find((n) => n.id === id);
      if (!src || newId) return p;
      newId = uid();
      const now = Date.now();
      const copy = {
        ...src,
        id: newId as string,
        title: src.title ? `${src.title} copy` : "",
        favorite: false,
        pinned: false,
        createdAt: now,
        updatedAt: now,
      };
      return { ...p, notes: [copy, ...p.notes], openTabs: [...p.openTabs, newId as string], activeId: newId };
    });
    return newId;
  }, [patch]);

  const removeNote = useCallback((id: string) => {
    const now = Date.now();
    const cutoff = now - TRASH_TTL_MS;
    patch((p) => {
      const notes = p.notes
        .filter((n) => !n.deletedAt || n.deletedAt > cutoff)
        .map((n) => (n.id === id ? { ...n, deletedAt: now, pinned: false } : n));
      const openTabs = p.openTabs.filter((t) => t !== id);
      const nextActive = openTabs[openTabs.length - 1] ?? notes.find((n) => !n.deletedAt)?.id ?? null;
      return { ...p, notes, openTabs, activeId: p.activeId === id ? nextActive : p.activeId };
    });
  }, [patch]);

  const refreshNotes = useCallback(async () => {
    if (!isTauri()) { setRefreshSeq((s) => s + 1); return; }
    const fromDb = await loadFromSqlite(stateRef.current, true);
    if (fromDb) {
      skipNextWrite.current = true;
      try { localStorage.setItem(LS_KEY, JSON.stringify(fromDb)); } catch { /* quota */ }
      stateRef.current = fromDb;
      setPersisted(fromDb);
    }
    setRefreshSeq((s) => s + 1);
  }, []);

  const restoreNote = useCallback((id: string) => {
    patch((p) => {
      const target = p.notes.find((n) => n.id === id);
      if (!target) return p;
      const notes = p.notes.map((n) => (n.id === id ? { ...n, deletedAt: null } : n));
      const openTabs = p.openTabs.includes(id) ? p.openTabs : [...p.openTabs, id];
      return { ...p, notes, openTabs, activeId: id };
    });
  }, [patch]);

  const purgeNote = useCallback((id: string) => {
    patch((p) => ({
      ...p,
      notes: p.notes.filter((n) => n.id !== id),
      openTabs: p.openTabs.filter((t) => t !== id),
    }));
  }, [patch]);

  const emptyTrash = useCallback(() => {
    patch((p) => ({
      ...p,
      notes: p.notes.filter((n) => !n.deletedAt),
    }));
  }, [patch]);

  const toggleFavorite = useCallback((id: string) => {
    patch((p) => ({ ...p, notes: p.notes.map((n) => (n.id === id ? { ...n, favorite: !n.favorite } : n)) }));
  }, [patch]);

  const togglePin = useCallback((id: string) => {
    patch((p) => ({ ...p, notes: p.notes.map((n) => (n.id === id ? { ...n, pinned: !n.pinned } : n)) }));
  }, [patch]);

  const setNoteIcon = useCallback((id: string, icon: string | null) => {
    // Metadata only: updatedAt is untouched so icon changes never reorder notes.
    patch((p) => ({ ...p, notes: p.notes.map((n) => (n.id === id ? { ...n, icon } : n)) }));
  }, [patch]);

  const setNoteWide = useCallback((id: string, wide: boolean | null) => {
    patch((p) => ({
      ...p,
      notes: p.notes.map((n) => (n.id === id ? { ...n, fullWidth: wide === null ? undefined : wide } : n)),
    }));
  }, [patch]);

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
    return id;
  }, [patch]);

  const renameTag = useCallback((id: string, name: string): boolean => {
    const clean = name.trim().replace(/\s+/g, " ").slice(0, 40);
    if (!clean) return false;
    if (tagsRef.current.some((t) => t.id !== id && t.name.toLowerCase() === clean.toLowerCase())) return false;
    patch((p) => ({ ...p, tags: p.tags.map((t) => (t.id === id ? { ...t, name: clean } : t)) }));
    return true;
  }, [patch]);

  const setTagIcon = useCallback((id: string, icon: string) => {
    patch((p) => ({ ...p, tags: p.tags.map((t) => (t.id === id ? { ...t, icon } : t)) }));
  }, [patch]);

  const moveTag = useCallback((id: string, dir: 1 | -1) => {
    patch((p) => {
      const i = p.tags.findIndex((t) => t.id === id);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= p.tags.length) return p;
      const tags = [...p.tags];
      [tags[i], tags[j]] = [tags[j], tags[i]];
      return { ...p, tags };
    });
  }, [patch]);

  const deleteTag = useCallback((id: string) => {
    // Removes the tag + its relationships; notes themselves are untouched.
    const snapshot = { tags: persisted.tags, notes: persisted.notes.map((n) => ({ id: n.id, tags: n.tags })) };
    patch((p) => ({
      ...p,
      tags: p.tags.filter((t) => t.id !== id),
      notes: p.notes.map((n) => ({ ...n, tags: (n.tags ?? []).filter((t) => t !== id) })),
    }));
    return () => {
      patch((p) => ({
        ...p,
        tags: snapshot.tags,
        notes: p.notes.map((n) => {
          const s = snapshot.notes.find((x) => x.id === n.id);
          return s ? { ...n, tags: s.tags } : n;
        }),
      }));
    };
  }, [patch, persisted.tags, persisted.notes]);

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
  }, [patch]);

  const setSettings = useCallback((s: Partial<Settings>) => {
    patch((p) => ({ ...p, settings: { ...p.settings, ...s } }));
  }, [patch]);

  return {
    notes, trashedNotes, folders: persisted.folders, tags: persisted.tags ?? [], openTabs: persisted.openTabs,
    activeId: persisted.activeId, activeNote, settings: persisted.settings,
    query, setQuery, patch, setPersisted,
    createNote, updateBlocks, undoNote, duplicateNote, removeNote, restoreNote, purgeNote, emptyTrash,
    toggleFavorite, togglePin, setNoteIcon, setNoteWide, setSettings,
    addTag, renameTag, setTagIcon, moveTag, deleteTag, toggleNoteTag,
    refreshNotes, refreshSeq,
  };
}

export type Store = ReturnType<typeof useStore>;

export const BOOTSTRAP_SQL = `
CREATE TABLE IF NOT EXISTS notes(id TEXT PRIMARY KEY, title TEXT, body_md TEXT, tags TEXT, favorite INTEGER, folder_id TEXT, created_at INTEGER, updated_at INTEGER);
CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(title, body_md, tags, content='notes', content_rowid='rowid');
CREATE TABLE IF NOT EXISTS folders(id TEXT PRIMARY KEY, name TEXT);
CREATE TABLE IF NOT EXISTS app_state(key TEXT PRIMARY KEY, value TEXT);
`;

async function ensureExtraCols(db: { execute: (sql: string, bind?: unknown[]) => Promise<unknown> }) {
  for (const sql of [
    "ALTER TABLE notes ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE notes ADD COLUMN deleted_at INTEGER",
    "ALTER TABLE notes ADD COLUMN wide INTEGER",
  ]) {
    try { await db.execute(sql); } catch { /* column already exists */ }
  }
}

async function loadFromSqlite(current: Persisted, preserveSelection = false): Promise<Persisted | null> {
  try {
    const { default: Database } = await import("@tauri-apps/plugin-sql");
    const db = await Database.load("sqlite:noto.db");
    await db.execute(BOOTSTRAP_SQL);
    await ensureExtraCols(db);
    const rows = await db.select<{
      id: string; title: string; body_md: string; tags: string;
      favorite: number; pinned?: number; wide?: number | null; folder_id: string | null;
      created_at: number; updated_at: number; deleted_at?: number | null;
    }[]>("SELECT id, title, body_md, tags, favorite, pinned, wide, folder_id, created_at, updated_at, deleted_at FROM notes");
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
          icon: prev?.icon ?? null,
          fullWidth: r.wide === null || r.wide === undefined ? undefined : !!r.wide,
          folderId: r.folder_id ?? null,
          createdAt: r.created_at,
          updatedAt: r.updated_at,
          deletedAt: r.deleted_at ?? null,
        };
      });
    const stateRows = await db.select<{ key: string; value: string }[]>("SELECT key, value FROM app_state WHERE key IN ('tags','tabs')");
    let tags = current.tags;
    let activeId = current.activeId;
    let openTabs = current.openTabs;
    for (const sr of stateRows) {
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
      }
    }
    const activeSet = new Set(notes.filter((n) => !n.deletedAt).map((n) => n.id));
    if (activeId && !activeSet.has(activeId)) activeId = notes.find((n) => !n.deletedAt)?.id ?? null;
    return { ...current, notes, tags, openTabs: openTabs.filter((id) => activeSet.has(id)), activeId };
  } catch {
    return null;
  }
}

async function mirrorToSqlite(p: Persisted) {
  if (!isTauri()) return;
  try {
    const { default: Database } = await import("@tauri-apps/plugin-sql");
    const db = await Database.load("sqlite:noto.db");
    await db.execute(BOOTSTRAP_SQL);
    await ensureExtraCols(db);
    const keepIds = new Set(p.notes.map((n) => n.id));
    const existing = await db.select<{ id: string }[]>("SELECT id FROM notes");
    for (const row of existing) {
      if (!keepIds.has(row.id)) await db.execute("DELETE FROM notes WHERE id = ?", [row.id]);
    }
    for (const n of p.notes) {
      await db.execute(
        "INSERT INTO notes(id,title,body_md,tags,favorite,pinned,folder_id,created_at,updated_at,deleted_at,wide) VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title, body_md=excluded.body_md, tags=excluded.tags, favorite=excluded.favorite, pinned=excluded.pinned, updated_at=excluded.updated_at, deleted_at=excluded.deleted_at, wide=excluded.wide",
        [n.id, n.title, n.body, JSON.stringify(n.tags), n.favorite ? 1 : 0, n.pinned ? 1 : 0, n.folderId, n.createdAt, n.updatedAt, n.deletedAt ?? null, n.fullWidth === undefined ? null : n.fullWidth ? 1 : 0],
      );
    }
    await db.execute("INSERT INTO app_state(key,value) VALUES('tabs',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", [JSON.stringify({ openTabs: p.openTabs, activeId: p.activeId })]);
    await db.execute("INSERT INTO app_state(key,value) VALUES('settings',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", [JSON.stringify(p.settings)]);
    await db.execute("INSERT INTO app_state(key,value) VALUES('tags',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", [JSON.stringify(p.tags ?? [])]);
  } catch {
    // SQLite unavailable (e.g. plugin not wired yet) — localStorage remains source of truth.
  }
}
