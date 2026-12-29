import { shortcutKeys } from "@/lib/shortcuts";
import { isTauri } from "@/lib/utils";
import { useEffect, useMemo, useRef, useState } from "react";
import { ComposeEditSquare, Plus, Search, StarFilled } from "@openai/apps-sdk-ui/components/Icon";
import { NoteIcon, tabIconId, type IconPlacement } from "@/lib/noteIcons";
import { tagDisplayName } from "@/lib/tags";
import { scoreNoteSearch } from "@/lib/search";
import type { Block, Note, Tag } from "@/lib/types";
import { cn } from "@/lib/utils";

type ResultNote = Pick<Note, "id" | "title" | "icon" | "favorite" | "tags" | "updatedAt">;
type NoteSearchResult = { note: ResultNote; score: number; snippet: string };

const searchResultNote = ({ id, title, icon, favorite, tags, updatedAt }: Note): ResultNote =>
  ({ id, title, icon, favorite, tags, updatedAt });

function blockSearchText(b: Block): string {
  const raw = b.table
    ? [b.text, ...b.table.headers, ...b.table.rows.flat()].filter(Boolean).join(" ")
    : b.url && !b.text
      ? b.url
      : b.text;
  return raw.replace(/<\/?copy>/g, "");
}

export function searchNotes(notes: Note[], tags: Tag[], value: string): NoteSearchResult[] {
  const query = value.trim();
  if (!query) {
    return [...notes]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 8)
      .map((n) => ({ note: searchResultNote(n), score: 0, snippet: "" }));
  }
  const out: NoteSearchResult[] = [];
  for (const n of notes) {
    const tagNames = (n.tags ?? []).map((t) => tagDisplayName(t, tags));
    const hit = scoreNoteSearch(
      {
        id: n.id,
        title: n.title,
        bodyText: n.blocks.map(blockSearchText).join(" "),
        tagNames,
        updatedAt: n.updatedAt,
        pinned: n.pinned,
        favorite: n.favorite,
      },
      query,
    );
    if (hit) {
      out.push({ note: searchResultNote(n), score: hit.score, snippet: hit.snippet });
    }
  }
  return out
    .sort((a, b) => a.score - b.score || b.note.updatedAt - a.note.updatedAt)
    .slice(0, 25);
}

interface PanelProps {
  notes?: Note[];
  remote?: { results: NoteSearchResult[] | null; onQuery: (query: string) => void };
  noteIconDefault: string;
  iconPlacement: IconPlacement;
  tags: Tag[];
  primaryActionNote?: { id: string; title: string; icon?: string | null } | null;
  onOpen: (id: string) => void;
  onNew: (title: string) => void;
  onDismiss: () => void;
  quickMode?: boolean;
}

