import { useState } from "react";
import {
  ALargeSmall, Check, Copy, CopyPlus, Lock, LockOpen, Trash2,
  Undo2, MoveRight, MoreHorizontal,
} from "lucide-react";
import { toast } from "sonner";
import type { Note, Tag } from "@/lib/types";
import { blocksToMarkdown } from "@/lib/blocks";
import { pageFontStack, ensureFontLoaded } from "@/lib/fonts";
import { NoteIcon } from "@/lib/noteIcons";
import { cn } from "@/lib/utils";
import { Button } from "./ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuSeparator, DropdownMenuTrigger,
  DropdownMenuSub, DropdownMenuSubTrigger, DropdownMenuSubContent,
} from "./ui/dropdown-menu";

interface Props {
  note: Note;
  tags: Tag[];
  onPrefs: (patch: Partial<Pick<Note, "font" | "smallText" | "fullWidth" | "locked">>) => void;
  onDuplicate: () => void;
  onTrash: () => void;
  onToggleTag: (tagId: string) => void;
  onUndo: () => boolean;
}

const FONT_CHOICES = [
  { id: null as string | null, label: "Default", sample: "Ag" },
  { id: "serif", label: "Serif", sample: "Ag" },
  { id: "mono", label: "Mono", sample: "Ag" },
];

/** Notion-style per-page ··· menu (top-right of the editor). Only applicable actions. */
export function PageMenu(p: Props) {
  const [open, setOpen] = useState(false);
  const { note } = p;

  const copyContent = async () => {
    try {
      await navigator.clipboard.writeText(blocksToMarkdown(note.title || "Untitled", note.blocks));
      toast.success("Page content copied");
    } catch {
      toast.error("Copy failed");
    }
  };

  const setFont = (id: string | null) => {
    if (id === "serif") ensureFontLoaded("Noto Serif");
    if (id === "mono") ensureFontLoaded("IBM Plex Mono");
    p.onPrefs({ font: id });
  };

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost" size="icon" className="h-7 w-7 text-muted-foreground hover:text-foreground"
          title="Page options" aria-label="Page options"
        >
          <MoreHorizontal className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" collisionPadding={8} className="w-60 p-1">
        <div className="flex items-center gap-1.5 px-2 pb-1 pt-1.5" role="group" aria-label="Page font">
          {FONT_CHOICES.map((f) => {
            const active = (note.font ?? null) === f.id;
            return (
              <button
                key={f.label}
                title={`${f.label} font`}
                onClick={() => setFont(f.id)}
                style={pageFontStack(f.id) ? { fontFamily: pageFontStack(f.id) } : undefined}
                className={cn(
                  "flex h-9 flex-1 items-center justify-center gap-1 rounded-md border text-[15px] transition-colors",
                  active ? "border-primary bg-accent" : "hover:bg-accent/60",
                )}
              >
                {f.sample}
                <span className="text-[10px] text-muted-foreground">{f.label}</span>
              </button>
            );
          })}
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => void copyContent()}>
          <Copy className="h-4 w-4" /> Copy page content
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={p.onDuplicate}>
          <CopyPlus className="h-4 w-4" /> Duplicate
        </DropdownMenuItem>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <MoveRight className="h-4 w-4" /> Move to tag
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-52 p-1" sideOffset={8}>
            {(p.tags ?? []).length === 0 && (
              <p className="px-2 py-1.5 text-xs text-muted-foreground">
                No tags yet — create them in Settings → Organize.
              </p>
            )}
            {(p.tags ?? []).map((t) => {
              const has = (note.tags ?? []).includes(t.id);
              return (
                <DropdownMenuItem key={t.id} onSelect={(e) => { e.preventDefault(); p.onToggleTag(t.id); }}>
                  {has ? <Check className="h-4 w-4 text-primary" /> : <span className="w-4 shrink-0" aria-hidden />}
                  <NoteIcon id={t.icon} className="text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate">{t.name}</span>
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => p.onPrefs({ smallText: !note.smallText })}>
          <ALargeSmall className="h-4 w-4" /> Small text
          {note.smallText && <Check className="ml-auto h-4 w-4 text-primary" />}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => p.onPrefs({ fullWidth: !note.fullWidth })}>
          <MoveRight className="h-4 w-4 rotate-90" /> Full width
          {note.fullWidth && <Check className="ml-auto h-4 w-4 text-primary" />}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => p.onPrefs({ locked: !note.locked })}>
          {note.locked ? <LockOpen className="h-4 w-4" /> : <Lock className="h-4 w-4" />}
          {note.locked ? "Unlock page" : "Lock page"}
          {note.locked && <Check className="ml-auto h-4 w-4 text-primary" />}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={() => {
            if (!p.onUndo()) toast.info("Nothing to undo");
          }}
        >
          <Undo2 className="h-4 w-4" /> Undo
        </DropdownMenuItem>
        <DropdownMenuItem
          className="text-destructive focus:bg-destructive/10 focus:text-destructive"
          onSelect={p.onTrash}
        >
          <Trash2 className="h-4 w-4" /> Move to trash
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
