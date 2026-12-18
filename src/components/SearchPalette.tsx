import { shortcutKeys } from "@/lib/shortcuts";
import { isTauri } from "@/lib/utils";
import { useEffect, useMemo, useState } from "react";
import { ComposeEditSquare, Search, StarFilled } from "@openai/apps-sdk-ui/components/Icon";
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
  if (!query) return notes.slice(0, 8).map((n) => ({ note: searchResultNote(n), score: 0, snippet: "" }));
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

type SearchPanelItem =
  | { kind: "note"; note: ResultNote; score: number; snippet: string }
  | { kind: "home"; id: "__startup__"; title: string };

interface PanelProps {
  notes?: Note[];
  remote?: { results: NoteSearchResult[] | null; onQuery: (query: string) => void };
  noteIconDefault: string;
  iconPlacement: IconPlacement;
  tags: Tag[];
  onOpen: (id: string) => void;
  onOpenHome?: () => void;
  homeTitle?: string;
  homeFirst?: boolean;
  onNew: (title: string) => void;
  onDismiss: () => void;
  quickMode?: boolean;
}

export function SearchPanel({ notes, remote, noteIconDefault, iconPlacement, tags, onOpen, onOpenHome, homeTitle, homeFirst, onNew, onDismiss, quickMode }: PanelProps) {
  const [q, setQ] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const trimmed = q.trim();
  const workspaceTitle = homeTitle?.trim() || "Workspace";

  const localResults = useMemo(() => notes ? searchNotes(notes, tags, q) : [], [notes, q, tags]);
  const noteResults = remote ? remote.results ?? [] : localResults;
  const searching = !!remote && remote.results === null;
  const needle = trimmed.toLowerCase();
  const matchesHome = !!onOpenHome && !!needle && (
    workspaceTitle.toLowerCase().includes(needle)
    || "workspace".includes(needle)
    || "startup page".includes(needle)
    || "home".includes(needle)
  );
  const items: SearchPanelItem[] = useMemo(() => {
    const homeItem: SearchPanelItem = { kind: "home", id: "__startup__", title: workspaceTitle };
    const list: SearchPanelItem[] = noteResults.map((r) => ({ kind: "note", ...r }));
    if (onOpenHome && !trimmed && homeFirst) return [homeItem, ...list];
    if (matchesHome) list.push(homeItem);
    return list;
  }, [noteResults, matchesHome, onOpenHome, trimmed, homeFirst, workspaceTitle]);
  const updateQuery = (value: string) => {
    setQ(value);
    setSelectedId(null);
    remote?.onQuery(value);
  };

  const totalItems = items.length;
  const selectedIndex = items.findIndex((item) => (item.kind === "home" ? item.id : item.note.id) === selectedId);
  const idx = selectedIndex < 0 ? 0 : selectedIndex;

  useEffect(() => {
    const moveSelection = (delta: number) => {
      if (!totalItems) return;
      const next = Math.max(0, Math.min(totalItems - 1, idx + delta));
      const nextItem = items[next];
      setSelectedId(nextItem ? (nextItem.kind === "home" ? nextItem.id : nextItem.note.id) : null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (e.key === "Escape") { e.preventDefault(); onDismiss(); return; }
      const mod = e.metaKey || e.ctrlKey;
      const isCmdN = mod && (isTauri() ? !e.altKey && !e.shiftKey && e.key.toLowerCase() === "n" : e.altKey && !e.shiftKey && e.code === "KeyN");
      const isCmdEnter = mod && !e.altKey && !e.shiftKey && e.key === "Enter";
      if (isCmdN || isCmdEnter) {
        e.preventDefault();
        e.stopPropagation();
        if (e.repeat) return;
        onNew(trimmed);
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
        const item = items[idx];
        if (item) {
          if (item.kind === "home") onOpenHome?.();
          else onOpen(item.note.id);
          onDismiss();
        }
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [idx, items, onDismiss, onNew, onOpen, onOpenHome, totalItems, trimmed, searching]);

  return (
    <div className="flex flex-col">
      <div className="flex items-center gap-2.5 border-b noto-border px-4 py-3">
        <Search className="h-4 w-4 shrink-0 text-[var(--noto-text-secondary)]" />
        <input
          value={q}
          onChange={(e) => updateQuery(e.target.value)}
          placeholder="Search notes…"
          autoFocus
          className="min-w-0 flex-1 bg-transparent text-[14px] text-[var(--noto-text)] outline-none placeholder:text-[var(--noto-text-tertiary)]"
        />
        {onOpenHome && (
          <button
            type="button"
            onClick={() => { onOpenHome(); onDismiss(); }}
            className="shrink-0 rounded-md border noto-border px-2 py-0.5 text-[11px] font-medium text-[var(--noto-text-secondary)] transition-colors hover:bg-[var(--noto-hover)] hover:text-[var(--noto-text)]"
          >
            Startup
          </button>
        )}
      </div>

      <div className="h-[340px] max-h-[calc(100vh-120px)] overflow-y-auto p-2">
        <div className="px-3 pb-1 pt-2 text-[11px] font-medium text-[var(--noto-text-tertiary)]">
          {trimmed ? `Results (${items.length})` : "Recents"}
        </div>

        {items.map((item, i) => {
          const active = i === idx;
          if (item.kind === "home") {
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => { onOpenHome?.(); onDismiss(); }}
                className={cn(
                  "flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left transition-colors",
                  active ? "bg-[var(--noto-active)] text-[var(--noto-text)]" : "text-[var(--noto-text)] hover:bg-[var(--noto-hover)]",
                )}
              >
                <NoteIcon id={noteIconDefault} className="h-4 w-4 shrink-0 text-[var(--noto-text-secondary)]" />
                <span className="min-w-0 flex-1 truncate text-[13.5px]">{item.title}</span>
                <span className="shrink-0 rounded-md bg-[var(--noto-hover)] px-1.5 py-0.5 text-[10.5px] text-[var(--noto-text-secondary)]">
                  Home
                </span>
              </button>
            );
          }
          const { note, snippet } = item;
          return (
            <button
              key={note.id}
              type="button"
              onClick={() => { onOpen(note.id); onDismiss(); }}
              className={cn(
                "flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left transition-colors",
                active ? "bg-[var(--noto-active)] text-[var(--noto-text)]" : "text-[var(--noto-text)] hover:bg-[var(--noto-hover)]",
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

        {(searching || (trimmed && items.length === 0)) && (
          <div className="flex flex-col items-center gap-3 py-8 text-center text-xs text-[var(--noto-text-tertiary)]">
            {!searching && trimmed && (
              <button
                type="button"
                onClick={() => { onNew(trimmed); onDismiss(); }}
                className="flex min-w-0 items-center gap-1.5 rounded-lg border noto-border px-2.5 py-1 text-xs text-[var(--noto-text)] hover:bg-[var(--noto-hover)]"
              >
                <ComposeEditSquare className="h-3.5 w-3.5 shrink-0 text-[var(--noto-text-secondary)]" />
                <span className="max-w-[220px] truncate">New “{trimmed}”</span>
                <kbd className="text-[10px] text-[var(--noto-text-tertiary)]">⌘↵</kbd>
              </button>
            )}
            <span>{searching ? "Searching…" : `No notes match “${trimmed}”`}</span>
          </div>
        )}
      </div>

      <div className="flex items-center gap-4 border-t noto-border px-4 py-2 text-[11px] text-[var(--noto-text-tertiary)]">
        <span>↑↓ navigate</span>
        <span>{trimmed && !searching && items.length === 0 ? "⌘↵ create" : "↵ open"}</span>
        <span>{shortcutKeys("new-note")} new</span>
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
