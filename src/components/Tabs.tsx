import { useEffect, useRef, useState } from "react";
import { CloseBold } from "@openai/apps-sdk-ui/components/Icon";
import { NoteIcon } from "@/lib/noteIcons";
import { cn } from "@/lib/utils";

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
 * Minimal ChatGPT-style tab strip in the top bar.
 */
export function Tabs(p: Props) {
  const activeRef = useRef<HTMLDivElement | null>(null);
  const stripRef = useRef<HTMLDivElement | null>(null);
  const [ctx, setCtx] = useState<{ id: string; x: number; y: number } | null>(null);

  useEffect(() => {
    const strip = stripRef.current;
    if (strip) {
      const max = Math.max(0, strip.scrollWidth - strip.clientWidth);
      if (strip.scrollLeft > max) strip.scrollLeft = max;
    }
    activeRef.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [p.activeId, p.tabs.length]);

  useEffect(() => {
    if (!ctx) return;
    const close = () => setCtx(null);
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    window.addEventListener("click", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [ctx]);

  return (
    <div
      ref={stripRef}
      data-tauri-drag-region
      className="no-scrollbar flex h-full min-w-0 flex-1 items-center gap-1 overflow-x-auto"
      role="tablist"
      aria-label="Open notes"
    >
      {p.tabs.map((t) => {
        const active = t.id === p.activeId;
        return (
          <div
            key={t.id}
            role="tab"
            aria-selected={active}
            ref={active ? activeRef : undefined}
            onClick={() => p.onSelect(t.id)}
            onMouseDown={(e) => { if (e.button === 1) { e.preventDefault(); p.onClose(t.id); } }}
            onContextMenu={(e) => { e.preventDefault(); setCtx({ id: t.id, x: e.clientX, y: e.clientY }); }}
            className={cn(
              "group flex h-7 max-w-[180px] min-w-[90px] shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-[12.5px] transition-colors",
              active
                ? "bg-[var(--noto-active)] font-medium text-[var(--noto-text)]"
                : "text-[var(--noto-text-secondary)] hover:bg-[var(--noto-hover)] hover:text-[var(--noto-text)]",
            )}
          >
            <NoteIcon id={t.icon} className="h-3.5 w-3.5 shrink-0 opacity-75" />
            <span className="min-w-0 flex-1 truncate">{t.title.trim() || "Untitled"}</span>
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); p.onClose(t.id); }}
              className={cn(
                "flex h-4 w-4 items-center justify-center rounded transition-opacity hover:bg-[var(--noto-active)]",
                active ? "opacity-60 hover:opacity-100" : "opacity-0 group-hover:opacity-70",
              )}
              title="Close tab (⌘W)"
              aria-label={`Close ${t.title}`}
            >
              <CloseBold className="h-2.5 w-2.5" />
            </button>
          </div>
        );
      })}
      {ctx && (
        <div
          className="fixed z-[100] min-w-[168px] rounded-xl border noto-border noto-elevated p-1 text-[13px] shadow-xl fade-enter"
          style={{ left: Math.min(ctx.x, window.innerWidth - 180), top: Math.min(ctx.y, window.innerHeight - 190) }}
          onClick={(e) => e.stopPropagation()}
        >
          {[
            { label: "Close", fn: () => p.onClose(ctx.id) },
            { label: "Close others", fn: () => p.onCloseOthers(ctx.id) },
            { label: "Close to the right", fn: () => p.onCloseRight(ctx.id) },
            { label: "Close all", fn: () => p.onCloseAll() },
          ].map((item) => (
            <button
              key={item.label}
              type="button"
              onClick={() => { item.fn(); setCtx(null); }}
              className="flex w-full items-center rounded-lg px-2.5 py-1.5 text-left text-[var(--noto-text)] hover:bg-[var(--noto-hover)]"
            >
              {item.label}
            </button>
          ))}
          <div className="my-1 border-t noto-border" />
          <button
            type="button"
            onClick={() => { p.onNew(); setCtx(null); }}
            className="flex w-full items-center rounded-lg px-2.5 py-1.5 text-left text-[var(--noto-text)] hover:bg-[var(--noto-hover)]"
          >
            New note
          </button>
        </div>
      )}
    </div>
  );
}
