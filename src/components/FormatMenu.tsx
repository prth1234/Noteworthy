import { useState } from "react";
import { ChevronRight, Code, Copy } from "@openai/apps-sdk-ui/components/Icon";
import { Menu } from "@openai/apps-sdk-ui/components/Menu";
import { Unlock } from "lucide-react";
import type { BlockType } from "@/lib/types";
import { BG_COLORS, TEXT_COLORS, type InlineKind } from "@/lib/inline";

const TYPE_OPTIONS: { type: BlockType; label: string }[] = [
  { type: "paragraph", label: "Text" },
  { type: "h1", label: "Heading 1" },
  { type: "h2", label: "Heading 2" },
  { type: "h3", label: "Heading 3" },
  { type: "h4", label: "Heading 4" },
  { type: "bullet", label: "Bulleted list" },
  { type: "numbered", label: "Numbered list" },
  { type: "todo", label: "Todo" },
  { type: "quote", label: "Quote" },
  { type: "callout", label: "Callout" },
  { type: "code", label: "Code" },
];

const TYPE_LABEL: Partial<Record<BlockType, string>> = Object.fromEntries(
  TYPE_OPTIONS.map((o) => [o.type, o.label]),
);

interface Props {
  x: number;
  y: number;
  blockType: BlockType;
  onUnlock?: () => void;
  onAction: (kind: InlineKind, arg?: string) => void;
  onTurnInto: (t: BlockType) => void;
}

const BTN =
  "flex h-6 min-w-6 items-center justify-center rounded-md px-1 text-[11.5px] font-medium text-[var(--noto-text)] transition-colors hover:bg-[var(--noto-hover)]";

export function FormatMenu({ x, y, blockType, onAction, onTurnInto, onUnlock }: Props) {
  const [colorsOpen, setColorsOpen] = useState(false);
  const estH = colorsOpen ? 200 : 60;
  const left = Math.min(Math.max(8, x - 105), Math.max(8, window.innerWidth - 240));
  const below = y + 12;
  const top = below + estH > window.innerHeight - 8 ? Math.max(8, y - estH - 8) : below;

  const frame = {
    className: "fixed z-[90] rounded-lg border noto-border bg-[var(--noto-elevated)]/90 p-0.5 shadow-xl backdrop-blur-xl fade-enter",
    style: { left, top },
    onMouseDown: (event: React.MouseEvent) => event.preventDefault(),
    role: "toolbar",
  };

  if (onUnlock) {
    return (
      <div {...frame} aria-label="Locked text selection">
        <button type="button" className={`${BTN} gap-1.5 px-2`} onClick={onUnlock}>
          <Unlock aria-hidden="true" className="h-3 w-3 shrink-0" />
          Unlock to edit
        </button>
      </div>
    );
  }

  return (
    <div {...frame} aria-label="Text formatting">
      <div className="flex items-center gap-0.5">
        <Menu>
          <Menu.Trigger>
            <button
              type="button"
              className="flex h-6 items-center gap-1 rounded-md px-1.5 text-[11.5px] font-medium text-[var(--noto-text)] hover:bg-[var(--noto-hover)]"
            >
              <span>{TYPE_LABEL[blockType] ?? "Text"}</span>
              <ChevronRight className="h-2.5 w-2.5 rotate-90 text-[var(--noto-text-secondary)]" />
            </button>
          </Menu.Trigger>
          <Menu.Content side="bottom" align="start" sideOffset={4} minWidth={124}>
            {TYPE_OPTIONS.map((o) => (
              <Menu.Item key={o.type} onSelect={() => onTurnInto(o.type)}>
                <span className="text-[11.5px]">{o.label}</span>
              </Menu.Item>
            ))}
          </Menu.Content>
        </Menu>

        <div className="mx-0.5 h-3.5 w-px bg-[var(--noto-border)]" />

        <button type="button" className={BTN} title="Bold (⌘B)" onClick={() => onAction("bold")}>
          <strong className="font-bold">B</strong>
        </button>
        <button type="button" className={BTN} title="Italic (⌘I)" onClick={() => onAction("italic")}>
          <em className="font-serif italic">I</em>
        </button>
        <button type="button" className={BTN} title="Underline (⌘U)" onClick={() => onAction("underline")}>
          <span className="underline underline-offset-2">U</span>
        </button>
        <button type="button" className={BTN} title="Strikethrough" onClick={() => onAction("strike")}>
          <span className="line-through">S</span>
        </button>
        <button type="button" className={BTN} title="Inline code (⌘E)" onClick={() => onAction("code")}>
          <Code className="h-3 w-3" />
        </button>
        <button type="button" className={BTN} title="Make copyable" onClick={() => onAction("copy")}>
          <Copy className="h-3 w-3" />
        </button>
        <button type="button" className={BTN} title="Color" onClick={() => setColorsOpen((v) => !v)}>
          <span className="underline decoration-2 underline-offset-2">A</span>
        </button>
        <button type="button" className={BTN} title="Clear formatting" onClick={() => onAction("clear")}>
          <span className="text-[10.5px] text-[var(--noto-text-secondary)]">Tx</span>
        </button>
      </div>

      {colorsOpen && (
        <div className="mt-1 space-y-1.5 border-t noto-border px-1.5 pb-1 pt-1.5">
          <div>
            <div className="mb-1 text-[10.5px] text-[var(--noto-text-secondary)]">Text</div>
            <div className="flex flex-wrap items-center gap-1">
              {TEXT_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  title={c}
                  onClick={() => onAction("color", c)}
                  className="flex h-4 w-4 cursor-pointer items-center justify-center rounded border noto-border text-[11px] font-bold hover:scale-110"
                  style={{ color: c }}
                >
                  A
                </button>
              ))}
              <label
                title="Custom text color"
                onMouseDown={(e) => e.stopPropagation()}
                className="relative flex h-4 w-4 cursor-pointer items-center justify-center overflow-hidden rounded-full border border-[var(--noto-border-strong)] bg-[conic-gradient(#ef4444,#f59e0b,#10b981,#3b82f6,#8b5cf6,#ef4444)] transition-transform hover:scale-110"
              >
                <input
                  type="color"
                  aria-label="Pick custom text color"
                  defaultValue="#60a5fa"
                  onChange={(e) => onAction("color", e.target.value)}
                  className="absolute inset-0 cursor-pointer opacity-0"
                />
              </label>
            </div>
          </div>
          <div>
            <div className="mb-1 text-[10.5px] text-[var(--noto-text-secondary)]">Highlight</div>
            <div className="flex flex-wrap items-center gap-1">
              {BG_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  title={c}
                  onClick={() => onAction("bg", c)}
                  className="h-4 w-4 cursor-pointer rounded border noto-border hover:scale-110"
                  style={{ background: c }}
                />
              ))}
              <label
                title="Custom highlight color"
                onMouseDown={(e) => e.stopPropagation()}
                className="relative flex h-4 w-4 cursor-pointer items-center justify-center overflow-hidden rounded-full border border-[var(--noto-border-strong)] bg-[conic-gradient(#ef4444,#f59e0b,#10b981,#3b82f6,#8b5cf6,#ef4444)] transition-transform hover:scale-110"
              >
                <input
                  type="color"
                  aria-label="Pick custom highlight color"
                  defaultValue="#3b82f6"
                  onChange={(e) => onAction("bg", e.target.value)}
                  className="absolute inset-0 cursor-pointer opacity-0"
                />
              </label>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
