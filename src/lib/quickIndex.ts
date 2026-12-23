import type { Note, Tag } from "./types";

/**
 * Compact, search-only mirror of the library for the global quick-search window.
 *
 * The full library (`noto.v1`) can exceed the ~5 MB localStorage quota once notes
 * contain pasted images, at which point writes silently fail and the quick window
 * would read an increasingly stale copy. This index keeps only plain searchable
 * text, so it stays small, is written immediately, and never depends on the main
 * window being awake to answer queries.
 */
export const QUICK_INDEX_LS_KEY = "noto.quickIndex.v1";

const MAX_BODY_CHARS = 8000;
const DATA_URI_RE = /data:[a-z]+\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+/gi;

interface IndexedNote {
  id: string;
  title: string;
  body: string;
  tags: string[];
  favorite: boolean;
  pinned: boolean;
  icon: string | null;
  parentId: string | null;
  folderId: string | null;
  locked: boolean;
  createdAt: number;
  updatedAt: number;
}

interface QuickIndex {
  v: 1;
  notes: IndexedNote[];
  tags: Tag[];
}

function plainBody(note: Note): string {
  const parts: string[] = [];
  let size = 0;
  for (const b of note.blocks) {
    if (b.type === "image" || b.type === "divider") continue;
    const raw = b.table
      ? [b.text, ...b.table.headers, ...b.table.rows.flat()].filter(Boolean).join(" ")
      : b.url && !b.text
        ? b.url
        : b.text;
    const text = (raw ?? "").replace(/<\/?copy>/g, "").replace(DATA_URI_RE, "");
    if (!text) continue;
    parts.push(text);
    size += text.length + 1;
    if (size >= MAX_BODY_CHARS) break;
  }
  return parts.join("\n").slice(0, MAX_BODY_CHARS);
}

export function writeQuickIndex(notes: Note[], tags: Tag[]): void {
  const index: QuickIndex = {
    v: 1,
    tags,
    notes: notes.map((n) => ({
      id: n.id,
      title: n.title,
      body: plainBody(n),
      tags: n.tags ?? [],
      favorite: !!n.favorite,
      pinned: !!n.pinned,
      icon: n.icon ?? null,
      parentId: n.parentId ?? null,
      folderId: n.folderId ?? null,
      locked: !!n.locked,
      createdAt: n.createdAt,
      updatedAt: n.updatedAt,
    })),
  };
  try {
    localStorage.setItem(QUICK_INDEX_LS_KEY, JSON.stringify(index));
  } catch {
    // Quota: drop the stale copy rather than serve outdated results.
    try { localStorage.removeItem(QUICK_INDEX_LS_KEY); } catch { /* unavailable */ }
  }
}

export function readQuickIndex(): { notes: Note[]; tags: Tag[] } | null {
  try {
    const raw = localStorage.getItem(QUICK_INDEX_LS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<QuickIndex>;
    if (parsed.v !== 1 || !Array.isArray(parsed.notes)) return null;
    return {
      tags: Array.isArray(parsed.tags) ? parsed.tags : [],
      notes: parsed.notes.map((n) => ({
        id: n.id,
        title: n.title ?? "",
        blocks: [{ id: n.id, type: "paragraph", text: n.body ?? "" }],
        tags: Array.isArray(n.tags) ? n.tags : [],
        favorite: !!n.favorite,
        pinned: !!n.pinned,
        icon: n.icon ?? null,
        parentId: n.parentId ?? null,
        folderId: n.folderId ?? null,
        locked: !!n.locked,
        createdAt: n.createdAt ?? 0,
        updatedAt: n.updatedAt ?? 0,
      })) as Note[],
    };
  } catch {
    return null;
  }
}
