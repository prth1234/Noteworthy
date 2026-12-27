import { useCallback, useEffect, useRef, useState } from "react";
import { THEMES } from "@/lib/themes";
import { DEFAULT_SETTINGS, type Note, type Settings, type Tag } from "@/lib/types";
import { cn } from "@/lib/utils";
import { FONTS, ensureFontLoaded } from "@/lib/fonts";
import {
  QUICK_PREFS_LS_KEY,
  readQuickPrefsCache,
  resolvePrimaryActionNote,
  type QuickActionNote,
  type QuickPreferences,
  type QuickPrefsPayload,
  type QuickSearchReply as BaseQuickSearchReply,
} from "@/lib/quickPreferences";
import {
  connectQuickSearch,
  hideQuickSearch,
  listenQuickPrefs,
  quickAction,
  requestQuickSearch,
} from "@/lib/desktopSearch";
import { SearchPanel, searchNotes } from "./SearchPalette";
import { readQuickIndex } from "@/lib/quickIndex";

export type QuickSearchReply = BaseQuickSearchReply<ReturnType<typeof searchNotes>>;

function readLocalQuickSnapshot(): {
  notes: Note[];
  tags: Tag[];
  fromIndex: boolean;
  primaryActionNote: QuickActionNote | null;
  preferences: QuickPreferences;
} {
  try {
    const raw = localStorage.getItem("noto.v1");
    const parsed = raw
      ? (JSON.parse(raw) as {
          notes?: (Partial<Note> & { id: string; body?: string })[];
          tags?: Tag[];
          settings?: Partial<Settings>;
        })
      : {};
    const index = readQuickIndex();
    const notes: Note[] = index ? index.notes : (Array.isArray(parsed.notes)
      ? parsed.notes
          .filter((n) => !n.deletedAt)
          .map((n) => ({
            id: n.id,
            title: n.title ?? "",
            blocks: Array.isArray(n.blocks)
              ? n.blocks
              : [{ id: n.id, type: "paragraph", text: n.body ?? "" }],
            tags: Array.isArray(n.tags) ? n.tags : [],
            favorite: !!n.favorite,
            pinned: !!n.pinned,
            icon: n.icon ?? null,
            parentId: n.parentId ?? null,
            fullWidth: n.fullWidth,
            locked: !!n.locked,
            folderId: n.folderId ?? "quick",
            createdAt: n.createdAt ?? 0,
            updatedAt: n.updatedAt ?? 0,
          }))
      : []);
    const cached = readQuickPrefsCache(parsed.settings);
    const primaryActionNote =
      cached.primaryActionNote ?? resolvePrimaryActionNote(notes, cached.preferences.searchPrimaryNoteId);
    return {
      notes,
      tags: index ? index.tags : Array.isArray(parsed.tags) ? parsed.tags : [],
      fromIndex: !!index,
      primaryActionNote,
      preferences: cached.preferences,
    };
  } catch {
    const cached = readQuickPrefsCache(DEFAULT_SETTINGS);
    return {
      notes: [],
      tags: [],
      fromIndex: false,
      primaryActionNote: cached.primaryActionNote,
      preferences: cached.preferences,
    };
  }
}

