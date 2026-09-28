import { useEffect, useMemo, useState } from "react";
import { FilePlus, Plus, Star } from "lucide-react";
import { NoteIcon, tabIconId, type IconPlacement } from "@/lib/noteIcons";
import { tagDisplayName } from "@/lib/tags";
import type { Note, Tag } from "@/lib/types";
import { fuzzyMatch } from "@/lib/utils";
import { Dialog, DialogContent } from "./ui/dialog";
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from "./ui/command";

interface PanelProps {
  notes: Note[];
  noteIconDefault: string;
  iconPlacement: IconPlacement;
  tags: Tag[];
  onOpen: (id: string) => void;
  onNew: (title: string) => void;
  onDismiss: () => void;
}

/** The palette body, shared by the in-app dialog and the floating window. */
export function SearchPanel({ notes, noteIconDefault, iconPlacement, tags, onOpen, onNew, onDismiss }: PanelProps) {
  const [q, setQ] = useState("");
  const trimmed = q.trim();

  // ⌘N anywhere in the palette creates a blank page;
  // ⇧⌘N creates one titled with the current query; Esc dismisses.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onDismiss();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "n") {
        e.preventDefault();
        e.stopPropagation();
        onNew(e.shiftKey ? q : "");
        onDismiss();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [q, onNew, onDismiss]);

  const results = useMemo(() => {
    const query = q.trim();
    if (!query) return notes.slice(0, 8).map((n) => ({ note: n, score: 0, snippet: "" }));
    const out: { note: Note; score: number; snippet: string }[] = [];
    for (const n of notes) {
      const titleHit = fuzzyMatch(n.title, query);
      const tagNames = (n.tags ?? []).map((t) => tagDisplayName(t, tags));
      const tagHit = tagNames.some((t) => fuzzyMatch(t, query));
      const body = n.blocks.map((b) => b.text).join(" ");
      const li = body.toLowerCase().indexOf(query.toLowerCase());
      if (titleHit || tagHit || li >= 0) {
        const snippet = li >= 0 ? body.slice(Math.max(0, li - 40), li + 90).trim() : "";
        out.push({ note: n, score: (n.title.toLowerCase().startsWith(query.toLowerCase()) ? 0 : titleHit ? 1 : 2), snippet });
      }
      if (out.length >= 30) break;
    }
    return out.sort((a, b) => a.score - b.score);
  }, [notes, q, tags]);

  return (
    <Command label="Search notes" shouldFilter={false}>
      <CommandInput value={q} onValueChange={setQ} placeholder="Search titles, content, tags…" autoFocus />
      <CommandList className="min-h-[220px]">
        {trimmed ? (
          // Typing: search existing notes (first match focused).
          // Creation moves to explicit chips + shortcuts below.
          <div className="flex flex-wrap gap-1.5 px-2 pb-1 pt-2">
            <button
              onClick={() => { onNew(""); onDismiss(); }}
              className="flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition-colors hover:bg-accent"
            >
              <Plus className="h-3.5 w-3.5 text-muted-foreground" />
              New page
              <kbd className="rounded bg-muted px-1 font-mono text-[10px] text-muted-foreground">⌘N</kbd>
            </button>
            <button
              onClick={() => { onNew(trimmed); onDismiss(); }}
              className="flex min-w-0 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition-colors hover:bg-accent"
            >
              <FilePlus className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              <span className="max-w-[220px] truncate">
                New <span className="text-muted-foreground">“{trimmed.length > 28 ? `${trimmed.slice(0, 28)}…` : trimmed}”</span>
              </span>
              <kbd className="shrink-0 rounded bg-muted px-1 font-mono text-[10px] text-muted-foreground">⇧⌘N</kbd>
            </button>
          </div>
        ) : (
          <CommandGroup heading="Create">
            <CommandItem
              value="__new-page"
              onSelect={() => { onNew(q); onDismiss(); }}
              className="gap-2.5 px-3 py-2"
            >
              <FilePlus className="h-4 w-4 shrink-0 text-muted-foreground" />
              <span className="font-medium">New page</span>
              <kbd className="ml-auto rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">↵</kbd>
            </CommandItem>
          </CommandGroup>
        )}
        <CommandGroup heading={q ? `Results (${results.length})` : "Recent"}>
          {results.map(({ note, snippet }) => (
            <CommandItem key={note.id} value={note.id}
              onSelect={() => { onOpen(note.id); onDismiss(); }}
              className="gap-2.5 px-3 py-2"
            >
              <NoteIcon id={tabIconId(note.icon, noteIconDefault, iconPlacement)} className="h-4 w-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5">
                  <span className="truncate font-medium">{note.title || "Untitled"}</span>
                  {note.favorite && <Star className="h-3 w-3 shrink-0 fill-amber-400 text-amber-400" />}
                </span>
                {snippet && <span className="block truncate text-xs text-muted-foreground">{snippet}</span>}
              </span>
              {(note.tags ?? []).slice(0, 2).map((t) => (
                <span key={t} className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">#{tagDisplayName(t, tags)}</span>
              ))}
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
      <div className="flex items-center gap-3 border-t border-border px-3 py-1.5 text-[11px] text-muted-foreground">
        <span><kbd className="rounded bg-muted px-1 font-mono">↑↓</kbd> navigate</span>
        <span><kbd className="rounded bg-muted px-1 font-mono">↵</kbd> open</span>
        <span><kbd className="rounded bg-muted px-1 font-mono">⌘N</kbd> blank page</span>
        <span><kbd className="rounded bg-muted px-1 font-mono">⇧⌘N</kbd> titled page</span>
        <span><kbd className="rounded bg-muted px-1 font-mono">esc</kbd> close</span>
      </div>
    </Command>
  );
}

interface Props extends Omit<PanelProps, "onDismiss"> {
  open: boolean;
  onClose: () => void;
}

export function SearchPalette({ open, onClose, ...panel }: Props) {
  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent className="top-[20%] max-w-xl translate-x-[-50%] translate-y-0 gap-0 overflow-hidden p-0 fade-enter" aria-label="Search notes">
        {open && <SearchPanel {...panel} onDismiss={onClose} />}
      </DialogContent>
    </Dialog>
  );
}
