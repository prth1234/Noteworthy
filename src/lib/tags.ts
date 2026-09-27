import type { Tag } from "./types";
import { uid } from "./utils";

/** Pure tag helpers — UI-agnostic, fully unit-tested. */

export function normalizeTagName(name: string): string {
  return name.trim().replace(/\s+/g, " ").slice(0, 40);
}

export function makeTag(name: string, icon = "dot"): Tag | null {
  const clean = normalizeTagName(name);
  if (!clean) return null;
  return { id: uid(), name: clean, icon };
}

/** Toggle a tag id in a note's tag list (multi-tag safe, idempotent). */
export function toggleMembership(ids: string[], id: string): string[] {
  return ids.includes(id) ? ids.filter((t) => t !== id) : [...ids, id];
}

/** Move a tag within the ordered registry. */
export function moveTag(tags: Tag[], id: string, dir: 1 | -1): Tag[] {
  const i = tags.findIndex((t) => t.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= tags.length) return tags;
  const next = [...tags];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

/** Stable fav clustering for sidebar presentation (data untouched). */
export function partitionFavs<T extends { favorite: boolean }>(
  list: T[],
  pos: "top" | "bottom" | "keep",
): T[] {
  if (pos === "keep") return list;
  const favs = list.filter((n) => n.favorite);
  const rest = list.filter((n) => !n.favorite);
  return pos === "top" ? [...favs, ...rest] : [...rest, ...favs];
}

/**
 * Full sidebar ordering: pinned cluster (top/bottom per setting) outside,
 * favorite clustering applied to the middle. All stable, data untouched.
 */
export function applyClusters<T extends { favorite: boolean; pinned: boolean }>(
  list: T[],
  pinPos: "top" | "bottom",
  favPos: "top" | "bottom" | "keep",
): T[] {
  const pinned = list.filter((n) => n.pinned);
  const rest = partitionFavs(
    list.filter((n) => !n.pinned),
    favPos,
  );
  return pinPos === "top" ? [...pinned, ...rest] : [...rest, ...pinned];
}

/** Display name for a note.tags entry: registry name if it's a tag id, else raw text. */
export function tagDisplayName(entry: string, tags: Tag[]): string {
  return tags.find((t) => t.id === entry)?.name ?? entry;
}
