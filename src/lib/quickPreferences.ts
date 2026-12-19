import { DEFAULT_SETTINGS, type Note, type Settings, type Tag } from "./types";

export const QUICK_PREFS_LS_KEY = "noto.quick-prefs.v1";

export type QuickActionNote = {
  id: string;
  title: string;
  icon?: string | null;
};

export type QuickPreferences = Pick<
  Settings,
  | "theme"
  | "appearance"
  | "font"
  | "translucentSearch"
  | "noteIcon"
  | "iconPlacement"
  | "searchPrimaryNoteId"
>;

export type QuickSearchReply<Result> = {
  results: Result;
  tags: Tag[];
  primaryActionNote?: QuickActionNote | null;
  preferences: QuickPreferences;
};

export type QuickPrefsPayload = {
  preferences: QuickPreferences;
  primaryActionNote: QuickActionNote | null;
};

export function pickQuickPreferences(settings: Settings): QuickPreferences {
  return {
    theme: settings.theme,
    appearance: settings.appearance,
    font: settings.font,
    translucentSearch: settings.translucentSearch,
    noteIcon: settings.noteIcon,
    iconPlacement: settings.iconPlacement,
    searchPrimaryNoteId: settings.searchPrimaryNoteId ?? "",
  };
}

export function resolvePrimaryActionNote(
  notes: readonly Pick<Note, "id" | "title" | "icon">[],
  noteId: string | undefined,
): QuickActionNote | null {
  if (!noteId) return null;
  const found = notes.find((n) => n.id === noteId);
  return found ? { id: found.id, title: found.title, icon: found.icon ?? null } : null;
}

export function writeQuickPrefsCache(payload: QuickPrefsPayload, storage: Pick<Storage, "setItem"> | undefined = safeLocalStorage()): void {
  if (!storage) return;
  try {
    storage.setItem(QUICK_PREFS_LS_KEY, JSON.stringify(payload));
  } catch {
    /* quota or disabled storage */
  }
}

export function readQuickPrefsCache(
  fallbackSettings?: Partial<Settings>,
  storage: Pick<Storage, "getItem"> | undefined = safeLocalStorage(),
): { preferences: QuickPreferences; primaryActionNote: QuickActionNote | null } {
  const base = pickQuickPreferences({ ...DEFAULT_SETTINGS, ...(fallbackSettings ?? {}) });
  if (!storage) return { preferences: base, primaryActionNote: null };
  try {
    const raw = storage.getItem(QUICK_PREFS_LS_KEY);
    if (!raw) return { preferences: base, primaryActionNote: null };
    const parsed = JSON.parse(raw) as Partial<QuickPrefsPayload>;
    const prefs = parsed.preferences && typeof parsed.preferences === "object"
      ? pickQuickPreferences({ ...DEFAULT_SETTINGS, ...(fallbackSettings ?? {}), ...parsed.preferences })
      : base;
    const primary = parsed.primaryActionNote && typeof parsed.primaryActionNote.id === "string"
      ? {
          id: parsed.primaryActionNote.id,
          title: typeof parsed.primaryActionNote.title === "string" ? parsed.primaryActionNote.title : "",
          icon: parsed.primaryActionNote.icon ?? null,
        }
      : null;
    return { preferences: prefs, primaryActionNote: primary };
  } catch {
    return { preferences: base, primaryActionNote: null };
  }
}

function safeLocalStorage(): Storage | undefined {
  try {
    return typeof localStorage !== "undefined" ? localStorage : undefined;
  } catch {
    return undefined;
  }
}
