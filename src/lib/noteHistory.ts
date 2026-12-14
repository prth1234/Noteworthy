const MAX_NOTE_VISITS = 20;

export interface NoteHistory {
  account: string | null;
  visits: string[];
  index: number;
}

export const EMPTY_NOTE_HISTORY: NoteHistory = { account: null, visits: [], index: -1 };

export function recordNoteVisit(history: NoteHistory, account: string | null, noteId: string | null): NoteHistory {
  if (account !== history.account) {
    const visits = account !== null && noteId ? [noteId] : [];
    return { account, visits, index: visits.length - 1 };
  }
  if (account === null) return history;
  if (noteId === null) return history.index === -1 ? history : { ...history, index: -1 };
  if (history.visits[history.index] === noteId) return history;

  const visits = [...history.visits.slice(0, history.index + 1), noteId].slice(-MAX_NOTE_VISITS);
  return { account, visits, index: visits.length - 1 };
}

export interface NoteVisit {
  index: number;
  noteId: string | null;
}

export function adjacentNoteVisit(
  history: NoteHistory,
  direction: -1 | 1,
  notes: readonly { id: string }[],
): NoteVisit | null {
  for (let index = history.index + direction; index >= -1 && index < history.visits.length; index += direction) {
    // The empty view is the start of the trail and takes no slot.
    if (index === -1) return { index, noteId: null };
    const noteId = history.visits[index];
    if (notes.some((note) => note.id === noteId)) return { index, noteId };
  }
  return null;
}

export function activeNoteAfterRefresh(
  current: { activeId: string | null; notes: readonly unknown[] },
  refreshedNotes: readonly { id: string; deletedAt?: number | null }[],
): string | null {
  if (current.activeId === null && current.notes.length > 0) return null;
  if (refreshedNotes.some((note) => note.id === current.activeId && !note.deletedAt)) return current.activeId;
  return refreshedNotes.find((note) => !note.deletedAt)?.id ?? null;
}
