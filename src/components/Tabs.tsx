import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import { NoteIcon } from "@/lib/noteIcons";
import { cn } from "@/lib/utils";
import {
  ContextMenu, ContextMenuContent, ContextMenuItem,
  ContextMenuSeparator, ContextMenuTrigger,
} from "./ui/context-menu";

interface Props {
  tabs: { id: string; title: string; icon: string }[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  onCloseOthers: (id: string) => void;
  onCloseRight: (id: string) => void;
  onCloseAll: () => void;
  onNew: () => void;
}

/**
 * Classic bordered tab system in the overlay titlebar: each tab is a real
 * box, and the active one is unmistakable (editor fill + border + merge).
 */
export function Tabs(p: Props) {
  const activeRef = useRef<HTMLDivElement | null>(null);
  const stripRef = useRef<HTMLDivElement | null>(null);
  // Keep the strip on real content: clamp stale scroll offsets (they strand
  // the strip on blank space after tabs close), then reveal the active tab.
  // block:"nearest" never scrolls the page itself.
  useEffect(() => {
    const strip = stripRef.current;
    if (strip) {
      const max = Math.max(0, strip.scrollWidth - strip.clientWidth);
      if (strip.scrollLeft > max) strip.scrollLeft = max;
    }
    activeRef.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [p.activeId, p.tabs.length]);
  return (
    <div
      ref={stripRef}
      data-tauri-drag-region
      className="no-scrollbar flex h-full min-w-0 flex-1 items-end gap-1 overflow-x-auto px-1"
      role="tablist"
      aria-label="Open notes"
    >
      {p.tabs.map((t) => {
        const active = t.id === p.activeId;
        return (
          <ContextMenu key={t.id}>
            <ContextMenuTrigger asChild>
              <div
                role="tab"
                aria-selected={active}
                ref={active ? activeRef : undefined}
                onClick={() => p.onSelect(t.id)}
                onMouseDown={(e) => { if (e.button === 1) { e.preventDefault(); p.onClose(t.id); } }}
                className={cn(
                  "group relative flex h-[29px] max-w-[200px] min-w-[110px] shrink-0 cursor-pointer items-center gap-1.5 rounded-t-md border px-2 text-xs transition-colors",
                  active
                    ? "-mb-px border-border border-b-0 bg-[hsl(var(--editor))] font-semibold text-foreground shadow-sm"
                    : "border-transparent text-muted-foreground hover:bg-accent/50 hover:text-foreground",
                )}
              >
                {/* Active indicator: unmistakable on every theme (VS Code-style). */}
                {active && (
                  <span aria-hidden className="absolute inset-x-3 top-[3px] h-[2px] rounded-full bg-primary" />
                )}
                <NoteIcon id={t.icon} className="h-3.5 w-3.5 shrink-0" />
                <span className="min-w-0 flex-1 truncate">{t.title || "Untitled"}</span>
                <button
                  onClick={(e) => { e.stopPropagation(); p.onClose(t.id); }}
                  className={cn("rounded p-0.5 hover:bg-accent", active ? "opacity-60 hover:opacity-100" : "opacity-0 group-hover:opacity-70")}
                  title="Close tab (⌘ W)" aria-label={`Close ${t.title}`}
                ><X className="h-3.5 w-3.5" /></button>
              </div>
            </ContextMenuTrigger>
            <ContextMenuContent className="w-48">
              <ContextMenuItem onSelect={() => p.onClose(t.id)}>Close</ContextMenuItem>
              <ContextMenuItem onSelect={() => p.onCloseOthers(t.id)}>Close others</ContextMenuItem>
              <ContextMenuItem onSelect={() => p.onCloseRight(t.id)}>Close to the right</ContextMenuItem>
              <ContextMenuItem onSelect={p.onCloseAll}>Close all</ContextMenuItem>
              <ContextMenuSeparator />
              <ContextMenuItem onSelect={p.onNew}>New note</ContextMenuItem>
            </ContextMenuContent>
          </ContextMenu>
        );
      })}
    </div>
  );
}