export function SearchPanel({ notes, remote, noteIconDefault, iconPlacement, tags, primaryActionNote, onOpen, onNew, onDismiss, quickMode }: PanelProps) {
  const [q, setQ] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const trimmed = q.trim();

  const localResults = useMemo(() => notes ? searchNotes(notes, tags, q) : [], [notes, q, tags]);
  const results = remote ? remote.results ?? [] : localResults;
  const searching = !!remote && remote.results === null;
  const updateQuery = (value: string) => {
    setQ(value);
    setSelectedId(null);
    remote?.onQuery(value);
  };

  const offset = trimmed ? 0 : 1;
  const totalItems = offset + results.length;
  const selectedIndex = results.findIndex(({ note }) => note.id === selectedId);
  const idx = selectedIndex < 0 ? 0 : selectedIndex + offset;

  useEffect(() => {
    const moveSelection = (delta: number) => {
      if (!totalItems) return;
      const next = Math.max(0, Math.min(totalItems - 1, idx + delta));
      setSelectedId(results[next - offset]?.note.id ?? null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (e.key === "Escape") { e.preventDefault(); onDismiss(); return; }
      if ((e.metaKey || e.ctrlKey) && (isTauri() ? !e.altKey && e.key.toLowerCase() === "n" : e.altKey && e.code === "KeyN")) {
        e.preventDefault();
        e.stopPropagation();
        onNew(e.shiftKey ? q : "");
        onDismiss();
        return;
      }
      if (e.key === "ArrowDown") {
        e.preventDefault();
        moveSelection(1);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        moveSelection(-1);
      } else if (e.key === "Enter" && !(e.target instanceof HTMLButtonElement)) {
        e.preventDefault();
        if (searching) return;
        if (!trimmed && idx === 0) {
          if (primaryActionNote) onOpen(primaryActionNote.id);
          else onNew("");
          onDismiss();
        } else {
          const item = results[trimmed ? idx : idx - 1];
          if (item) {
            onOpen(item.note.id);
            onDismiss();
          } else if (trimmed) {
            onNew(trimmed);
            onDismiss();
          }
        }
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [idx, onDismiss, onNew, onOpen, primaryActionNote, q, results, offset, totalItems, trimmed, searching]);

  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>("[data-search-active='true']")
      ?.scrollIntoView({ block: "nearest" });
  }, [idx, results.length, trimmed]);

  return (
    <div className="flex flex-col">
      <div className="flex items-center gap-2.5 border-b noto-border px-4 py-3">
        <Search className="h-4 w-4 shrink-0 text-[var(--noto-text-secondary)]" />
        <input
          value={q}
          onChange={(e) => updateQuery(e.target.value)}
          placeholder="Search notes…"
          autoFocus
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          className="min-w-0 flex-1 bg-transparent text-[14px] text-[var(--noto-text)] outline-none placeholder:text-[var(--noto-text-tertiary)]"
        />
      </div>

      <div ref={listRef} className="h-[340px] max-h-[calc(100vh-120px)] overflow-y-auto p-2">
        {trimmed ? (
          <div className="mb-2 flex flex-wrap gap-1.5 px-1">
            <button
              type="button"
              onClick={() => { onNew(""); onDismiss(); }}
              className="flex cursor-pointer items-center gap-1.5 rounded-lg border noto-border px-2.5 py-1 text-xs text-[var(--noto-text)] hover:bg-[var(--noto-hover)]"
            >
              <Plus className="h-3.5 w-3.5 text-[var(--noto-text-secondary)]" />
              New note
              <kbd className="font-mono text-[10px] text-[var(--noto-text-tertiary)]">{shortcutKeys("new-note")}</kbd>
            </button>
            <button
              type="button"
              onClick={() => { onNew(trimmed); onDismiss(); }}
              className="flex min-w-0 cursor-pointer items-center gap-1.5 rounded-lg border noto-border px-2.5 py-1 text-xs text-[var(--noto-text)] hover:bg-[var(--noto-hover)]"
            >
              <ComposeEditSquare className="h-3.5 w-3.5 shrink-0 text-[var(--noto-text-secondary)]" />
              <span className="max-w-[220px] truncate">New “{trimmed}”</span>
              <kbd className="font-mono text-[10px] text-[var(--noto-text-tertiary)]">{shortcutKeys("new-titled")}</kbd>
            </button>
          </div>
        ) : (
          <button
            type="button"
            data-search-active={idx === 0 ? "true" : undefined}
            onClick={() => {
              if (primaryActionNote) onOpen(primaryActionNote.id);
              else onNew("");
              onDismiss();
            }}
            className={cn(
              "mb-1 flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[13.5px] transition-colors",
              idx === 0 ? "bg-[var(--noto-active)] text-[var(--noto-text)]" : "text-[var(--noto-text)]",
            )}
          >
            {primaryActionNote ? (
              <>
                <NoteIcon id={tabIconId(primaryActionNote.icon ?? null, noteIconDefault, iconPlacement)} className="h-4 w-4 shrink-0 text-[var(--noto-text-secondary)]" />
                <span className="min-w-0 flex-1 truncate font-medium">{primaryActionNote.title.trim() || "Untitled"}</span>
              </>
            ) : (
              <>
                <ComposeEditSquare className="h-4 w-4 shrink-0 text-[var(--noto-text-secondary)]" />
                <span className="flex-1 font-medium">New note</span>
              </>
            )}
            <kbd className="font-mono text-[11px] text-[var(--noto-text-tertiary)]">↵</kbd>
          </button>
        )}

        <div className="px-3 pb-1 pt-2 text-[11px] font-medium text-[var(--noto-text-tertiary)]">
          {trimmed ? `Results (${results.length})` : "Recents"}
        </div>

        {results.map(({ note, snippet }, i) => {
          const flat = trimmed ? i : i + 1;
          const active = flat === idx;
          return (
            <button
              key={note.id}
              type="button"
              data-search-active={active ? "true" : undefined}
              onClick={() => { onOpen(note.id); onDismiss(); }}
              className={cn(
                "flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2 text-left transition-colors",
                active ? "bg-[var(--noto-active)] text-[var(--noto-text)]" : "text-[var(--noto-text)]",
              )}
            >
              <NoteIcon id={tabIconId(note.icon, noteIconDefault, iconPlacement)} className="h-4 w-4 shrink-0 text-[var(--noto-text-secondary)]" />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5">
                  <span className="truncate text-[13.5px]">{note.title.trim() || "Untitled"}</span>
                  {note.favorite && <StarFilled className="h-3 w-3 shrink-0 text-amber-400" />}
                </span>
                {snippet && <span className="block truncate text-xs text-[var(--noto-text-secondary)]">{snippet}</span>}
              </span>
              {(note.tags ?? []).slice(0, 2).map((t) => (
                <span key={t} className="shrink-0 rounded-md bg-[var(--noto-hover)] px-1.5 py-0.5 text-[10.5px] text-[var(--noto-text-secondary)]">
                  {tagDisplayName(t, tags)}
                </span>
              ))}
            </button>
          );
        })}

        {(searching || (trimmed && results.length === 0)) && (
          <div className="py-8 text-center text-xs text-[var(--noto-text-tertiary)]">
            {searching ? "Searching…" : `No notes match “${trimmed}”`}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 border-t noto-border px-4 py-2 text-[11px] text-[var(--noto-text-tertiary)]">
        <span>↑↓ navigate</span>
        <span>↵ open</span>
        <span>{shortcutKeys("new-note").replace(/([⌘⌥⇧⌃])\s+/g, "$1")} new</span>
        <span>{shortcutKeys("new-tag").replace(/([⌘⌥⇧⌃])\s+/g, "$1")} tag</span>
        {quickMode && (
          <>
            <span>⌘E open app</span>
            <span>⌘, settings</span>
          </>
        )}
        <span className="ml-auto">esc close</span>
      </div>
    </div>
  );
}

interface Props extends Omit<PanelProps, "onDismiss"> {
  open: boolean;
  onClose: () => void;
  translucent: boolean;
}

export function SearchPalette({ open, onClose, translucent, ...panel }: Props) {
  if (!open) return null;
  return (
    <div
      className={cn(
        "fixed inset-0 z-50 flex items-center justify-center p-4 fade-enter",
        translucent ? "bg-black/25" : "bg-black/50",
      )}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        className={cn(
          "noto-search-surface w-full max-w-[540px] overflow-hidden rounded-2xl border border-dashed border-[var(--noto-border-strong)] shadow-2xl",
          translucent && "noto-search-translucent",
        )}
        role="dialog"
        aria-modal="true"
        aria-label="Search notes"
      >
        <SearchPanel {...panel} onDismiss={onClose} />
      </div>
    </div>
  );
}
