import { useCallback, useEffect, useRef, useState } from "react";
import { THEMES } from "@/lib/themes";
import { DEFAULT_SETTINGS, type Note, type Settings, type Tag } from "@/lib/types";
import { cn } from "@/lib/utils";
import { FONTS, ensureFontLoaded } from "@/lib/fonts";
import { connectQuickSearch, hideQuickSearch, quickAction, requestQuickSearch } from "@/lib/desktopSearch";
import { SearchPanel, searchNotes } from "./SearchPalette";

export type QuickSearchReply = {
  results: ReturnType<typeof searchNotes>;
  tags: Tag[];
  primaryActionNote?: { id: string; title: string; icon?: string | null } | null;
  preferences: Pick<Settings, "theme" | "appearance" | "font" | "translucentSearch" | "noteIcon" | "iconPlacement" | "searchPrimaryNoteId">;
};

function readLocalQuickSnapshot(): {
  notes: Note[];
  tags: Tag[];
  primaryActionNote: { id: string; title: string; icon?: string | null } | null;
  preferences: QuickSearchReply["preferences"];
} {
  try {
    const raw = localStorage.getItem("noto.v1");
    if (!raw) return { notes: [], tags: [], primaryActionNote: null, preferences: DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as {
      notes?: (Partial<Note> & { id: string; body?: string })[];
      tags?: Tag[];
      settings?: Partial<Settings>;
    };
    const notes: Note[] = Array.isArray(parsed.notes)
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
      : [];
    const preferences = { ...DEFAULT_SETTINGS, ...(parsed.settings ?? {}) };
    const configured = preferences.searchPrimaryNoteId
      ? notes.find((n) => n.id === preferences.searchPrimaryNoteId) ?? null
      : null;
    return {
      notes,
      tags: Array.isArray(parsed.tags) ? parsed.tags : [],
      primaryActionNote: configured ? { id: configured.id, title: configured.title, icon: configured.icon } : null,
      preferences,
    };
  } catch {
    return { notes: [], tags: [], primaryActionNote: null, preferences: DEFAULT_SETTINGS };
  }
}

export function QuickSearch() {
  const initial = useRef(readLocalQuickSnapshot());
  const [results, setResults] = useState<QuickSearchReply["results"] | null>(() =>
    searchNotes(initial.current.notes, initial.current.tags, ""),
  );
  const [tags, setTags] = useState<Tag[]>(() => initial.current.tags);
  const [primaryActionNote, setPrimaryActionNote] = useState<QuickSearchReply["primaryActionNote"]>(() => initial.current.primaryActionNote);
  const [preferences, setPreferences] = useState<QuickSearchReply["preferences"]>(() => initial.current.preferences);
  const [fresh, setFresh] = useState(0);
  const pending = useRef(0);

  const query = useCallback((value: string) => {
    const snap = readLocalQuickSnapshot();
    if (snap.notes.length > 0) {
      setResults(searchNotes(snap.notes, snap.tags, value));
      setTags(snap.tags);
      setPrimaryActionNote(snap.primaryActionNote);
      setPreferences(snap.preferences);
    } else {
      setResults(null);
    }
    pending.current = requestQuickSearch(value);
  }, []);

  useEffect(() => connectQuickSearch<QuickSearchReply>(() => {
    setFresh((c) => c + 1);
    query("");
  }, ({ sequence, result }) => {
    if (sequence !== pending.current) return;
    setResults(result.results);
    setTags(result.tags);
    setPrimaryActionNote(result.primaryActionNote ?? null);
    setPreferences(result.preferences);
  }), [query]);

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
    setResults(searchNotes(readLocalQuickSnapshot().notes, readLocalQuickSnapshot().tags, ""));
    hideQuickSearch();
  }, []);

  useEffect(() => {
    const onFocus = () => {
      setFresh((c) => c + 1);
      query("");
    };
    const onShortcut = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey) return;
      const key = event.key.toLowerCase();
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
    <div className="flex h-screen w-screen items-start justify-center bg-transparent p-4 pt-[10vh]"
      onMouseDown={(event) => { if (event.target === event.currentTarget) dismiss(); }}>
      <div
        className={cn(
          "noto-search-surface w-full max-w-[600px] overflow-hidden rounded-2xl border border-dashed border-[var(--noto-border-strong)] shadow-2xl",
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
