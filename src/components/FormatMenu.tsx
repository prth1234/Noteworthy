import { useRef, useState } from "react";
import {
  Type, Heading1, Heading2, Heading3, Heading4, List, ListOrdered,
  ListTodo, TextQuote, Info, Code2, Bold, Italic, Underline,
  Strikethrough, Sigma, ChevronRight,
  type LucideIcon,
} from "lucide-react";
import type { BlockType } from "@/lib/types";
import { BG_COLORS, TEXT_COLORS, type InlineKind } from "@/lib/inline";
import { cn } from "@/lib/utils";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "./ui/dropdown-menu";

const TYPE_OPTIONS: { type: BlockType; label: string; Icon: LucideIcon }[] = [
  { type: "paragraph", label: "Text", Icon: Type },
  { type: "h1", label: "Heading 1", Icon: Heading1 },
  { type: "h2", label: "Heading 2", Icon: Heading2 },
  { type: "h3", label: "Heading 3", Icon: Heading3 },
  { type: "h4", label: "Heading 4", Icon: Heading4 },
  { type: "bullet", label: "Bulleted list", Icon: List },
  { type: "numbered", label: "Numbered list", Icon: ListOrdered },
  { type: "todo", label: "Todo", Icon: ListTodo },
  { type: "quote", label: "Quote", Icon: TextQuote },
  { type: "callout", label: "Callout", Icon: Info },
  { type: "code", label: "Code", Icon: Code2 },
];

const TYPE_LABEL: Partial<Record<BlockType, string>> = {
  paragraph: "Text", h1: "Heading 1", h2: "Heading 2", h3: "Heading 3",
  h4: "Heading 4", bullet: "Bulleted list", numbered: "Numbered list",
  todo: "Todo", quote: "Quote", callout: "Callout", code: "Code",
};

interface Props {
  x: number;
  y: number;
  blockType: BlockType;
  onAction: (kind: InlineKind, arg?: string) => void;
  onTurnInto: (t: BlockType) => void;
}

const BTN = "flex h-7 min-w-7 items-center justify-center gap-1 rounded-md px-1.5 text-[13px] font-semibold text-foreground transition-colors hover:bg-accent";

/** Notion-style floating selection toolbar — sits BELOW the selection. */
export function FormatMenu({ x, y, blockType, onAction, onTurnInto }: Props) {
  const [colorsOpen, setColorsOpen] = useState(false);
  // Type picker opens on hover (as well as click); a grace timer bridges
  // the gap between trigger and list so it doesn't flicker shut in transit.
  const [typeOpen, setTypeOpen] = useState(false);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelClose = () => {
    if (closeTimer.current) {
      clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  };
  const scheduleClose = () => {
    cancelClose();
    closeTimer.current = setTimeout(() => setTypeOpen(false), 140);
  };
  const estH = colorsOpen ? 270 : 150;
  const left = Math.min(Math.max(8, x - 110), Math.max(8, window.innerWidth - 240));
  // Below the selection; flip above only when the viewport bottom is near.
  const below = y + 26;
  const top = below + estH > window.innerHeight - 8 ? Math.max(8, y - estH - 8) : below;

  return (
    <div
      className="fixed z-[90] w-[220px] rounded-lg border bg-popover p-1 shadow-xl pop-fade"
      style={{ left, top }}
      onMouseDown={(e) => e.preventDefault()}
      role="toolbar"
      aria-label="Text formatting"
    >
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] font-medium hover:bg-accent">
            <Type className="h-4 w-4 text-muted-foreground" />
            <span className="flex-1">{TYPE_LABEL[blockType] ?? "Text"}</span>
            <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="right" align="start" sideOffset={8} collisionPadding={8} className="max-h-[min(20rem,calc(100vh-4rem))] w-52 overflow-y-auto">
          {TYPE_OPTIONS.map((o) => (
            <DropdownMenuItem key={o.type} onSelect={() => onTurnInto(o.type)}>
              <o.Icon className="h-4 w-4" /> {o.label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <div className="mt-0.5 flex items-center gap-0.5 border-t border-border pt-1">
        <button className={BTN} title="Text color" onClick={() => setColorsOpen((v) => !v)}>
          <span className="font-bold underline decoration-primary decoration-2 underline-offset-2">A</span>
        </button>
        <button className={BTN} title="Bold (⌘B)" onClick={() => onAction("bold")}><Bold className="h-4 w-4" /></button>
        <button className={BTN} title="Italic (⌘I)" onClick={() => onAction("italic")}><Italic className="h-4 w-4" /></button>
        <button className={BTN} title="Underline (⌘U)" onClick={() => onAction("underline")}><Underline className="h-4 w-4" /></button>
        <button className={BTN} title="Clear formatting" onClick={() => onAction("clear")}><span className="text-[12px]">Tx</span></button>
      </div>
      {colorsOpen && (
        <div className="mt-1 space-y-1.5 border-t border-border px-1.5 py-2">
          <div>
            <div className="mb-1 text-[11px] font-medium text-muted-foreground">Text color</div>
            <div className="grid grid-cols-10 gap-1">
              {TEXT_COLORS.map((c) => (
                <button
                  key={c}
                  title={c}
                  onClick={() => onAction("color", c)}
                  className="flex h-5 w-5 items-center justify-center rounded border border-border text-[13px] font-bold hover:border-primary"
                  style={{ color: c }}
                >
                  A
                </button>
              ))}
            </div>
          </div>
          <div>
            <div className="mb-1 text-[11px] font-medium text-muted-foreground">Background</div>
            <div className="grid grid-cols-10 gap-1">
              {BG_COLORS.map((c) => (
                <button
                  key={c}
                  title={c}
                  onClick={() => onAction("bg", c)}
                  className="h-5 w-5 rounded border border-border text-[13px] font-bold hover:border-primary"
                  style={{ background: c, color: c }}
                >
                  A
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
      <div className="mt-0.5 flex items-center gap-0.5 border-t border-border pt-1">
        <button className={BTN} title="Strikethrough" onClick={() => onAction("strike")}>
          <Strikethrough className="h-4 w-4" />
        </button>
        <button className={BTN} title="Inline code (⌘E)" onClick={() => onAction("code")}>
          <span className="font-mono text-[12px]">&lt;/&gt;</span>
        </button>
        <button className={BTN} title="Equation" onClick={() => onAction("equation")}>
          <Sigma className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