export function QuickSearch() {
  const initial = useRef(readLocalQuickSnapshot());
  const [results, setResults] = useState<QuickSearchReply["results"] | null>(() =>
    searchNotes(initial.current.notes, initial.current.tags, ""),
  );
  const [tags, setTags] = useState<Tag[]>(() => initial.current.tags);
  const [primaryActionNote, setPrimaryActionNote] = useState<QuickActionNote | null>(() => initial.current.primaryActionNote);
  const [preferences, setPreferences] = useState<QuickPreferences>(() => initial.current.preferences);
  const [fresh, setFresh] = useState(0);
  const pending = useRef(0);
  const hasLivePrefsRef = useRef(false);
  const hasLiveResultsRef = useRef(false);
  // The main-window-maintained index is authoritative for note results: it is
  // always current and doesn't depend on a hidden main window answering.
  const hasIndexRef = useRef(initial.current.fromIndex);

  const applyLivePrefs = useCallback((payload: QuickPrefsPayload) => {
    hasLivePrefsRef.current = true;
    setPreferences(payload.preferences);
    setPrimaryActionNote(payload.primaryActionNote);
  }, []);

  const query = useCallback((value: string) => {
    const snap = readLocalQuickSnapshot();
    hasIndexRef.current = snap.fromIndex;
    if (snap.fromIndex || !hasLiveResultsRef.current) {
      if (snap.notes.length > 0 || snap.fromIndex) {
        setResults(searchNotes(snap.notes, snap.tags, value));
        setTags(snap.tags);
      } else {
        setResults(null);
      }
    }
    if (!hasLivePrefsRef.current) {
      setPrimaryActionNote(snap.primaryActionNote);
      setPreferences(snap.preferences);
    }
    pending.current = requestQuickSearch(value);
  }, []);

  useEffect(() => {
    const stopSearch = connectQuickSearch<QuickSearchReply>(() => {
      setFresh((c) => c + 1);
      query("");
    }, ({ sequence, result }) => {
      if (sequence !== pending.current) return;
      hasLiveResultsRef.current = true;
      hasLivePrefsRef.current = true;
      if (!hasIndexRef.current) {
        setResults(result.results);
        setTags(result.tags);
      }
      setPrimaryActionNote(result.primaryActionNote ?? null);
      setPreferences(result.preferences);
    });
    const stopPrefs = listenQuickPrefs<QuickPrefsPayload>(applyLivePrefs);
    const onStorage = (event: StorageEvent) => {
      if (event.key !== QUICK_PREFS_LS_KEY) return;
      if (!hasLivePrefsRef.current) {
        const cached = readQuickPrefsCache();
        setPreferences(cached.preferences);
        setPrimaryActionNote(cached.primaryActionNote);
      }
    };
    window.addEventListener("storage", onStorage);
    return () => {
      stopSearch?.();
      stopPrefs?.();
      window.removeEventListener("storage", onStorage);
    };
  }, [applyLivePrefs, query]);

  useEffect(() => {
    const theme = THEMES.find((t) => t.id === preferences.theme);
    const isDark = theme
      ? theme.kind === "Dark"
      : preferences.appearance === "dark" ||
        (preferences.appearance === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
    document.documentElement.dataset.theme = isDark ? "dark" : "light";
    document.documentElement.dataset.notoTheme = preferences.theme;
    ensureFontLoaded(preferences.font);
    const font = FONTS.find((item) => item.name === preferences.font);
    if (font) document.body.style.fontFamily = font.stack;
  }, [preferences]);

  const dismiss = useCallback(() => {
    pending.current = 0;
    setFresh((c) => c + 1);
    if (!hasLiveResultsRef.current || hasIndexRef.current) {
      const snap = readLocalQuickSnapshot();
      setResults(searchNotes(snap.notes, snap.tags, ""));
    }
    hideQuickSearch();
  }, []);

  useEffect(() => {
    const onFocus = () => {
      setFresh((c) => c + 1);
      query("");
    };
    const onShortcut = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      if (event.shiftKey) {
        if (key === "t") {
          event.preventDefault();
          quickAction({ action: "new-tag" });
        }
        return;
      }
      if (key === "w") {
        event.preventDefault();
        dismiss();
      } else if (key === "," || key === "/") {
        event.preventDefault();
        quickAction({ action: "settings" });
      } else if (key === "e") {
        event.preventDefault();
        quickAction({ action: "open-empty" });
      }
    };
    document.documentElement.classList.add("quick");
    window.addEventListener("focus", onFocus);
    window.addEventListener("keydown", onShortcut);
    window.addEventListener("blur", dismiss);
    return () => {
      document.documentElement.classList.remove("quick");
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("keydown", onShortcut);
      window.removeEventListener("blur", dismiss);
    };
  }, [dismiss, query]);

  return (
    <div className="flex h-screen w-screen items-center justify-center bg-transparent p-4"
      onMouseDown={(event) => { if (event.target === event.currentTarget) dismiss(); }}>
      <div
        className={cn(
          "noto-search-surface w-full max-w-[600px] overflow-hidden rounded-2xl border border-dashed border-[var(--noto-border-strong)]",
          preferences.translucentSearch && "noto-search-translucent",
        )}
      >
        <SearchPanel
          key={fresh}
          remote={{ results, onQuery: query }}
          noteIconDefault={preferences.noteIcon}
          iconPlacement={preferences.iconPlacement}
          tags={tags}
          primaryActionNote={primaryActionNote}
          quickMode
          onOpen={(id) => quickAction({ action: "open", id })}
          onNew={(title) => quickAction({ action: "create", title })}
          onDismiss={dismiss}
        />
      </div>
    </div>
  );
}
