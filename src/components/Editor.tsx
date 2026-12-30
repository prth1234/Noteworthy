import { isTauri } from "@/lib/platform";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown, ArrowUp, BookBookmark, Check, ChevronDown, Code, Copy, DotsHorizontal,
  FileCode, ImageSquare, InfoCircle, Link,
  Minus, Plus, Quote, SquareCheckCheckboxChecked, TableCellsFilled,
  Text, Trash,
} from "@openai/apps-sdk-ui/components/Icon";
import { PiDotsSixVertical } from "react-icons/pi";
import { Button } from "@openai/apps-sdk-ui/components/Button";
import { Checkbox } from "@openai/apps-sdk-ui/components/Checkbox";
import { Menu } from "@openai/apps-sdk-ui/components/Menu";
import { Switch } from "@openai/apps-sdk-ui/components/Switch";
import { Unlock } from "lucide-react";
import { NoteIcon, resolveNoteIcon } from "@/lib/noteIcons";
import { BULLET_GLYPHS, resolveBulletGlyphs, type Block, type BlockType, type BulletStyle, type Note, type Settings } from "@/lib/types";
import { blocksToMarkdown, CHECK_ICON_SVG, codeListKey, COPY_ICON_SVG, detectFencedCode, detectTable, emptyBlock, enhancePastedBlocks, extractHtmlTable, markdownShortcut, markdownToBlocks, renderInline, toggleWrap } from "@/lib/blocks";
import { clearInline, inlineWrap, TEXT_BLOCK_TYPES, type InlineKind } from "@/lib/inline";
import { escapeHtml, htmlToMarkdown } from "@/lib/rich";
import { toast } from "sonner";
import { BookmarkCard, MentionPopover } from "./LinkPreview";
import { RichText } from "./RichText";
import { preserveEditorSelection, readEditorSelection } from "@/lib/editorSelection";
import { FormatMenu } from "./FormatMenu";
import { FindInNoteBar } from "./FindInNoteBar";
import { isBareUrl } from "@/lib/urls";
import { SLASH_ITEMS, filterSlash, type SlashItem } from "@/lib/slash";
import { decorateUrlPaste, domainOf, flipSiteTitle, unfurlUrl } from "@/lib/urls";
import { cn } from "@/lib/utils";

export const LANGUAGES = [
  "text", "typescript", "javascript", "tsx", "python", "bash", "json",
  "yaml", "sql", "html", "css", "go", "rust", "java", "swift", "docker", "markdown",
];

const PLACEHOLDER: Partial<Record<BlockType, string>> = {
  paragraph: "Type / for blocks, or Markdown…",
  h1: "Heading 1", h2: "Heading 2", h3: "Heading 3",
  h4: "Heading 4", h5: "Heading 5", h6: "Heading 6",
  bullet: "List item", numbered: "List item", todo: "Todo",
  quote: "Quote", callout: "Callout", code: "// code",
  html: "<div>…</div>",
};

const HEADING_CLS: Partial<Record<BlockType, string>> = {
  h1: "mt-4 text-[1.7rem] font-bold tracking-tight",
  h2: "mt-3 text-[1.35rem] font-bold tracking-tight",
  h3: "mt-2 text-[1.15rem] font-semibold tracking-tight",
  h4: "text-[1rem] font-semibold",
  h5: "text-[0.9rem] font-semibold uppercase tracking-wide",
  h6: "text-[0.85rem] font-semibold uppercase tracking-wide text-[var(--noto-text-secondary)]",
};

const GROUP_ORDER = ["Suggested", "Basic blocks", "Lists", "Code", "Content", "Productivity"];

/* Rich-text caret helpers (contentEditable surface) */
function placeCaret(el: HTMLElement, pos: "start" | "end") {
  const sel = window.getSelection();
  if (!sel) return;
  const range = document.createRange();
  range.selectNodeContents(el);
  range.collapse(pos === "start");
  sel.removeAllRanges();
  sel.addRange(range);
}

function caretTextOffset(el: HTMLElement): number | null {
  const s = window.getSelection();
  if (!s || s.rangeCount === 0 || !s.isCollapsed || !el.contains(s.anchorNode)) return null;
  const r = s.getRangeAt(0).cloneRange();
  r.selectNodeContents(el);
  try {
    r.setEnd(s.anchorNode!, s.anchorOffset);
  } catch {
    return null;
  }
  return r.toString().length;
}

const INLINE_BOOKMARK_SELECTOR = 'a[href^="http"]:not([data-note-link])';

/**
 * If the collapsed caret sits immediately after an atomic inline bookmark
 * (allowing only the non-breaking placeholder text RichText inserts after
 * links), return that link so Backspace can arm it for two-step deletion.
 */
function inlineBookmarkBeforeCaret(el: HTMLElement): HTMLAnchorElement | null {
  const s = window.getSelection();
  if (!s || s.rangeCount === 0 || !s.isCollapsed) return null;
  const caret = s.getRangeAt(0);
  if (!el.contains(caret.startContainer)) return null;
  let match: HTMLAnchorElement | null = null;
  el.querySelectorAll<HTMLAnchorElement>(INLINE_BOOKMARK_SELECTOR).forEach((link) => {
    if (link.contains(caret.startContainer)) return;
    const after = document.createRange();
    try {
      after.setStartAfter(link);
      after.collapse(true);
    } catch {
      return;
    }
    if (caret.compareBoundaryPoints(Range.START_TO_START, after) < 0) return;
    const gap = document.createRange();
    try {
      gap.setStartAfter(link);
      gap.setEnd(caret.startContainer, caret.startOffset);
    } catch {
      return;
    }
    if (/^[\u00A0\u200B]*$/.test(gap.toString())) match = link;
  });
  return match;
}

function insertHtmlAtCaret(html: string) {
  const s = window.getSelection();
  if (!s || s.rangeCount === 0) return;
  const range = s.getRangeAt(0);
  range.deleteContents();
  const tmp = document.createElement("div");
  tmp.innerHTML = html;
  const frag = document.createDocumentFragment();
  while (tmp.firstChild) frag.appendChild(tmp.firstChild);
  // Capture the last node BEFORE insert (frag empties on insert) so the
  // caret lands AFTER the pasted content, never before it.
  const nodes = Array.from(frag.childNodes);
  range.insertNode(frag);
  const after = document.createRange();
  if (nodes.length > 0) {
    try {
      after.setStartAfter(nodes[nodes.length - 1]);
    } catch {
      after.setStart(range.endContainer, range.endOffset);
    }
  } else {
    after.setStart(range.endContainer, range.endOffset);
  }
  after.collapse(true);
  s.removeAllRanges();
  s.addRange(after);
}

/** Replace <CODE>/<U>/etc wrappers with their bare contents (clear-format helper). */
function unwrapRich(el: HTMLElement, tags: string[]) {
  const lower = new Set(tags.map((t) => t.toLowerCase()));
  el.querySelectorAll(tags.join(",")).forEach((node) => {
    if (!lower.has(node.tagName.toLowerCase())) return;
    const parent = node.parentNode;
    if (!parent) return;
    while (node.firstChild) parent.insertBefore(node.firstChild, node);
    parent.removeChild(node);
  });
}

function unwrapMathSpans(el: HTMLElement) {
  el.querySelectorAll('span[data-math]').forEach((node) => {
    const parent = node.parentNode;
    if (!parent) return;
    while (node.firstChild) parent.insertBefore(node.firstChild, node);
    parent.removeChild(node);
  });
}

/** Turn a just-typed trailing [label](url) into a real link element. */
function autoLinkAtCaret(el: HTMLElement): boolean {
  const s = window.getSelection();
  if (!s || s.rangeCount === 0 || !s.isCollapsed) return false;
  const node = s.anchorNode;
  if (!node || node.nodeType !== Node.TEXT_NODE) return false;
  const upto = (node.textContent ?? "").slice(0, s.anchorOffset);
  const m = upto.match(/\[([^\]]+)\]\((https?:[^)\s]+)\)$/);
  if (!m) return false;
  const range = document.createRange();
  range.setStart(node, upto.length - m[0].length);
  range.setEnd(node, upto.length);
  range.deleteContents();
  const a = document.createElement("a");
  a.href = m[2];
  a.textContent = m[1];
  range.insertNode(a);
  const after = document.createRange();
  after.setStartAfter(a);
  after.collapse(true);
  s.removeAllRanges();
  s.addRange(after);
  return true;
}

/* ------------------------------------------------------------------ */
/* Auto-growing textarea used by every text-ish block                  */
/* ------------------------------------------------------------------ */
function AutoText({
  value, onChange, onKeyDown, onPaste, className, placeholder,
  mono = false, noWrap = false, style, spellcheck = true, blockRef, readOnly,
  onFocus, onBlur, onSelect,
}: {
  value: string;
  onChange: (v: string) => void;
  onKeyDown?: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void;
  onPaste?: (e: React.ClipboardEvent<HTMLTextAreaElement>) => void;
  className?: string;
  placeholder?: string;
  mono?: boolean;
  /** Horizontal-scroll instead of soft-wrap (code blocks default to this). */
  noWrap?: boolean;
  style?: React.CSSProperties;
  spellcheck?: boolean;
  readOnly?: boolean;
  blockRef?: (el: HTMLTextAreaElement | null) => void;
  onFocus?: () => void;
  onBlur?: () => void;
  onSelect?: () => void;
}) {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const prevOverflow = el.style.overflow;
    el.style.overflow = "hidden";
    el.style.height = "0px";
    const h = el.scrollHeight;
    el.style.height = `${h}px`;
    el.style.overflow = prevOverflow;
  }, [value, noWrap, style?.fontSize]);
  return (
    <textarea
      ref={(el) => { ref.current = el; blockRef?.(el); }}
      value={value}
      rows={1}
      readOnly={readOnly}
      spellCheck={spellcheck}
      autoCorrect="off"
      autoCapitalize="off"
      autoComplete="off"
      wrap={noWrap ? "off" : "soft"}
      placeholder={placeholder}
      style={style}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={onKeyDown}
      onPaste={onPaste}
      onFocus={onFocus}
      onBlur={onBlur}
      onSelect={onSelect}
      className={cn(
        "block w-full resize-none overflow-y-hidden bg-transparent outline-none placeholder:text-muted-foreground/50",
        mono && "font-mono text-[0.85rem] leading-relaxed",
        noWrap && "no-scrollbar whitespace-pre overflow-x-auto",
        className,
      )}
    />
  );
}

/* ------------------------------------------------------------------ */
/* Slash menu                                                          */
/* ------------------------------------------------------------------ */
function SlashMenu({ query, onPick, onClose }: { query: string; onPick: (i: SlashItem) => void; onClose: () => void }) {
  const items = useMemo(() => filterSlash(query), [query]);
  const [index, setIndex] = useState(0);
  useEffect(() => setIndex(0), [query]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowDown") { e.preventDefault(); setIndex((i) => Math.min(i + 1, items.length - 1)); }
      else if (e.key === "ArrowUp") { e.preventDefault(); setIndex((i) => Math.max(i - 1, 0)); }
      else if (e.key === "Enter") { e.preventDefault(); items[index] && onPick(items[index]); }
      else if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [items, index, onPick, onClose]);

  const groups = useMemo(() => {
    if (query.trim()) return [{ group: "", items }];
    const m = new Map<string, SlashItem[]>();
    for (const i of items) {
      if (!m.has(i.group)) m.set(i.group, []);
      m.get(i.group)!.push(i);
    }
    return GROUP_ORDER.flatMap((g) => (m.has(g) ? [{ group: g, items: m.get(g)! }] : []));
  }, [items, query]);

  let flat = -1;
  return (
    <div className="max-h-[210px] w-[196px] overflow-y-auto rounded-[10px] border noto-border bg-[var(--noto-elevated)]/85 p-[3px] shadow-2xl backdrop-blur-2xl fade-enter" onMouseDown={(e) => e.preventDefault()}>
      {groups.map((g) => (
        <div key={g.group}>
          {g.group && <div className="px-2 pb-0.5 pt-1.5 text-[10px] font-medium text-[var(--noto-text-tertiary)]">{g.group}</div>}
          {g.items.map((item) => {
            flat++;
            const active = flat === index;
            return (
              <button
                key={item.id}
                type="button"
                onMouseEnter={() => setIndex(flat)}
                onClick={() => onPick(item)}
                className={cn(
                  "flex min-h-[22px] w-full items-center gap-2 rounded-[6px] px-2 py-[3px] text-left text-[11.5px] transition-colors",
                  active ? "bg-[var(--noto-active)] text-[var(--noto-text)]" : "text-[var(--noto-text)]/85 hover:bg-[var(--noto-hover)]",
                )}
              >
                <BlockGlyph type={item.make().type} />
                <span className="flex-1 truncate">{item.title}</span>
                {item.hint && <kbd className="font-mono text-[10px] text-[var(--noto-text-tertiary)]">{item.hint}</kbd>}
              </button>
            );
          })}
        </div>
      ))}
      {items.length === 0 && <div className="px-3 py-4 text-center text-[11px] text-[var(--noto-text-tertiary)]">No blocks match “{query}”</div>}
    </div>
  );
}

function NoteLinkMenu({
  query, onQuery, withInput, notes, defaultIcon, onPick, onCreateNew, onClose,
}: {
  query: string;
  onQuery?: (q: string) => void;
  withInput?: boolean;
  notes: Note[];
  defaultIcon: string;
  onPick: (note: { id: string; title: string }) => void;
  onCreateNew?: () => void;
  onClose: () => void;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const q = query.trim().toLowerCase();
  const items = useMemo(() => {
    const matched = notes.filter((n) => (n.title || "Untitled").toLowerCase().includes(q));
    return matched.slice(0, 12);
  }, [notes, q]);
  const total = items.length + (onCreateNew ? 1 : 0);
  const [index, setIndex] = useState(0);
  useEffect(() => setIndex(0), [query]);
  useEffect(() => {
    if (withInput) requestAnimationFrame(() => inputRef.current?.focus());
  }, [withInput]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowDown") { e.preventDefault(); setIndex((i) => Math.min(i + 1, Math.max(0, total - 1))); }
      else if (e.key === "ArrowUp") { e.preventDefault(); setIndex((i) => Math.max(i - 1, 0)); }
      else if (e.key === "Enter") {
        e.preventDefault();
        if (index < items.length) onPick(items[index]);
        else if (onCreateNew) onCreateNew();
      } else if (e.key === "Escape") { e.preventDefault(); onClose(); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [items, index, total, onPick, onCreateNew, onClose]);

  return (
    <div
      className="max-h-[260px] w-[244px] overflow-y-auto rounded-[10px] border noto-border bg-[var(--noto-elevated)]/95 p-[4px] shadow-2xl backdrop-blur-2xl fade-enter"
      onMouseDown={(e) => {
        if ((e.target as HTMLElement).tagName !== "INPUT") e.preventDefault();
      }}
    >
      {withInput && onQuery ? (
        <div className="px-1 pb-1 pt-0.5">
          <input
            ref={inputRef}
            value={query}
            placeholder="Search pages…"
            onChange={(e) => onQuery(e.target.value)}
            className="h-7 w-full rounded-md border noto-border bg-[var(--noto-bg)] px-2 text-[11.5px] text-[var(--noto-text)] outline-none placeholder:text-[var(--noto-text-tertiary)]"
          />
        </div>
      ) : (
        <div className="px-2 pb-0.5 pt-1 text-[10px] font-medium text-[var(--noto-text-tertiary)]">Link page</div>
      )}
      {items.map((n, idx) => (
        <button
          key={n.id}
          type="button"
          onMouseEnter={() => setIndex(idx)}
          onClick={() => onPick(n)}
          className={cn(
            "flex min-h-[24px] w-full items-center gap-2 rounded-[6px] px-2 py-[3px] text-left text-[11.5px] transition-colors",
            idx === index ? "bg-[var(--noto-active)] text-[var(--noto-text)]" : "text-[var(--noto-text)]/85 hover:bg-[var(--noto-hover)]",
          )}
        >
          <NoteIcon id={resolveNoteIcon(n.icon, defaultIcon)} className="size-3.5 shrink-0 text-[var(--noto-text-secondary)]" />
          <span className="flex-1 truncate">{n.title.trim() || "Untitled"}</span>
        </button>
      ))}
      {onCreateNew && (
        <button
          type="button"
          onMouseEnter={() => setIndex(items.length)}
          onClick={onCreateNew}
          className={cn(
            "mt-0.5 flex min-h-[24px] w-full items-center gap-2 rounded-[6px] border-t noto-border px-2 py-[4px] text-left text-[11.5px] transition-colors",
            index === items.length ? "bg-[var(--noto-active)] text-[var(--noto-text)]" : "text-[var(--noto-text-secondary)] hover:bg-[var(--noto-hover)]",
          )}
        >
          <Plus className="h-3.5 w-3.5" />
          <span className="flex-1 truncate">{query.trim() ? `New child “${query.trim()}”` : "New child page"}</span>
        </button>
      )}
      {total === 0 && <div className="px-3 py-3 text-center text-[11px] text-[var(--noto-text-tertiary)]">No matching pages</div>}
    </div>
  );
}

const GLYPH_MAP: Partial<Record<BlockType, typeof Text>> = {
  paragraph: Text,
  todo: SquareCheckCheckboxChecked,
  quote: Quote,
  callout: InfoCircle,
  divider: Minus,
  code: Code,
  html: FileCode,
  table: TableCellsFilled,
  bookmark: BookBookmark,
  image: ImageSquare,
};

const GLYPH_TEXT: Partial<Record<BlockType, string>> = {
  h1: "H1", h2: "H2", h3: "H3", h4: "H4", h5: "H5", h6: "H6",
  bullet: "•", numbered: "1.",
};

function BlockGlyph({ type }: { type: BlockType }) {
  const txt = GLYPH_TEXT[type];
  const Icon = GLYPH_MAP[type] ?? Text;
  return (
    <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded bg-[var(--noto-hover)] text-[9.5px] font-semibold text-[var(--noto-text-secondary)]">
      {txt ?? <Icon className="h-3 w-3" />}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Code block — minimal transparent bordered block, hover-only tools  */
/* ------------------------------------------------------------------ */
const CODE_HEIGHT_PRESETS = [
  { value: 0, label: "Auto" },
  { value: 120, label: "120px" },
  { value: 180, label: "180px" },
  { value: 260, label: "260px" },
  { value: 380, label: "380px" },
  { value: 520, label: "520px" },
];

function CodeBlock({ block, showNumbers, defaultSize, defaultHeight, hint, onFocus, onBlur, onPatch, registerRef, onDelete, locked, onUnlock }: {
  block: Block; showNumbers: boolean; defaultSize: number; defaultHeight: number;
  locked: boolean; onUnlock: () => void;
  hint: string | undefined; onFocus: () => void; onBlur: () => void;
  onPatch: (p: Partial<Block>) => void;
  registerRef: (el: HTMLTextAreaElement | null) => void;
  onDelete: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const wrapped = !!block.wrap;
  const lang = block.language ?? "text";
  const size = Math.min(18, Math.max(10, block.codeSize ?? defaultSize));
  const targetHeight = block.codeHeight !== undefined ? block.codeHeight : defaultHeight;
  const copy = async () => {
    try { await navigator.clipboard.writeText(block.text); } catch { /* clipboard unavailable */ }
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };
  const startResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startY = e.clientY;
    const startH = bodyRef.current?.getBoundingClientRect().height ?? (targetHeight || 160);
    const onMove = (ev: MouseEvent) => {
      const next = Math.max(64, Math.min(800, Math.round(startH + (ev.clientY - startY))));
      onPatch({ codeHeight: next });
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };
  return (
    <div className="group/code relative my-1.5 rounded-lg border noto-border bg-transparent">
      <div className={cn(
        "absolute right-1.5 top-1.5 z-10 flex items-center gap-0.5 rounded-lg border noto-border bg-[var(--noto-surface)]/85 px-1 py-0.5 backdrop-blur-md transition-opacity group-focus-within/code:opacity-100 group-hover/code:opacity-100",
        menuOpen || copied ? "opacity-100" : "pointer-events-none opacity-0 group-focus-within/code:pointer-events-auto group-hover/code:pointer-events-auto",
      )}>
        <button
          type="button"
          onClick={copy}
          aria-label={copied ? "Copied code" : "Copy code"}
          title={copied ? "Copied" : "Copy code"}
          className="grid size-5 place-items-center rounded-md text-[var(--noto-text-secondary)] hover:bg-[var(--noto-hover)] hover:text-[var(--noto-text)]"
        >
          {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
        </button>
        <Menu onOpen={() => setMenuOpen(true)} onClose={() => setMenuOpen(false)}>
          <Menu.Trigger>
            <button type="button" aria-label="Code block options" title="Code block options"
              className="grid size-5 place-items-center rounded-md text-[var(--noto-text-secondary)] hover:bg-[var(--noto-hover)] hover:text-[var(--noto-text)]">
              <DotsHorizontal className="size-3.5" />
            </button>
          </Menu.Trigger>
          <Menu.Content side="bottom" align="end" sideOffset={4} minWidth={140}>
            {locked ? (
              <Menu.Item onSelect={onUnlock}>
                <Unlock aria-hidden="true" className="size-3" />
                <span>Unlock to edit</span>
              </Menu.Item>
            ) : (
              <>
                <Menu.Sub>
                  <Menu.SubTrigger>Language</Menu.SubTrigger>
                  <Menu.SubContent minWidth={128} maxHeight={240}>
                    {LANGUAGES.map((l) => (
                      <Menu.Item key={l} onSelect={() => onPatch({ language: l })}>
                        <span className="flex w-full items-center justify-between gap-2 text-[11.5px]">
                          <span>{l}</span>
                          {l === lang && <Check className="h-3 w-3 text-[var(--noto-text)]" />}
                        </span>
                      </Menu.Item>
                    ))}
                  </Menu.SubContent>
                </Menu.Sub>
                <Menu.Sub>
                  <Menu.SubTrigger>Height</Menu.SubTrigger>
                  <Menu.SubContent minWidth={116}>
                    {CODE_HEIGHT_PRESETS.map((opt) => (
                      <Menu.Item key={opt.value} onSelect={() => onPatch({ codeHeight: opt.value })}>
                        <span className="flex w-full items-center justify-between gap-2 text-[11.5px]">
                          <span>{opt.label}</span>
                          {targetHeight === opt.value && <Check className="h-3 w-3 text-[var(--noto-text)]" />}
                        </span>
                      </Menu.Item>
                    ))}
                  </Menu.SubContent>
                </Menu.Sub>
                <Menu.CheckboxItem
                  checked={wrapped}
                  onCheckedChange={(wrap) => onPatch({ wrap })}
                  onSelect={(event) => event.preventDefault()}
                  className="[&>div>div:first-child]:hidden"
                >
                  <span className="flex w-full items-center justify-between gap-3">
                    Wrap lines
                    <span inert><Switch checked={wrapped} /></span>
                  </span>
                </Menu.CheckboxItem>
              </>
            )}
          </Menu.Content>
        </Menu>
        {!locked && <button
          type="button"
          onClick={onDelete}
          className="flex h-5 w-5 items-center justify-center rounded-md text-[var(--noto-text-secondary)] transition-colors hover:bg-[var(--noto-hover)] hover:text-red-500"
          aria-label="Delete code block"
          title="Delete"
        >
          <Trash className="h-3 w-3" />
        </button>}
      </div>

      <div
        ref={bodyRef}
        className={cn("flex p-3.5", targetHeight > 0 && "overflow-y-auto")}
        style={targetHeight > 0 ? { height: targetHeight } : undefined}
      >
        {showNumbers && (
          <div
            className="select-none pr-3 text-right font-mono text-[var(--noto-text-tertiary)]"
            style={{ fontSize: size, lineHeight: 1.65 }}
            aria-hidden
          >
            {block.text.split("\n").map((_: string, i: number) => <div key={i} className="w-6">{i + 1}</div>)}
          </div>
        )}
        <AutoText
          value={block.text}
          mono
          readOnly={locked}
          spellcheck={false}
          noWrap={!wrapped}
          style={{ fontSize: size, lineHeight: 1.65 }}
          onChange={(v) => onPatch({ text: v })}
          onFocus={onFocus}
          onBlur={onBlur}
          blockRef={registerRef}
          onKeyDown={(e) => {
            if (locked) return;
            const el = e.currentTarget;
            const s = el.selectionStart, en = el.selectionEnd;
            const listRes = (!e.metaKey && !e.ctrlKey) ? codeListKey(block.text, s, en, e.key, e.shiftKey) : null;
            if (listRes) {
              e.preventDefault();
              onPatch({ text: listRes.text });
              requestAnimationFrame(() => { try { el.setSelectionRange(listRes.caret, listRes.caret); } catch { /* noop */ } });
              return;
            }
            if (e.key === "Tab" && !e.shiftKey) {
              e.preventDefault();
              onPatch({ text: block.text.slice(0, s) + "  " + block.text.slice(en) });
              requestAnimationFrame(() => { try { el.setSelectionRange(s + 2, s + 2); } catch { /* noop */ } });
            }
          }}
          className="min-w-0 flex-1 text-[var(--noto-text)]"
          placeholder={hint}
        />
      </div>

      {/* Subtle bottom drag handle to resize height (double-click resets to Auto) */}
      {!locked && <div
        onMouseDown={startResize}
        onDoubleClick={() => onPatch({ codeHeight: 0 })}
        title="Drag to resize height (double-click to auto-fit)"
        className="absolute inset-x-4 -bottom-1 h-2 cursor-ns-resize opacity-0 transition-opacity group-hover/code:opacity-100"
      >
        <div className="mx-auto mt-0.5 h-[2px] w-8 rounded-full bg-[var(--noto-border-strong)]" />
      </div>}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Table block — clean borderless ChatGPT horizontal-rule table        */
/* ------------------------------------------------------------------ */
function TableCell({
  value, placeholder, bold, locked, onChange, onSelectChange,
}: {
  value: string;
  placeholder: string;
  bold?: boolean;
  locked?: boolean;
  onChange: (v: string) => void;
  onSelectChange?: (sel: { el: HTMLDivElement; x: number; y: number; onSync: () => void } | null) => void;
}) {
  const cellRef = useRef<HTMLDivElement | null>(null);
  const [copied, setCopied] = useState(false);
  const cleanVal = value.replace(/<\/?copy>/g, "");

  useEffect(() => {
    const el = cellRef.current;
    if (!el || document.activeElement === el) return;
    const html = value ? renderInline(value) : "";
    if (el.innerHTML !== html) el.innerHTML = html;
  }, [value]);

  const reportSel = () => {
    const el = cellRef.current;
    const s = window.getSelection();
    if (!el || !s || s.isCollapsed || s.rangeCount === 0 || !el.contains(s.anchorNode)) {
      onSelectChange?.(null);
      return;
    }
    const r = s.getRangeAt(0).getBoundingClientRect();
    onSelectChange?.({
      el,
      x: r.left + Math.min(r.width / 2, 100),
      y: r.top,
      onSync: () => { if (cellRef.current) onChange(htmlToMarkdown(cellRef.current.innerHTML)); },
    });
  };

  return (
    <div className="group/cell relative">
      <div
        ref={cellRef}
        contentEditable={!locked}
        suppressContentEditableWarning
        data-tbl-cell="1"
        data-placeholder={placeholder}
        onMouseDown={(e) => { if ((e.target as HTMLElement).closest("[data-copy-btn]")) e.preventDefault(); }}
        onInput={(e) => onChange(htmlToMarkdown(e.currentTarget.innerHTML))}
        onPaste={(e) => {
          e.preventDefault();
          const txt = (e.clipboardData?.getData("text/plain") ?? "").replace(/\r?\n/g, " ");
          document.execCommand("insertText", false, txt);
          onChange(htmlToMarkdown(e.currentTarget.innerHTML));
        }}
        onMouseUp={reportSel}
        onKeyUp={reportSel}
        onBlur={(e) => {
          onSelectChange?.(null);
          onChange(htmlToMarkdown(e.currentTarget.innerHTML));
        }}
        onKeyDown={(e) => {
          if ((e.key === "Enter" && !e.shiftKey) || e.key === "Escape") {
            e.preventDefault();
            e.currentTarget.blur();
          }
        }}
        className={cn(
          "min-h-[20px] cursor-text whitespace-pre-wrap break-words pr-5 leading-snug outline-none [&_code]:rounded [&_code]:bg-[var(--noto-active)] [&_code]:px-1 [&_code]:py-px [&_code]:font-mono [&_code]:text-[0.88em]",
          bold && "font-semibold",
        )}
      />
      {cleanVal.trim() !== "" && !value.includes("<copy>") && (
        <button
          type="button"
          title="Copy cell"
          aria-label="Copy cell"
          onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            void navigator.clipboard?.writeText(cleanVal);
            setCopied(true);
            setTimeout(() => setCopied(false), 1200);
          }}
          className="absolute right-0.5 top-0.5 flex h-5 w-5 items-center justify-center rounded-full text-[var(--noto-text-secondary)] opacity-0 transition-opacity hover:bg-[var(--noto-hover)] hover:text-[var(--noto-text)] group-hover/cell:opacity-100"
        >
          {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
        </button>
      )}
    </div>
  );
}

function TableBlock({
  block, locked, onPatch, onCellSelect,
}: {
  block: Block;
  locked?: boolean;
  onPatch: (p: Partial<Block>) => void;
  onCellSelect?: (sel: { el: HTMLDivElement; x: number; y: number; onSync: () => void } | null) => void;
}) {
  const t = block.table ?? { headers: ["Name", "Value"], rows: [["", ""]] };
  const [colWidths, setColWidths] = useState<Record<number, number>>({});
  const set = (headers: string[], rows: string[][]) => onPatch({ table: { headers, rows } });
  const setCell = (r: number, c: number, v: string) => {
    const rows = t.rows.map((row, ri) => row.map((cell, ci) => (ri === r && ci === c ? v : cell)));
    set(t.headers, rows);
  };
  const setHeader = (c: number, v: string) => set(t.headers.map((h, i) => (i === c ? v : h)), t.rows);
  const startResizeCol = (colIdx: number, startX: number, thEl: HTMLElement | null) => {
    const startW = colWidths[colIdx] ?? thEl?.getBoundingClientRect().width ?? 140;
    const apply = (clientX: number) => {
      const next = Math.round(Math.min(720, Math.max(72, startW + (clientX - startX))));
      setColWidths((prev) => ({ ...prev, [colIdx]: next }));
    };
    const onMove = (ev: MouseEvent) => apply(ev.clientX);
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };
  const colStyle = (c: number) => {
    const w = colWidths[c];
    return w ? { width: `${w}px`, minWidth: `${w}px`, maxWidth: `${w}px` } : undefined;
  };
  const hasCustomWidths = Object.keys(colWidths).length > 0;
  return (
    <div className="group/tbl relative my-3">
      <div className="overflow-x-auto rounded-lg border noto-border">
        <table className={cn("border-collapse text-[13px]", hasCustomWidths ? "w-max min-w-full table-fixed" : "w-full")}>
        <thead>
          <tr className="border-b noto-border bg-[var(--noto-hover)]">
            {t.headers.map((h, c) => (
              <th key={c} style={colStyle(c)} className={cn("relative min-w-[110px] noto-border px-3 py-2 text-left align-top font-semibold text-[var(--noto-text)]", c < t.headers.length - 1 && "border-r")}>
                <TableCell value={h} placeholder={`Column ${c + 1}`} bold locked={locked} onChange={(v) => setHeader(c, v)} onSelectChange={onCellSelect} />
                <div
                  title="Drag to resize column (double-click to reset)"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    startResizeCol(c, e.clientX, (e.currentTarget as HTMLElement).parentElement);
                  }}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    setColWidths((prev) => {
                      const next = { ...prev };
                      delete next[c];
                      return next;
                    });
                  }}
                  className="absolute top-0 right-0 h-full w-2 cursor-col-resize opacity-0 transition-opacity hover:bg-[var(--noto-accent)]/40 hover:opacity-100 group-hover/tbl:opacity-60"
                />
              </th>
            ))}
            <th className="w-7 px-1.5 py-2 text-right align-top">
              {!locked && (
                <button
                  type="button"
                  className="text-xs text-[var(--noto-text-tertiary)] opacity-0 transition-opacity hover:text-[var(--noto-text)] group-hover/tbl:opacity-100"
                  title="Add column"
                  onClick={() => set([...t.headers, `Col ${t.headers.length + 1}`], t.rows.map((r) => [...r, ""]))}
                >
                  +
                </button>
              )}
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[var(--noto-border)]">
          {t.rows.map((row, r) => (
            <tr key={r} className="group/row">
              {row.map((cell, c) => (
                <td key={c} style={colStyle(c)} className={cn("min-w-[110px] noto-border px-3 py-2 align-top", c < row.length - 1 && "border-r")}>
                  <TableCell value={cell} placeholder="—" locked={locked} onChange={(v) => setCell(r, c, v)} onSelectChange={onCellSelect} />
                </td>
              ))}
              <td className="w-7 px-1.5 py-2 text-right align-top">
                {!locked && (
                  <button
                    type="button"
                    className="text-xs text-[var(--noto-text-tertiary)] opacity-0 transition-opacity hover:text-red-500 group-hover/row:opacity-100"
                    title="Delete row"
                    onClick={() => set(t.headers, t.rows.filter((_, i) => i !== r))}
                  >
                    ×
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
        </table>
      </div>
      {!locked && (
        <div className="pointer-events-none absolute top-full left-0 z-10 flex items-center gap-1 pt-1 opacity-0 transition-opacity group-hover/tbl:pointer-events-auto group-hover/tbl:opacity-100">
          <Button color="secondary" variant="ghost" size="2xs" pill onClick={() => set(t.headers, [...t.rows, t.headers.map(() => "")])}>
            +
          </Button>
          {t.headers.length > 1 && (
            <Button
              color="secondary"
              variant="ghost"
              size="2xs"
              pill
              onClick={() => set(t.headers.slice(0, -1), t.rows.map((r) => r.slice(0, -1)))}
            >
              − Col
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Editor                                                              */
/* ------------------------------------------------------------------ */
export function editorLayoutClass(fullWidth: boolean | undefined, editorWidth: Settings["editorWidth"]) {
  const width = fullWidth !== undefined
      ? fullWidth
        ? "max-w-[1120px]"
        : "max-w-[760px]"
      : editorWidth === "narrow"
        ? "max-w-[620px]"
        : editorWidth === "wide"
          ? "max-w-[1120px]"
          : "max-w-[760px]";
  return cn("mx-auto w-full px-8 pb-32 pt-10 outline-none", width);
}

export const editorTitleClass = "mb-4 w-full bg-transparent text-[2rem] font-bold tracking-tight text-[var(--noto-text)] outline-none";

export function Editor({ note, settings, onChange, autoFocusTitle, notes, onOpenNote, onCreateChild, onUnlockNote, onBulletStyle }: {
  note: Note; settings: Settings;
  onUnlockNote: () => void;
  onChange: (title: string, body: string) => void;
  autoFocusTitle?: number;
  notes?: Note[];
  onOpenNote?: (id: string) => void;
  onCreateChild?: (parentId: string, title?: string, open?: boolean) => string;
  onBulletStyle?: (style: string) => void;
}) {
  const locked = !!note.locked;
  const [bulletPick, setBulletPick] = useState<{ x: number; y: number } | null>(null);
  const [bulletEmojiDraft, setBulletEmojiDraft] = useState("");
  const [title, setTitle] = useState(note.title);
  const [blocks, setBlocks] = useState<Block[]>(note.blocks);
  const [slash, setSlash] = useState<{ blockId: string; query: string } | null>(null);
  const [linkPicker, setLinkPicker] = useState<{ blockId: string; query: string; withInput?: boolean } | null>(null);
  const [findOpen, setFindOpen] = useState(false);
  const [replaceOpen, setReplaceOpen] = useState(false);
  const [findQ, setFindQ] = useState("");
  const [replaceQ, setReplaceQ] = useState("");
  const [findIdx, setFindIdx] = useState(0);
  const [findNavSeq, setFindNavSeq] = useState(0);
  const findInputRef = useRef<HTMLInputElement | null>(null);
  const [suggestUrl, setSuggestUrl] = useState<{ blockId: string; url: string } | null>(null);
  const [mentionHover, setMentionHover] = useState<{ blockId: string; url: string; title: string; rect: DOMRect } | null>(null);
  const mentionCloseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scheduleMentionClose = useCallback(() => {
    if (mentionCloseTimer.current) clearTimeout(mentionCloseTimer.current);
    mentionCloseTimer.current = setTimeout(() => setMentionHover(null), 180);
  }, []);
  const cancelMentionClose = useCallback(() => {
    if (mentionCloseTimer.current) {
      clearTimeout(mentionCloseTimer.current);
      mentionCloseTimer.current = null;
    }
  }, []);
  useEffect(() => () => { if (mentionCloseTimer.current) clearTimeout(mentionCloseTimer.current); }, []);
  useEffect(() => {
    const root = editorRef.current;
    if (!root || locked) return;
    const onOver = (e: MouseEvent) => {
      const a = (e.target as HTMLElement | null)?.closest?.('a[href^="http"]:not([data-note-link])') as HTMLAnchorElement | null;
      if (!a || !root.contains(a)) return;
      const host = a.closest<HTMLElement>("[data-block-id]");
      const blockId = host?.dataset.blockId;
      const url = a.getAttribute("href");
      if (!blockId || !url) return;
      cancelMentionClose();
      const mount = a.querySelector("i[data-ext-link-icon]");
      const title = Array.from(a.childNodes)
        .filter((n) => n !== mount)
        .map((n) => n.textContent ?? "")
        .join("")
        .trim() || domainOf(url);
      setMentionHover({ blockId, url, title, rect: a.getBoundingClientRect() });
    };
    const onOut = (e: MouseEvent) => {
      const a = (e.target as HTMLElement | null)?.closest?.('a[href^="http"]:not([data-note-link])');
      if (a && root.contains(a)) scheduleMentionClose();
    };
    root.addEventListener("mouseover", onOver);
    root.addEventListener("mouseout", onOut);
    return () => {
      root.removeEventListener("mouseover", onOver);
      root.removeEventListener("mouseout", onOut);
    };
  }, [cancelMentionClose, locked, scheduleMentionClose]);
  const [cellSel, setCellSel] = useState<{ el: HTMLDivElement; x: number; y: number; onSync: () => void } | null>(null);
  // Multi-block selection range (inclusive indices). Covers both mouse drag
  // across blocks and layered ⌘A (whole page = { anchor: 0, focus: len - 1 }).
  const [blockSel, setBlockSel] = useState<{ anchor: number; focus: number } | null>(null);
  const blockRange = blockSel
    ? {
        start: Math.max(0, Math.min(blockSel.anchor, blockSel.focus)),
        end: Math.min(blocks.length - 1, Math.max(blockSel.anchor, blockSel.focus)),
      }
    : null;
  const selectAll = !!blockRange && blockRange.start === 0 && blockRange.end === blocks.length - 1;
  const setSelectAll = useCallback((v: boolean) => {
    setBlockSel(v && blocks.length > 0 ? { anchor: 0, focus: blocks.length - 1 } : null);
  }, [blocks.length]);
  const editorRef = useRef<HTMLDivElement | null>(null);
  const restoreSelection = useRef<(() => void) | null>(null);
  const unlockSelection = () => {
    restoreSelection.current = preserveEditorSelection(editorRef.current);
    onUnlockNote();
  };
  useLayoutEffect(() => {
    if (locked) return;
    const restore = restoreSelection.current;
    restoreSelection.current = null;
    restore?.();
  }, [locked]);
  const dragRef = useRef<{ anchorIdx: number; crossed: boolean } | null>(null);
  const justDraggedBlocks = useRef(false);
  // Which block's gutter menu is open — its buttons stay visible while open.
  const [blockMenuFor, setBlockMenuFor] = useState<string | null>(null);
  // Which text block holds the caret — drives contextual placeholders.
  const [focusedId, setFocusedId] = useState<string | null>(null);
  // Floating format menu: active text selection + anchor point.
  const [sel, setSel] = useState<{ blockId: string; start: number; end: number; x: number; y: number } | null>(null);
  const lastMouse = useRef<{ x: number; y: number } | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const titleRef = useRef<HTMLInputElement | null>(null);
  const refs = useRef(new Map<string, HTMLTextAreaElement>());
  const richRefs = useRef(new Map<string, HTMLDivElement>());
  const pushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Consumes the keystroke already in flight when a / pick is confirmed,
  // so it can't ALSO trigger block creation via a stale handler closure.
  const slashGuard = useRef(false);
  // Inline bookmark awaiting confirmation from a second Backspace.
  const armedLinkRef = useRef<HTMLAnchorElement | null>(null);
  const clearArmedLink = useCallback(() => {
    const link = armedLinkRef.current;
    if (link) link.removeAttribute("data-delete-armed");
    armedLinkRef.current = null;
  }, []);
  const armLinkForDeletion = useCallback((link: HTMLAnchorElement) => {
    clearArmedLink();
    link.setAttribute("data-delete-armed", "true");
    armedLinkRef.current = link;
  }, [clearArmedLink]);
  useEffect(() => {
    const dismiss = () => clearArmedLink();
    document.addEventListener("pointerdown", dismiss, true);
    window.addEventListener("blur", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss, true);
      window.removeEventListener("blur", dismiss);
      clearArmedLink();
    };
  }, [clearArmedLink]);

  type FindMatch =
    | { kind: "text"; blockId: string; start: number; end: number }
    | { kind: "table"; blockId: string; row: number; col: number; start: number; end: number };

  const findMatches = useMemo(() => {
    const q = findQ.trim().toLowerCase();
    if (!findOpen || !q) return [] as FindMatch[];
    const out: FindMatch[] = [];
    const scanString = (raw: string, onHit: (start: number, end: number) => void) => {
      const lower = raw.toLowerCase();
      let from = 0;
      while (true) {
        const at = lower.indexOf(q, from);
        if (at < 0) break;
        onHit(at, at + q.length);
        from = at + Math.max(1, q.length);
      }
    };
    for (const b of blocks) {
      if (b.type === "divider" || b.type === "image" || b.type === "bookmark") continue;
      if (b.type === "table" && b.table) {
        b.table.headers.forEach((cell, col) => {
          const clean = cell.replace(/<\/?copy>/g, "");
          scanString(clean, (start, end) => out.push({ kind: "table", blockId: b.id, row: -1, col, start, end }));
        });
        b.table.rows.forEach((row, r) => {
          row.forEach((cell, col) => {
            const clean = cell.replace(/<\/?copy>/g, "");
            scanString(clean, (start, end) => out.push({ kind: "table", blockId: b.id, row: r, col, start, end }));
          });
        });
        continue;
      }
      if (!b.text) continue;
      scanString(b.text, (start, end) => out.push({ kind: "text", blockId: b.id, start, end }));
    }
    return out;
  }, [blocks, findOpen, findQ]);

  const activeMatchIdx = findMatches.length > 0 ? ((findIdx % findMatches.length) + findMatches.length) % findMatches.length : 0;

  useEffect(() => {
    type HighlightRegistry = {
      set: (name: string, highlight: unknown) => void;
      delete: (name: string) => void;
    };
    const highlights = (typeof CSS !== "undefined" ? (CSS as typeof CSS & { highlights?: HighlightRegistry }).highlights : undefined);
    const HighlightCtor = (globalThis as { Highlight?: new (...ranges: Range[]) => unknown }).Highlight;
    const clearHighlights = () => {
      highlights?.delete("noto-find");
      highlights?.delete("noto-find-active");
    };

    const q = findQ.trim().toLowerCase();
    if (!findOpen || !q || findMatches.length === 0) {
      clearHighlights();
      return clearHighlights;
    }

    const m = findMatches[activeMatchIdx];
    const collectRanges = (root: HTMLElement): Range[] => {
      const ranges: Range[] = [];
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let node: Node | null;
      while ((node = walker.nextNode())) {
        const textNode = node as Text;
        const val = textNode.nodeValue ?? "";
        const lower = val.toLowerCase();
        let from = 0;
        while (true) {
          const at = lower.indexOf(q, from);
          if (at < 0) break;
          const r = document.createRange();
          r.setStart(textNode, at);
          r.setEnd(textNode, at + q.length);
          ranges.push(r);
          from = at + Math.max(1, q.length);
        }
      }
      return ranges;
    };

    const allRanges: Range[] = [];
    let activeRange: Range | null = null;
    const seenBlocks = new Set<string>();
    const activeBlockOccurrence = findMatches.slice(0, activeMatchIdx).filter((x) => x.blockId === m?.blockId).length;

    for (const match of findMatches) {
      if (seenBlocks.has(match.blockId)) continue;
      seenBlocks.add(match.blockId);
      const blockEl = document.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(match.blockId)}"]`);
      if (!blockEl) continue;
      const blockRanges = collectRanges(blockEl);
      for (const r of blockRanges) allRanges.push(r);
      if (m && match.blockId === m.blockId) {
        activeRange = blockRanges[activeBlockOccurrence] ?? blockRanges[0] ?? null;
      }
    }

    if (highlights && HighlightCtor) {
      if (allRanges.length > 0) highlights.set("noto-find", new HighlightCtor(...allRanges));
      else highlights.delete("noto-find");
      if (activeRange) highlights.set("noto-find-active", new HighlightCtor(activeRange));
      else highlights.delete("noto-find-active");
    }

    if (activeRange) {
      const targetEl = activeRange.startContainer.parentElement;
      targetEl?.scrollIntoView({ block: "center", behavior: "smooth" });
    } else if (m) {
      const fallbackEl =
        document.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(m.blockId)}"]`) ??
        richRefs.current.get(m.blockId) ??
        refs.current.get(m.blockId);
      fallbackEl?.scrollIntoView({ block: "center", behavior: "smooth" });
    }

    return clearHighlights;
  }, [activeMatchIdx, findMatches, findNavSeq, findOpen, findQ]);

  useEffect(() => {
    const onFindKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && !e.shiftKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setFindOpen(true);
        if (e.altKey) setReplaceOpen(true);
        requestAnimationFrame(() => { findInputRef.current?.focus(); findInputRef.current?.select(); });
      }
    };
    window.addEventListener("keydown", onFindKey);
    return () => window.removeEventListener("keydown", onFindKey);
  }, []);
  // Dead-zone click tracking: only a clean click (no drag) appends a block.
  const deadDown = useRef<{ x: number; y: number; hadSelection: boolean } | null>(null);

  // Reset local state when switching notes.
  useEffect(() => {
    setTitle(note.title);
    setBlocks(note.blocks.length ? note.blocks : [emptyBlock()]);
    setSlash(null);
    setSuggestUrl(null);
    setBlockSel(null);
    setBlockMenuFor(null);
    setFocusedId(null);
    setSel(null);
    clearArmedLink();
    refs.current.clear();
    richRefs.current.clear();
  }, [note.id, clearArmedLink]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!autoFocusTitle) return;
    requestAnimationFrame(() => {
      const el = titleRef.current;
      if (!el) return;
      el.focus();
      const len = el.value.length;
      el.setSelectionRange(len, len);
    });
  }, [autoFocusTitle]);

  const snapRef = useRef({ title, blocks });
  snapRef.current = { title, blocks };
  const noteIdRef = useRef(note.id);
  noteIdRef.current = note.id;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const composingRef = useRef(false);
  const pendingAfterComposeRef = useRef(false);
  const undoMapRef = useRef<Record<string, { title: string; blocks: Block[]; ts: number }[]>>({});
  const redoMapRef = useRef<Record<string, { title: string; blocks: Block[] }[]>>({});

  const recordHistory = useCallback((prevT: string, prevB: Block[], nextT: string, nextB: Block[]) => {
    if (prevT === nextT && prevB === nextB) return;
    const nid = noteIdRef.current;
    const stack = undoMapRef.current[nid] ?? (undoMapRef.current[nid] = []);
    const now = Date.now();
    const last = stack[stack.length - 1];
    const sameShape =
      last &&
      now - last.ts < 600 &&
      prevT === nextT &&
      prevT === last.title &&
      prevB.length === last.blocks.length &&
      nextB.length === prevB.length &&
      prevB.filter((b, i) => b.id !== nextB[i].id || b.type !== nextB[i].type).length === 0 &&
      prevB.filter((b, i) => b.text !== nextB[i].text).length <= 1;
    if (sameShape) {
      last.ts = now;
    } else {
      stack.push({ title: prevT, blocks: prevB, ts: now });
      if (stack.length > 80) stack.shift();
    }
    redoMapRef.current[nid] = [];
  }, []);

  const push = useCallback((t: string, b: Block[]) => {
    if (pushTimer.current) {
      clearTimeout(pushTimer.current);
      pushTimer.current = null;
    }
    if (composingRef.current) {
      pendingAfterComposeRef.current = true;
      return;
    }
    // includeTitle=false: the title has its own column; embedding it would
    // duplicate an H1 on every reload.
    if (!isTauri()) {
      onChangeRef.current(t, blocksToMarkdown(t, b, false));
      return;
    }
    pushTimer.current = setTimeout(() => {
      pushTimer.current = null;
      if (composingRef.current) {
        pendingAfterComposeRef.current = true;
        return;
      }
      onChangeRef.current(t, blocksToMarkdown(t, b, false));
    }, 250);
  }, []);

  useEffect(() => {
    const flushNow = () => {
      if (!pushTimer.current && !pendingAfterComposeRef.current) return;
      if (pushTimer.current) {
        clearTimeout(pushTimer.current);
        pushTimer.current = null;
      }
      pendingAfterComposeRef.current = false;
      onChangeRef.current(snapRef.current.title, blocksToMarkdown(snapRef.current.title, snapRef.current.blocks, false));
    };
    window.addEventListener("noto:flush-editor", flushNow);
    return () => {
      window.removeEventListener("noto:flush-editor", flushNow);
      flushNow();
    };
  }, []);

  const commit = useCallback((t: string, b: Block[]) => {
    if (locked) return;
    recordHistory(snapRef.current.title, snapRef.current.blocks, t, b);
    snapRef.current = { title: t, blocks: b };
    setTitle(t); setBlocks(b); push(t, b);
  }, [locked, push, recordHistory]);

  const replaceOne = useCallback(() => {
    if (locked || findMatches.length === 0) return;
    const m = findMatches[activeMatchIdx];
    const q = findQ.trim();
    const re = q ? new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i") : null;
    const next = blocks.map((b) => {
      if (b.id !== m.blockId) return b;
      if (m.kind === "table" && b.table && re) {
        if (m.row === -1) {
          const headers = b.table.headers.map((h, i) => (i === m.col ? h.replace(re, () => replaceQ) : h));
          return { ...b, table: { ...b.table, headers } };
        }
        const rows = b.table.rows.map((r, ri) =>
          ri === m.row ? r.map((c, ci) => (ci === m.col ? c.replace(re, () => replaceQ) : c)) : r,
        );
        return { ...b, table: { ...b.table, rows } };
      }
      if (m.kind === "text") {
        const text = b.text.slice(0, m.start) + replaceQ + b.text.slice(m.end);
        return { ...b, text };
      }
      return b;
    });
    commit(title, next);
    if (m.kind === "text") {
      requestAnimationFrame(() => {
        const updated = next.find((b) => b.id === m.blockId);
        const rd = richRefs.current.get(m.blockId);
        if (rd && updated) rd.innerHTML = renderInline(updated.text);
      });
    }
  }, [locked, findMatches, activeMatchIdx, findQ, blocks, replaceQ, commit, title]);

  const replaceAll = useCallback(() => {
    const q = findQ.trim();
    if (locked || !q || findMatches.length === 0) return;
    const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
    const next = blocks.map((b) => {
      if (b.type === "divider" || b.type === "image" || b.type === "bookmark") return b;
      if (b.type === "table" && b.table) {
        return {
          ...b,
          table: {
            headers: b.table.headers.map((h) => h.replace(re, () => replaceQ)),
            rows: b.table.rows.map((r) => r.map((c) => c.replace(re, () => replaceQ))),
          },
        };
      }
      if (!b.text) return b;
      return { ...b, text: b.text.replace(re, () => replaceQ) };
    });
    commit(title, next);
    requestAnimationFrame(() => {
      for (const b of next) {
        const rd = richRefs.current.get(b.id);
        if (rd) rd.innerHTML = renderInline(b.text);
      }
    });
    setFindIdx(0);
  }, [locked, findQ, findMatches.length, blocks, replaceQ, commit, title]);

  const patchBlock = useCallback((id: string, p: Partial<Block>) => {
    if (locked) return;
    setBlocks((prev) => {
      const next = prev.map((b) => (b.id === id ? { ...b, ...p } : b));
      recordHistory(snapRef.current.title, prev, snapRef.current.title, next);
      snapRef.current = { title: snapRef.current.title, blocks: next };
      push(snapRef.current.title, next);
      return next;
    });
  }, [locked, push, recordHistory]);

  const applySnapshot = useCallback((snap: { title: string; blocks: Block[] }, activeBlockId: string | null) => {
    clearArmedLink();
    if (pushTimer.current) {
      clearTimeout(pushTimer.current);
      pushTimer.current = null;
    }
    pendingAfterComposeRef.current = false;
    const activeEl = document.activeElement as HTMLElement | null;
    if (activeEl && activeEl !== titleRef.current) activeEl.blur();
    snapRef.current = { title: snap.title, blocks: snap.blocks };
    setTitle(snap.title);
    setBlocks(snap.blocks);
    setSlash(null);
    setBlockSel(null);
    onChange(snap.title, blocksToMarkdown(snap.title, snap.blocks, false));
    const target =
      (activeBlockId && snap.blocks.find((b) => b.id === activeBlockId)) ||
      snap.blocks[snap.blocks.length - 1];
    if (target && target.type !== "table" && target.type !== "bookmark" && target.type !== "image" && target.type !== "divider") {
      requestAnimationFrame(() => focusBlock(target.id, "end"));
    }
  }, [onChange, clearArmedLink]);

  const undoNoteEdit = useCallback(() => {
    const nid = noteIdRef.current;
    const stack = undoMapRef.current[nid];
    const prev = stack?.pop();
    if (!prev) return;
    const redo = redoMapRef.current[nid] ?? (redoMapRef.current[nid] = []);
    redo.push({ title: snapRef.current.title, blocks: snapRef.current.blocks });
    const changed = prev.blocks.find((b, i) => snapRef.current.blocks[i]?.id !== b.id || snapRef.current.blocks[i]?.text !== b.text);
    applySnapshot({ title: prev.title, blocks: prev.blocks }, changed?.id ?? focusedId);
  }, [applySnapshot, focusedId]);

  const redoNoteEdit = useCallback(() => {
    const nid = noteIdRef.current;
    const stack = redoMapRef.current[nid];
    const next = stack?.pop();
    if (!next) return;
    const undo = undoMapRef.current[nid] ?? (undoMapRef.current[nid] = []);
    undo.push({ title: snapRef.current.title, blocks: snapRef.current.blocks, ts: Date.now() });
    const changed = next.blocks.find((b, i) => snapRef.current.blocks[i]?.id !== b.id || snapRef.current.blocks[i]?.text !== b.text);
    applySnapshot(next, changed?.id ?? focusedId);
  }, [applySnapshot, focusedId]);

  // Global capture-phase ⌘Z / ⌘⇧Z: note-wide undo & redo across all blocks.
  useEffect(() => {
    const onUndoKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod || e.altKey || e.key.toLowerCase() !== "z") return;
      const active = document.activeElement as HTMLElement | null;
      if (active?.closest?.("[role='dialog'], select")) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.shiftKey) redoNoteEdit();
      else undoNoteEdit();
    };
    window.addEventListener("keydown", onUndoKey, true);
    return () => window.removeEventListener("keydown", onUndoKey, true);
  }, [undoNoteEdit, redoNoteEdit]);

  // Global capture-phase ⌘A: selects across all blocks of the page
  // (never hijacks title, search palette, or settings inputs).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod || e.shiftKey || e.altKey || e.key.toLowerCase() !== "a") return;
      const active = document.activeElement as HTMLElement | null;
      if (active === titleRef.current && titleRef.current) {
        e.preventDefault();
        e.stopPropagation();
        titleRef.current.select();
        return;
      }
      if (active instanceof HTMLInputElement) {
        e.preventDefault();
        e.stopPropagation();
        active.select();
        return;
      }
      if (active?.closest?.("[role='dialog'], select")) return;
      if (blocks.length === 0) return;
      e.preventDefault();
      e.stopPropagation();
      window.getSelection()?.removeAllRanges();
      active?.blur?.();
      editorRef.current?.focus({ preventScroll: true });
      setBlockSel({ anchor: 0, focus: blocks.length - 1 });
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [blocks.length]);

  const pendingFocusRef = useRef<{ id: string; caret: "start" | "end" } | null>(null);

  const applyFocusNow = useCallback((id: string, caret: "start" | "end") => {
    const ta = refs.current.get(id);
    if (ta) {
      ta.focus();
      const pos = caret === "end" ? ta.value.length : 0;
      try { ta.setSelectionRange(pos, pos); } catch { /* noop */ }
      return true;
    }
    const rd = richRefs.current.get(id);
    if (rd) {
      rd.focus();
      try { placeCaret(rd, caret); } catch { /* noop */ }
      return true;
    }
    return false;
  }, []);

  useLayoutEffect(() => {
    const pending = pendingFocusRef.current;
    if (!pending) return;
    if (applyFocusNow(pending.id, pending.caret)) {
      pendingFocusRef.current = null;
    }
  }, [blocks, applyFocusNow]);

  const focusBlock = useCallback((id: string, caret: "start" | "end" = "end") => {
    pendingFocusRef.current = { id, caret };
    requestAnimationFrame(() => {
      const pending = pendingFocusRef.current;
      if (!pending || pending.id !== id) return;
      if (applyFocusNow(pending.id, pending.caret)) {
        pendingFocusRef.current = null;
      }
    });
  }, [applyFocusNow]);

  const insertAfter = useCallback((afterId: string, make: () => Block) => {
    const nb = make();
    setBlocks((prev) => {
      const i = prev.findIndex((b) => b.id === afterId);
      const next = [...prev.slice(0, i + 1), nb, ...prev.slice(i + 1)];
      push(title, next);
      return next;
    });
    focusBlock(nb.id, "start");
    return nb.id;
  }, [focusBlock, push, title]);

  const moveFocus = useCallback((id: string, dir: 1 | -1) => {
    const start = blocks.findIndex((b) => b.id === id);
    if (start < 0) return false;
    for (let j = start + dir; j >= 0 && j < blocks.length; j += dir) {
      const cand = blocks[j];
      if (cand.type === "bookmark" || cand.type === "image" || cand.type === "divider" || cand.type === "table") {
        continue;
      }
      focusBlock(cand.id, dir === -1 ? "end" : "start");
      return true;
    }
    if (dir === -1 && titleRef.current) {
      titleRef.current.focus();
      const len = titleRef.current.value.length;
      try { titleRef.current.setSelectionRange(len, len); } catch { /* noop */ }
      return true;
    }
    return false;
  }, [blocks, focusBlock]);

  // Single shared morph used by BOTH the / slash menu and the gutter
  // "turn into" dropdown, so both entry points behave identically.
  const morphBlock = useCallback((id: string, type: BlockType, opts?: {
    clearText?: boolean; seed?: Partial<Block>; focus?: "start" | "end";
  }) => {
    const seed = opts?.seed ?? {};
    const fallbackTable = { headers: ["Name", "Value"], rows: [["", ""]] };
    const resetText = opts?.clearText ? (seed.text ?? "") : seed.text;
    setBlocks((prev) => {
      const next = prev.map((b) => {
        if (b.id !== id) return b;
        const nb: Block = {
          ...b, ...seed, id: b.id, type,
          text: opts?.clearText ? (seed.text ?? "") : (seed.text ?? b.text),
          language: type === "code" ? (seed.language ?? b.language ?? "typescript") : b.language,
          checked: type === "todo" ? (seed.checked ?? b.checked ?? false) : b.checked,
          table: type === "table" ? (seed.table ?? b.table ?? fallbackTable) : b.table,
          url: seed.url ?? b.url,
        };
        return nb;
      });
      push(title, next);
      return next;
    });
    setSlash(null);
    if (resetText !== undefined) {
      // The rich surface is uncontrolled: explicitly reset its DOM, since the
      // focused-skip reconciliation would otherwise keep showing stale text.
      requestAnimationFrame(() => {
        const el = richRefs.current.get(id);
        if (el) el.innerHTML = renderInline(resetText);
      });
    }
    focusBlock(id, opts?.focus ?? "end");
  }, [focusBlock, push, title]);

  const applySlash = useCallback((blockId: string, item: SlashItem) => {
    slashGuard.current = true;
    // Auto-clears: only the in-flight confirmation keystroke is consumed.
    setTimeout(() => { slashGuard.current = false; }, 0);
    const cur = snapRef.current.blocks.find((b) => b.id === blockId);
    if (item.id === "page") {
      const prefix = (cur?.text ?? "").replace(/(?:^|\s)\/[^\s/]*$/, "").trimEnd();
      const next = snapRef.current.blocks.map((b) => (b.id === blockId ? { ...b, text: prefix } : b));
      commit(snapRef.current.title, next);
      setSlash(null);
      setLinkPicker({ blockId, query: "", withInput: true });
      requestAnimationFrame(() => {
        const el = richRefs.current.get(blockId);
        if (el) el.innerHTML = renderInline(prefix);
      });
      return;
    }
    const prefix = (cur?.text ?? "").replace(/(?:^|\s)\/[^\s/]*$/, "").trimEnd();
    const made = item.make();
    const nonText = made.type === "table" || made.type === "divider" || made.type === "code" || made.type === "html" || made.type === "image" || made.type === "bookmark";
    if (!prefix) {
      morphBlock(blockId, made.type, { clearText: true, seed: made, focus: "start" });
      return;
    }
    if (nonText) {
      const nb: Block = { ...emptyBlock(made.type), ...made };
      const idx = snapRef.current.blocks.findIndex((b) => b.id === blockId);
      const next = [
        ...snapRef.current.blocks.slice(0, idx),
        { ...cur!, text: prefix },
        nb,
        ...snapRef.current.blocks.slice(idx + 1),
      ];
      commit(snapRef.current.title, next);
      setSlash(null);
      requestAnimationFrame(() => {
        const el = richRefs.current.get(blockId);
        if (el) el.innerHTML = renderInline(prefix);
      });
      focusBlock(nb.id, "start");
      return;
    }
    morphBlock(blockId, made.type, { seed: { ...made, text: prefix }, focus: "end" });
  }, [commit, focusBlock, morphBlock, note.id, onCreateChild, onOpenNote]);

  const turnInto = useCallback((id: string, type: BlockType) => {
    morphBlock(id, type);
  }, [morphBlock]);

  /**
   * Notion-style: clicking the empty area below the last block starts
   * writing there. Reuses the focused empty block if the page already ends
   * in one (no duplicate empties); otherwise appends a fresh paragraph.
   * Type-bearing blocks (table/bookmark/image/divider) can't take a caret,
   * so a new paragraph is always appended after those.
   */
  const appendAtEnd = useCallback(() => {
    setSlash(null);
    setSuggestUrl(null);
    const last = blocks[blocks.length - 1];
    if (!last) {
      const nb = emptyBlock();
      commit(title, [nb]);
      focusBlock(nb.id, "start");
      return;
    }
    if (
      last.text === "" &&
      last.type !== "table" && last.type !== "bookmark" &&
      last.type !== "image" && last.type !== "divider"
    ) {
      focusBlock(last.id, "start");
      return;
    }
    insertAfter(last.id, () => emptyBlock());
  }, [blocks, commit, focusBlock, insertAfter, title]);

  const wrapSelection = useCallback((id: string, before: string, after: string = before) => {
    const el = refs.current.get(id);
    if (!el) return;
    const r = toggleWrap(el.value, el.selectionStart, el.selectionEnd, before, after);
    patchBlock(id, { text: r.text });
    setSlash(null);
    requestAnimationFrame(() => {
      const target = refs.current.get(id);
      if (target) {
        target.focus();
        try { target.setSelectionRange(r.start, r.end); } catch { /* noop */ }
      }
    });
  }, [patchBlock]);

  const linkWrap = useCallback((id: string) => {
    const el = refs.current.get(id);
    if (!el) return;
    const s = el.selectionStart, e = el.selectionEnd;
    const sel = el.value.slice(s, e) || "text";
    const ins = `[${sel}]()`;
    patchBlock(id, { text: el.value.slice(0, s) + ins + el.value.slice(e) });
    setSlash(null);
    const caret = s + ins.length - 1; // inside the parens, ready for the URL
    requestAnimationFrame(() => {
      const target = refs.current.get(id);
      if (target) {
        target.focus();
        try { target.setSelectionRange(caret, caret); } catch { /* noop */ }
      }
    });
  }, [patchBlock]);

  const deleteBlock = useCallback((id: string) => {
    setBlocks((prev) => {
      if (prev.length <= 1) {
        const nb = [emptyBlock()];
        push(title, nb);
        return nb;
      }
      const i = prev.findIndex((b) => b.id === id);
      const next = prev.filter((b) => b.id !== id);
      push(title, next);
      const target = next[Math.max(0, i - 1)];
      if (target) focusBlock(target.id);
      return next;
    });
  }, [focusBlock, push, title]);

  useEffect(() => {
    if (!blockMenuFor || locked) return;
    const onBlockMenuKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.altKey) return;
      const mod = e.metaKey || e.ctrlKey;
      const k = e.key.toLowerCase();
      const idx = blocks.findIndex((x) => x.id === blockMenuFor);
      if (idx < 0) return;
      const cur = blocks[idx];
      if (!mod && !e.shiftKey) {
        if (k === "d") {
          e.preventDefault(); e.stopPropagation();
          insertAfter(cur.id, () => ({ ...emptyBlock(cur.type), text: cur.text, table: cur.table, url: cur.url }));
          setBlockMenuFor(null);
          return;
        }
        if (k === "u") {
          e.preventDefault(); e.stopPropagation();
          if (idx > 0) {
            const next = [...blocks];
            [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
            commit(title, next);
          }
          setBlockMenuFor(null);
          return;
        }
        if (k === "j") {
          e.preventDefault(); e.stopPropagation();
          if (idx < blocks.length - 1) {
            const next = [...blocks];
            [next[idx + 1], next[idx]] = [next[idx], next[idx + 1]];
            commit(title, next);
          }
          setBlockMenuFor(null);
          return;
        }
      }
      if ((e.key === "Backspace" || e.key === "Delete") && !e.shiftKey) {
        e.preventDefault(); e.stopPropagation();
        deleteBlock(cur.id);
        setBlockMenuFor(null);
      }
    };
    window.addEventListener("keydown", onBlockMenuKey, true);
    return () => window.removeEventListener("keydown", onBlockMenuKey, true);
  }, [blockMenuFor, blocks, commit, deleteBlock, insertAfter, locked, title]);

  useEffect(() => {
    const onDeleteBlock = (e: Event) => {
      if (locked) return;
      const id = (e as CustomEvent<{ blockId?: string }>).detail?.blockId;
      if (id) deleteBlock(id);
    };
    const onDuplicateBlock = (e: Event) => {
      if (locked) return;
      const id = (e as CustomEvent<{ blockId?: string }>).detail?.blockId;
      if (!id) return;
      const cur = blocks.find((b) => b.id === id);
      if (!cur) return;
      insertAfter(cur.id, () => ({ ...emptyBlock(cur.type), text: cur.text, table: cur.table, url: cur.url }));
    };
    const onUnlink = (e: Event) => {
      if (locked) return;
      const { blockId, url } = (e as CustomEvent<{ blockId?: string; url?: string }>).detail ?? {};
      if (!blockId || !url) return;
      const cur = blocks.find((b) => b.id === blockId);
      if (!cur) return;
      const escaped = url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const nextText = cur.text
        .replace(new RegExp(`\\[([^\\]]*)\\]\\(${escaped}\\)`, "g"), "$1")
        .replace(new RegExp(escaped, "g"), "")
        .replace(/\s{2,}/g, " ")
        .trim();
      patchBlock(blockId, { text: nextText });
    };
    window.addEventListener("noto:delete-block", onDeleteBlock);
    window.addEventListener("noto:duplicate-block", onDuplicateBlock);
    window.addEventListener("noto:remove-inline-link", onUnlink);
    return () => {
      window.removeEventListener("noto:delete-block", onDeleteBlock);
      window.removeEventListener("noto:duplicate-block", onDuplicateBlock);
      window.removeEventListener("noto:remove-inline-link", onUnlink);
    };
  }, [blocks, deleteBlock, insertAfter, locked, patchBlock]);

  /** Serialize a rich block and pick up "/" slash state. */
  const handleRichInput = useCallback((id: string) => {
    const el = richRefs.current.get(id);
    if (!el) return;
    clearArmedLink();
    if ((el.textContent ?? "") === "") el.innerHTML = "";
    autoLinkAtCaret(el);
    const md = htmlToMarkdown(el.innerHTML);
    const sm = md.match(/(?:^|\s)(\/[^\s/]{0,20})$/);
    if (sm) {
      setSlash({ blockId: id, query: sm[1] });
      setLinkPicker(null);
    } else if (slash?.blockId === id) {
      setSlash(null);
    }
    const lm = md.match(/(?:^|\s)\[\[([^\]\n]{0,40})$/);
    if (lm) {
      setLinkPicker({ blockId: id, query: lm[1] });
      setSlash(null);
    } else if (linkPicker?.blockId === id) {
      setLinkPicker(null);
    }
    patchBlock(id, { text: md });
  }, [clearArmedLink, patchBlock, slash, linkPicker]);

  const insertNoteLink = useCallback((blockId: string, target: { id: string; title: string }, flushNow = false) => {
    const cur = snapRef.current.blocks.find((b) => b.id === blockId);
    const prefix = (cur?.text ?? "").replace(/(?:^|\s)\[\[[^\]\n]*$/, "").trimEnd();
    const linkMd = `[${target.title.trim() || "Untitled"}](noto://note/${target.id}) `;
    const nextText = prefix ? `${prefix} ${linkMd}` : linkMd;
    const next = snapRef.current.blocks.map((b) => (b.id === blockId ? { ...b, text: nextText } : b));
    // Write the link before the pending focus runs. Replacing the HTML
    // afterward invalidates the caret range inside this block.
    const el = richRefs.current.get(blockId);
    if (el) el.innerHTML = renderInline(nextText);
    commit(snapRef.current.title, next);
    if (flushNow) {
      if (pushTimer.current) {
        clearTimeout(pushTimer.current);
        pushTimer.current = null;
      }
      pendingAfterComposeRef.current = false;
      onChange(snapRef.current.title, blocksToMarkdown(snapRef.current.title, next, false));
    }
    setLinkPicker(null);
    if (!flushNow) focusBlock(blockId, "end");
  }, [commit, focusBlock, onChange]);

  const resolveNoteLink = useCallback((id: string) => {
    const target = notes?.find((n) => n.id === id && !n.deletedAt);
    return { title: target?.title ?? "", icon: resolveNoteIcon(target?.icon, settings.noteIcon) };
  }, [notes, settings.noteIcon]);

  const handleRichLinkClick = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    const a = (e.target as HTMLElement).closest?.("a");
    if (!a) return;
    e.preventDefault();
    const noteId = a.getAttribute("data-note-link");
    if (noteId) onOpenNote?.(noteId);
  }, [onOpenNote]);

  const deleteInlineBookmark = useCallback((blockId: string, el: HTMLDivElement, link: HTMLAnchorElement) => {
    clearArmedLink();
    const parent = link.parentNode;
    if (!parent) return;
    const index = Array.from(parent.childNodes).indexOf(link);
    const next = link.nextSibling;
    link.remove();
    // Drop the non-breaking placeholder RichText inserts after links.
    if (next && next.nodeType === Node.TEXT_NODE) {
      const text = next.textContent ?? "";
      if (text.startsWith("\u00A0")) next.textContent = text.slice(1);
    }
    const selection = window.getSelection();
    if (selection) {
      const range = document.createRange();
      const at = parent.childNodes[Math.min(index, parent.childNodes.length)];
      if (at && at.nodeType === Node.TEXT_NODE) range.setStart(at, 0);
      else range.setStart(parent, Math.min(index, parent.childNodes.length));
      range.collapse(true);
      selection.removeAllRanges();
      selection.addRange(range);
    }
    patchBlock(blockId, { text: htmlToMarkdown(el.innerHTML) });
  }, [clearArmedLink, patchBlock]);

  const handleRichKey = useCallback((id: string, e: React.KeyboardEvent<HTMLDivElement>) => {
    const el = richRefs.current.get(id);
    if (!el) return;
    const block = blocks.find((b) => b.id === id);
    if (!block) return;
    const mod = e.metaKey || e.ctrlKey;
    const plainBackspace = e.key === "Backspace" && !mod && !e.altKey;
    if (armedLinkRef.current) {
      const armed = armedLinkRef.current;
      const stillAtLink = armed.isConnected && el.contains(armed) && inlineBookmarkBeforeCaret(el) === armed;
      if (plainBackspace && stillAtLink) {
        e.preventDefault();
        deleteInlineBookmark(id, el, armed);
        return;
      }
      if (!["Shift", "Control", "Alt", "Meta", "CapsLock"].includes(e.key)) clearArmedLink();
    }
    if (slashGuard.current) {
      slashGuard.current = false;
      e.preventDefault();
      return;
    }
    if ((slash?.blockId === id || linkPicker?.blockId === id) && ["ArrowDown", "ArrowUp", "Enter", "Escape"].includes(e.key)) {
      if (e.key !== "Escape") e.preventDefault();
      return;
    }
    if (e.key === "Escape" && sel?.blockId === id) {
      setSel(null);
      return;
    }
    if (blockSel) return;
    // ⌘A selects across all blocks of the page.
    if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "a") {
      e.preventDefault();
      window.getSelection()?.removeAllRanges();
      (document.activeElement as HTMLElement | null)?.blur?.();
      editorRef.current?.focus({ preventScroll: true });
      setSelectAll(true);
      return;
    }
    if (mod && !e.altKey && e.key.toLowerCase() === "b") {
      if (window.getSelection()?.isCollapsed) return; // let Cmd+B toggle sidebar when no text selected
      e.preventDefault();
      applyInline(id, "bold");
      return;
    }
    if (mod && !e.altKey && e.key.toLowerCase() === "i") { e.preventDefault(); applyInline(id, "italic"); return; }
    if (mod && !e.altKey && e.key.toLowerCase() === "u") { e.preventDefault(); applyInline(id, "underline"); return; }
    if (mod && !e.altKey && e.key.toLowerCase() === "e") { e.preventDefault(); applyInline(id, "code"); return; }
    if (mod && e.shiftKey && e.code === "KeyK") { e.preventDefault(); void richLink(id); return; }
    if (mod && e.altKey && ["Digit1", "Digit2", "Digit3", "Digit4"].includes(e.code)) {
      e.preventDefault();
      turnInto(id, (["h1", "h2", "h3", "h4"] as BlockType[])[Number(e.code.slice(5)) - 1]);
      focusBlock(id);
      return;
    }
    if (mod && e.altKey && e.code === "KeyC") { e.preventDefault(); turnInto(id, "code"); focusBlock(id); return; }
    if (mod && e.altKey && e.code === "KeyT") { e.preventDefault(); turnInto(id, "todo"); focusBlock(id); return; }
    if (mod && e.altKey && e.code === "KeyQ") { e.preventDefault(); turnInto(id, "quote"); focusBlock(id); return; }
    if (mod && e.shiftKey && e.code === "Digit7") { e.preventDefault(); turnInto(id, "bullet"); focusBlock(id); return; }
    if (mod && e.shiftKey && e.code === "Digit8") { e.preventDefault(); turnInto(id, "numbered"); focusBlock(id); return; }
    // Markdown shortcut on Space ("# " → heading, "- " → bullet, …).
    if (e.key === " ") {
      const text = el.textContent ?? "";
      const sc = markdownShortcut(`${text} `);
      if (sc && text.trim() !== "" && !text.startsWith("/")) {
        e.preventDefault();
        morphBlock(id, sc.type, { seed: { text: sc.rest, ...sc.extra }, focus: "end" });
        focusBlock(id);
        return;
      }
    }
    const commitMd = () => {
      const md = htmlToMarkdown(el.innerHTML);
      patchBlock(id, { text: md });
      return md;
    };
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      const off = caretTextOffset(el);
      const text = commitMd();
      if (text === "" && block.type !== "paragraph" && block.type !== "code") {
        if ((block.level ?? 0) > 0) {
          patchBlock(id, { level: (block.level ?? 1) - 1 });
          focusBlock(id, "start");
          return;
        }
        morphBlock(id, "paragraph", { focus: "start" });
        return;
      }
      const isList = block.type === "numbered" || block.type === "bullet" || block.type === "todo";
      if (off === 0 && text !== "") {
        // Caret is at the very start of a non-empty line: insert an empty line ABOVE
        // so the current line (or bookmark) moves down with every Enter press.
        const nb = {
          ...emptyBlock(isList ? block.type : "paragraph"),
          ...(isList && block.level ? { level: block.level } : {}),
        };
        setBlocks((prev) => {
          const i = prev.findIndex((b) => b.id === id);
          if (i < 0) return prev;
          const next = [...prev.slice(0, i), nb, ...prev.slice(i)];
          push(title, next);
          return next;
        });
        focusBlock(id, "start");
        return;
      }
      insertAfter(id, () => ({
        ...emptyBlock(isList ? block.type : "paragraph"),
        ...(isList && block.level ? { level: block.level } : {}),
      }));
    } else if (e.key === "Backspace") {
      if (mod && !e.shiftKey && !e.altKey && el.querySelector('a[href^="http"]:not([data-note-link])')) {
        e.preventDefault();
        el.innerHTML = "";
        patchBlock(id, { text: "" });
        return;
      }
      if (!mod && !e.altKey) {
        const link = inlineBookmarkBeforeCaret(el);
        if (link) {
          e.preventDefault();
          armLinkForDeletion(link);
          return;
        }
      }
      const off = caretTextOffset(el);
      const len = el.textContent?.length ?? 0;
      if (off === 0) {
        const text = commitMd();
        if (text === "" && block.type !== "paragraph" && block.type !== "code") {
          e.preventDefault();
          if ((block.level ?? 0) > 0) {
            patchBlock(id, { level: (block.level ?? 1) - 1 });
            focusBlock(id, "start");
            return;
          }
          morphBlock(id, "paragraph", { focus: "start" });
          return;
        }
        if (text === "" && blocks.length > 1) {
          e.preventDefault();
          deleteBlock(id);
        } else if (text !== "" && block.type !== "paragraph") {
          e.preventDefault();
          if ((block.level ?? 0) > 0) {
            patchBlock(id, { level: (block.level ?? 1) - 1 });
            focusBlock(id);
            return;
          }
          turnInto(id, "paragraph");
          focusBlock(id);
        } else if (text === "") {
          // let the block empty out naturally
        } else {
          // merge with previous block could go here; default: move focus up
          e.preventDefault();
          commitMd();
          moveFocus(id, -1);
        }
      } else if (off === null || len === 0) {
        // fall through to native behavior
      }
    } else if (e.shiftKey && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      // Word-like cross-block extension: at the edge, grow the selection
      // into the adjacent block instead of stopping dead.
      const dir = e.key === "ArrowDown" ? 1 : -1;
      const off = caretTextOffset(el);
      const len = el.textContent?.length ?? 0;
      const atEdge = dir === 1 ? off !== null && off >= len : off === 0;
      if (atEdge) {
        const i = blocks.findIndex((b) => b.id === id);
        const n = blocks[i + dir];
        const target = n ? richRefs.current.get(n.id) : undefined;
        const s = window.getSelection();
        if (n && target && s && s.rangeCount > 0) {
          try {
            e.preventDefault();
            // extend() moves the focus end, preserving the anchor side.
            s.extend(target, dir === 1 ? 0 : target.childNodes.length);
          } catch {
            /* noop */
          }
          return;
        }
      }
      return; // otherwise native intra-block extension proceeds
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const off = caretTextOffset(el);
      const len = el.textContent?.length ?? 0;
      if (e.key === "ArrowDown" && off !== null && off >= len) {
        if (moveFocus(id, 1)) e.preventDefault();
      } else if (e.key === "ArrowUp" && off === 0) {
        if (moveFocus(id, -1)) e.preventDefault();
      }
    } else if (e.key === "Tab") {
      e.preventDefault();
      const lvl = Math.min(4, Math.max(0, (block.level ?? 0) + (e.shiftKey ? -1 : 1)));
      patchBlock(id, { level: lvl });
    } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && block.type === "todo") {
      e.preventDefault();
      patchBlock(id, { checked: !block.checked });
    }
  }, [applyInline, armLinkForDeletion, blocks, blockSel, clearArmedLink, commit, deleteBlock, deleteInlineBookmark, focusBlock, insertAfter, morphBlock, moveFocus, patchBlock, richLink, sel, setSelectAll, slash, title, turnInto]);

  const handleRichPaste = useCallback((id: string, e: React.ClipboardEvent<HTMLDivElement>) => {
    const dt = e.clipboardData;
    // Direct screenshot / image paste
    const imgItem = Array.from(dt?.items ?? []).find((it) => it.type.startsWith("image/"));
    if (imgItem && !dt?.getData("text/plain")) {
      const f = imgItem.getAsFile();
      if (f) {
        e.preventDefault();
        const r = new FileReader();
        r.onload = () => morphBlock(id, "image", { seed: { text: f.name || "Image", url: String(r.result ?? "") }, focus: "start" });
        r.readAsDataURL(f);
        return;
      }
    }
    const raw = dt?.getData("text/plain") || dt?.getData("text") || "";
    const htmlClip = dt?.getData("text/html") || "";
    if (!raw) return; // non-textual clipboard: leave native behavior alone
    e.preventDefault();
    if (selectAll) setSelectAll(false);
    const text = raw.replace(/\r\n?/g, "\n");
    const block = blocks.find((b) => b.id === id);
    const isList = !!block && (block.type === "bullet" || block.type === "numbered" || block.type === "todo");

    const fence = detectFencedCode(text);
    if (fence) {
      if (block && block.text.trim()) {
        insertAfter(id, () => ({ ...emptyBlock("code"), language: fence.language, wrap: fence.wrap, text: fence.code }));
      } else {
        morphBlock(id, "code", { seed: { language: fence.language, wrap: fence.wrap, text: fence.code }, focus: "start" });
      }
      return;
    }
    const table = extractHtmlTable(htmlClip) ?? detectTable(text);
    if (table) {
      if (block && block.text.trim()) {
        insertAfter(id, () => ({ ...emptyBlock("table"), text: "", table }));
      } else {
        morphBlock(id, "table", { seed: { text: "", table }, focus: "start" });
      }
      return;
    }
    // Multi-block Markdown paste (e.g. copied from Notion, GitHub, or another note):
    // split into real blocks (code fences, headings, lists, tables, quotes, paragraphs)
    // instead of dumping everything into a single block.
    if (text.includes("\n")) {
      const urlMode = settings.smartUrl === "bookmark"
        ? "bookmark"
        : settings.smartUrl === "mention" || settings.smartUrl === "link"
          ? "mention"
          : null;
      const parsed = enhancePastedBlocks(markdownToBlocks(text), htmlClip, urlMode, domainOf);
      const hasMulti = parsed.length > 1;
      const hasStructuredSingle = parsed.length === 1 && parsed[0].type !== "paragraph";
      if (hasMulti || (hasStructuredSingle && (!block || block.text.trim() === ""))) {
        const idx = blocks.findIndex((b) => b.id === id);
        if (idx >= 0) {
          const curEmpty = !blocks[idx].text.trim();
          const next = curEmpty
            ? [...blocks.slice(0, idx), ...parsed, ...blocks.slice(idx + 1)]
            : [...blocks.slice(0, idx + 1), ...parsed, ...blocks.slice(idx + 1)];
          commit(title, next);
          const last = parsed[parsed.length - 1];
          if (last) requestAnimationFrame(() => focusBlock(last.id, "end"));
          return;
        }
      }
    }
    const { mention, bookmark, suggest } = decorateUrlPaste(text, settings.smartUrl);
    const url = text.trim();
    // Resolve the editable with a DOM fallback (ref maps can lag remounts),
    // then guarantee a caret inside it — paste must never silently drop.
    const el = richRefs.current.get(id) ?? document.querySelector(`[data-rich-block="${CSS.escape(id)}"]`);
    if (!(el instanceof HTMLElement)) return;
    el.focus();
    const ensureCaret = (): Selection | null => {
      const s = window.getSelection();
      if (s && s.rangeCount > 0 && el.contains(s.anchorNode)) return s;
      const r = document.createRange();
      r.selectNodeContents(el);
      r.collapse(false);
      const s2 = window.getSelection();
      s2?.removeAllRanges();
      s2?.addRange(r);
      return s2;
    };
    if (bookmark) {
      const initialLabel = domainOf(url) || url;
      if (block && block.text.trim()) {
        insertAfter(id, () => ({ ...emptyBlock("bookmark"), text: initialLabel, url }));
      } else {
        morphBlock(id, "bookmark", { clearText: true, seed: { text: initialLabel, url }, focus: "start" });
      }
      return;
    }
    if (mention) {
      const initialLabel = domainOf(url) || url;
      ensureCaret();
      insertHtmlAtCaret(`<a href="${escapeHtml(url)}" contenteditable="false" class="cursor-pointer underline decoration-primary/40 underline-offset-2">${escapeHtml(initialLabel)}</a>&nbsp;`);
      patchBlock(id, { text: htmlToMarkdown(el.innerHTML) });
      void unfurlUrl(url).then((meta) => {
        if (!meta?.title) return;
        const niceTitle = flipSiteTitle(meta.title, meta.site || domainOf(url), url).replace(/[\[\]]/g, "");
        if (!niceTitle) return;
        const liveEl = richRefs.current.get(id);
        if (liveEl) {
          liveEl.querySelectorAll<HTMLAnchorElement>("a[href]").forEach((a) => {
            if (a.getAttribute("href") !== url) return;
            const mount = a.querySelector<HTMLElement>("i[data-ext-link-icon]");
            // Remove only non-mount text nodes so the portal icon stays untouched.
            Array.from(a.childNodes).forEach((node) => {
              if (node !== mount) node.remove();
            });
            a.appendChild(document.createTextNode(niceTitle));
          });
          patchBlock(id, { text: htmlToMarkdown(liveEl.innerHTML) });
        } else {
          setBlocks((prev) => {
            const next = prev.map((b) => {
              if (b.id !== id) return b;
              const target = `[${initialLabel}](${url})`;
              if (!b.text.includes(target)) return b;
              return { ...b, text: b.text.replace(target, `[${niceTitle}](${url})`) };
            });
            snapRef.current = { title: snapRef.current.title, blocks: next };
            push(snapRef.current.title, next);
            return next;
          });
        }
      });
      return;
    }
    if (suggest) setSuggestUrl({ blockId: id, url });
    // Plain insert: bare URLs become real links so they stay clickable.
    ensureCaret();
    if (isBareUrl(text)) {
      insertHtmlAtCaret(`<a href="${escapeHtml(url)}">${escapeHtml(url)}</a>`);
    } else {
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0) {
        const range = sel.getRangeAt(0);
        range.deleteContents();
        const frag = document.createDocumentFragment();
        text.split("\n").forEach((line, i, arr) => {
          frag.appendChild(document.createTextNode(line));
          if (i < arr.length - 1) frag.appendChild(document.createElement("br"));
        });
        const nodes = Array.from(frag.childNodes);
        range.insertNode(frag);
        const after = document.createRange();
        if (nodes.length > 0) {
          try {
            after.setStartAfter(nodes[nodes.length - 1]);
          } catch {
            after.setStart(range.endContainer, range.endOffset);
          }
        } else {
          after.setStart(range.endContainer, range.endOffset);
        }
        after.collapse(true);
        sel.removeAllRanges();
        sel.addRange(after);
      }
    }
    patchBlock(id, { text: htmlToMarkdown(el.innerHTML) });
  }, [blocks, commit, focusBlock, morphBlock, patchBlock, selectAll, settings.smartUrl, title]);

  const handleKey = useCallback((id: string, e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const block = blocks.find((b) => b.id === id);
    if (!block) return;
    const el = e.currentTarget;
    const atStart = el.selectionStart === 0 && el.selectionEnd === 0;
    const atEnd = el.selectionStart === el.value.length && el.selectionEnd === el.value.length;

    if (slashGuard.current) {
      slashGuard.current = false;
      e.preventDefault();
      return;
    }
    if (e.key === "Escape" && sel?.blockId === id) {
      setSel(null);
      return;
    }
    if (slash?.blockId === id && ["ArrowDown", "ArrowUp", "Enter", "Escape"].includes(e.key)) {
      // Let the slash menu (capture listener) handle these.
      if (e.key !== "Escape") e.preventDefault();
      return;
    }
    // Rich-text formatting (same markers the Markdown renderer understands).
    // NOTE: macOS Option combos produce special chars in e.key, so match e.code.
    const mod = e.metaKey || e.ctrlKey;
    // ⌘A selects across all blocks of the page.
    if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "a") {
      e.preventDefault();
      e.currentTarget.blur();
      editorRef.current?.focus({ preventScroll: true });
      setSelectAll(true);
      return;
    }
    if (blockSel) return;
    if (mod && !e.altKey && e.key.toLowerCase() === "b") { e.preventDefault(); wrapSelection(id, "**"); return; }
    if (mod && !e.altKey && e.key.toLowerCase() === "i") { e.preventDefault(); wrapSelection(id, "*"); return; }
    if (mod && !e.altKey && e.key.toLowerCase() === "u") { e.preventDefault(); wrapSelection(id, "<u>", "</u>"); return; }
    if (mod && !e.altKey && e.key.toLowerCase() === "e") { e.preventDefault(); wrapSelection(id, "`"); return; }
    if (mod && e.shiftKey && e.code === "KeyK") { e.preventDefault(); linkWrap(id); return; }
    if (mod && e.altKey && ["Digit1", "Digit2", "Digit3", "Digit4"].includes(e.code)) {
      e.preventDefault();
      turnInto(id, (["h1", "h2", "h3", "h4"] as BlockType[])[Number(e.code.slice(5)) - 1]);
      return;
    }
    if (mod && e.altKey && e.code === "KeyC") { e.preventDefault(); turnInto(id, "code"); return; }
    if (mod && e.altKey && e.code === "KeyT") { e.preventDefault(); turnInto(id, "todo"); return; }
    if (mod && e.altKey && e.code === "KeyQ") { e.preventDefault(); turnInto(id, "quote"); return; }
    if (mod && e.shiftKey && e.code === "Digit7") { e.preventDefault(); turnInto(id, "bullet"); return; }
    if (mod && e.shiftKey && e.code === "Digit8") { e.preventDefault(); turnInto(id, "numbered"); return; }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      // Empty todo/heading/list + Enter → back to paragraph (Notion-like exit).
      if (block.text === "" && block.type !== "paragraph" && block.type !== "code") {
        turnInto(id, "paragraph");
        return;
      }
      insertAfter(id, () => emptyBlock(block.type === "numbered" || block.type === "bullet" || block.type === "todo" ? block.type : "paragraph"));
    } else if (e.key === "Backspace" && block.text === "" && blocks.length > 1) {
      e.preventDefault();
      deleteBlock(id);
    } else if (e.key === "Backspace" && atStart && block.type !== "paragraph") {
      e.preventDefault();
      turnInto(id, "paragraph");
    } else if (e.key === "ArrowDown" && atEnd) {
      if (moveFocus(id, 1)) e.preventDefault();
    } else if (e.key === "ArrowUp" && atStart) {
      if (moveFocus(id, -1)) e.preventDefault();
    } else if (e.key === "Tab") {
      e.preventDefault();
      const lvl = Math.min(4, Math.max(0, (block.level ?? 0) + (e.shiftKey ? -1 : 1)));
      patchBlock(id, { level: lvl });
    } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && block.type === "todo") {
      e.preventDefault();
      patchBlock(id, { checked: !block.checked });
    }
  }, [blocks, blockSel, slash, sel, setSelectAll, commit, focusBlock, insertAfter, deleteBlock, turnInto, moveFocus, patchBlock, wrapSelection, linkWrap]);

  const handlePaste = useCallback((id: string, e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const raw = e.clipboardData.getData("text/plain");
    if (!raw) return;
    const text = raw.replace(/\r\n?/g, "\n");
    const block = blocks.find((b) => b.id === id);
    const isList = !!block && (block.type === "bullet" || block.type === "numbered" || block.type === "todo");

    // Structured paste: a full fenced code block becomes a code block.
    const fence = detectFencedCode(text);
    if (fence) {
      e.preventDefault();
      if (block && block.text.trim()) {
        insertAfter(id, () => ({ ...emptyBlock("code"), language: fence.language, wrap: fence.wrap, text: fence.code }));
      } else {
        morphBlock(id, "code", { seed: { language: fence.language, wrap: fence.wrap, text: fence.code }, focus: "start" });
      }
      return;
    }
    // Structured paste: Markdown table rows become a real table block.
    const table = extractHtmlTable(e.clipboardData.getData("text/html") || "") ?? detectTable(text);
    if (table) {
      e.preventDefault();
      if (block && block.text.trim()) {
        insertAfter(id, () => ({ ...emptyBlock("table"), text: "", table }));
      } else {
        morphBlock(id, "table", { seed: { text: "", table }, focus: "start" });
      }
      return;
    }
    // Bare URL: keep as inline bookmark link inside paragraphs, to-dos, and lists
    // so text can always be typed before/after and cursor navigation never breaks.
    const { mention, bookmark, suggest } = decorateUrlPaste(text, settings.smartUrl);
    const url = text.trim();
    if (bookmark) {
      e.preventDefault();
      const initialLabel = domainOf(url) || url;
      if (block && block.text.trim()) {
        insertAfter(id, () => ({ ...emptyBlock("bookmark"), text: initialLabel, url }));
      } else {
        morphBlock(id, "bookmark", { clearText: true, seed: { text: initialLabel, url }, focus: "start" });
      }
    } else if (mention) {
      e.preventDefault();
      const initialLabel = domainOf(url) || url;
      const mdLink = `[${initialLabel}](${url})`;
      patchBlock(id, { text: block && block.text.trim() ? `${block.text} ${mdLink}` : mdLink });
      void unfurlUrl(url).then((meta) => {
        if (!meta?.title) return;
        const niceTitle = flipSiteTitle(meta.title, meta.site || domainOf(url), url).replace(/[\[\]]/g, "");
        if (!niceTitle) return;
        setBlocks((prev) => {
          const next = prev.map((b) => {
            if (b.id !== id || !b.text.includes(mdLink)) return b;
            return { ...b, text: b.text.replace(mdLink, `[${niceTitle}](${url})`) };
          });
          snapRef.current = { title: snapRef.current.title, blocks: next };
          push(snapRef.current.title, next);
          return next;
        });
      });
    } else if (suggest) {
      setSuggestUrl({ blockId: id, url });
    }
  }, [blocks, morphBlock, patchBlock, settings.smartUrl]);

  // Content-first placeholders: the hint renders only on a completely fresh
  // page, or on the empty block being hovered/focused. Toggling the native
  // placeholder attribute never changes the single-line box, so no jumping.
  const isFresh =
    title.trim() === "" &&
    blocks.every((x) => x.text.trim() === "" && !x.url && x.type !== "table" && x.type !== "divider");
  const ph = (b: Block): string | undefined =>
    b.text === "" && ((isFresh && !focusedId && b.id === blocks[0]?.id) || focusedId === b.id)
      ? (PLACEHOLDER[b.type] ?? "")
      : undefined;
  const focusHandlers = (id: string) => ({
    onFocus: () => setFocusedId(id),
    onBlur: () => {
      setFocusedId((f) => (f === id ? null : f));
      // Heal cross-block mutations (multi-block delete/cut touches neighbors
      // whose own onInput never fired).
      const el = richRefs.current.get(id);
      if (el) patchBlock(id, { text: htmlToMarkdown(el.innerHTML) });
    },
  });

  const handleSelect = useCallback((id: string) => {
    const el = refs.current.get(id);
    if (!el) return;
    const s = el.selectionStart, e = el.selectionEnd;
    if (s === e || selectAll) {
      setSel((p) => (p?.blockId === id ? null : p));
      return;
    }
    const block = blocks.find((b) => b.id === id);
    if (!block || !TEXT_BLOCK_TYPES.has(block.type)) {
      setSel(null);
      return;
    }
    const m = lastMouse.current;
    const r = el.getBoundingClientRect();
    setSel({ blockId: id, start: s, end: e, x: m?.x ?? r.left + 120, y: m?.y ?? r.top });
  }, [blocks, selectAll]);

  function applyInline(blockId: string, kind: InlineKind, arg?: string) {
    // Rich surface: native ops keep WYSIWYG + selection alive.
    const el = richRefs.current.get(blockId);
    if (!el) return;
    el.focus();
    try {
      document.execCommand("styleWithCSS", false, "true");
    } catch {
      /* older engines ignore this; ops below still work */
    }
    if (kind === "clear") {
      unwrapRich(el, ["CODE"]);
      unwrapMathSpans(el);
      try {
        document.execCommand("removeFormat");
      } catch {
        /* noop */
      }
    } else if (kind === "bold") {
      try {
        document.execCommand("bold");
      } catch {
        /* noop */
      }
    } else if (kind === "italic") {
      try {
        document.execCommand("italic");
      } catch {
        /* noop */
      }
    } else if (kind === "underline") {
      try {
        document.execCommand("underline");
      } catch {
        /* noop */
      }
    } else if (kind === "strike") {
      try {
        document.execCommand("strikeThrough");
      } catch {
        /* noop */
      }
    } else if (kind === "code" || kind === "equation") {
      const t = window.getSelection()?.toString() ?? "";
      if (!t) return;
      const tag = kind === "code" ? `<code>${escapeHtml(t)}</code>` : `<span data-math="1">${escapeHtml(t)}</span>`;
      try {
        document.execCommand("insertHTML", false, tag);
      } catch {
        /* noop */
      }
    } else if (kind === "copy") {
      const s = window.getSelection();
      if (!s || s.rangeCount === 0) return;
      const anchorEl = s.anchorNode instanceof Element ? s.anchorNode : s.anchorNode?.parentElement;
      const existing = anchorEl?.closest?.("[data-copy='1']") as HTMLElement | null;
      if (existing && el.contains(existing)) {
        const plain = existing.querySelector("[data-copy-val]")?.textContent ?? existing.textContent ?? "";
        existing.replaceWith(document.createTextNode(plain));
        patchBlock(blockId, { text: htmlToMarkdown(el.innerHTML) });
        return;
      }
      const t = s.toString();
      if (!t) return;
      const tag = `<span data-copy="1" class="noto-copy-chip"><span data-copy-val="1">${escapeHtml(t)}</span><button type="button" data-copy-btn="1" contenteditable="false" title="Copy" aria-label="Copy">${COPY_ICON_SVG}</button></span>`;
      try {
        document.execCommand("insertHTML", false, tag);
      } catch {
        /* noop */
      }
    } else if (kind === "color" || kind === "bg") {
      // Unwrap existing color spans first so re-coloring never nests.
      const s = window.getSelection();
      if (!s || s.rangeCount === 0 || s.isCollapsed || !arg) return;
      const holder = document.createElement("div");
      holder.appendChild(s.getRangeAt(0).cloneContents());
      const clean = holder.innerHTML.replace(/<\/?span\b[^>]*>/gi, "");
      const prop = kind === "color" ? `color:${arg}` : `background:${arg}`;
      insertHtmlAtCaret(`<span style="${prop}">${clean}</span>`);
    } else {
      return;
    }
    patchBlock(blockId, { text: htmlToMarkdown(el.innerHTML) });
  }

  async function richLink(id: string) {
    const el = richRefs.current.get(id);
    if (!el) return;
    el.focus();
    let href = "";
    try {
      const clip = (await navigator.clipboard.readText()).trim();
      if (/^https?:\/\//i.test(clip)) href = clip;
    } catch {
      /* clipboard unavailable */
    }
    if (!href) {
      toast.info("Copy a URL first, then ⌘⇧K");
      return;
    }
    const t = window.getSelection()?.toString() || href;
    try {
      document.execCommand("insertHTML", false, `<a href="${escapeHtml(href)}">${escapeHtml(t)}</a>`);
    } catch {
      /* noop */
    }
    patchBlock(id, { text: htmlToMarkdown(el.innerHTML) });
  }

  // Global selection tracking: any collapse/move anywhere dismisses or moves
  // the format menu, so it can never go stale on another block's selection.
  useEffect(() => {
    const onSelChange = () => {
      if (blockSel) return;
      const selection = readEditorSelection(editorRef.current);
      setCellSel((cell) => cell?.el === selection?.host ? cell : null);
      const id = selection?.host.dataset.richBlock;
      if (!selection || !id) {
        setSel(null);
        return;
      }
      const rect = selection.range.getBoundingClientRect();
      setSel({ blockId: id, start: 0, end: 1, x: rect.right - 40, y: rect.bottom });
    };
    document.addEventListener("selectionchange", onSelChange);
    document.addEventListener("mouseup", onSelChange);
    return () => {
      document.removeEventListener("selectionchange", onSelChange);
      document.removeEventListener("mouseup", onSelChange);
    };
  }, [blockSel]);

  // Dismiss the format menu on any scroll (it is viewport-anchored).
  useEffect(() => {
    const onScroll = () => setSel(null);
    document.addEventListener("scroll", onScroll, true);
    return () => document.removeEventListener("scroll", onScroll, true);
  }, []);

  // Hit-test which block index corresponds to a viewport Y coordinate.
  const blockIndexAtY = useCallback((clientY: number): number => {
    const root = editorRef.current;
    if (!root) return 0;
    const els = Array.from(root.querySelectorAll<HTMLElement>("[data-block-idx]"));
    if (els.length === 0) return 0;
    for (let i = 0; i < els.length; i++) {
      const r = els[i].getBoundingClientRect();
      if (clientY <= r.bottom) return i;
    }
    return els.length - 1;
  }, []);

  // Cross-block mouse drag: dragging out of the starting block transitions
  // smoothly from intra-block text selection into multi-block range selection
  // spanning all block types (text, lists, tables, code, dividers, etc.).
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const d = dragRef.current;
      if (!d) return;
      if ((e.buttons & 1) === 0) {
        dragRef.current = null;
        return;
      }
      const curIdx = blockIndexAtY(e.clientY);
      if (!d.crossed) {
        if (curIdx === d.anchorIdx) return;
        d.crossed = true;
        window.getSelection()?.removeAllRanges();
        (document.activeElement as HTMLElement | null)?.blur?.();
        editorRef.current?.focus({ preventScroll: true });
        setSel(null);
        setBlockSel({ anchor: d.anchorIdx, focus: curIdx });
      } else {
        window.getSelection()?.removeAllRanges();
        setBlockSel((prev) => (prev && prev.focus === curIdx ? prev : { anchor: d.anchorIdx, focus: curIdx }));
      }
    };
    const onUp = () => {
      if (dragRef.current?.crossed) {
        justDraggedBlocks.current = true;
        setTimeout(() => { justDraggedBlocks.current = false; }, 0);
      }
      dragRef.current = null;
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [blockIndexAtY]);

  // Write plain text to clipboard reliably in both browser and macOS WKWebView.
  const writeClipboard = useCallback(async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      /* fallback below */
    }
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); } catch { /* noop */ }
    document.body.removeChild(ta);
  }, []);

  // Replace or delete the currently selected block range.
  const replaceSelectedBlocks = useCallback((replacement: Block[], focusPos: "start" | "end" = "end") => {
    if (!blockRange) return;
    const { start, end } = blockRange;
    const before = blocks.slice(0, start);
    const after = blocks.slice(end + 1);
    const next = [...before, ...replacement, ...after];
    const finalBlocks = next.length > 0 ? next : [emptyBlock()];
    commit(title, finalBlocks);
    setBlockSel(null);
    const targetIdx = replacement.length > 0
      ? Math.min(finalBlocks.length - 1, start + replacement.length - 1)
      : Math.max(0, Math.min(finalBlocks.length - 1, start - 1));
    const target = finalBlocks[targetIdx];
    if (target) focusBlock(target.id, focusPos);
  }, [blockRange, blocks, commit, focusBlock, title]);

  // Keyboard + clipboard actions for multi-block selection (copy, cut, paste,
  // delete, replace-by-typing, Shift+Arrow extend, Escape).
  useEffect(() => {
    if (!blockRange) return;
    const { start, end } = blockRange;
    const selectedMd = () => blocksToMarkdown("", blocks.slice(start, end + 1), false).trimEnd();
    const count = end - start + 1;

    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      if (e.key === "Escape") {
        e.preventDefault();
        setBlockSel(null);
        return;
      }
      if (mod && !e.shiftKey && !e.altKey && key === "a") {
        e.preventDefault();
        setBlockSel({ anchor: 0, focus: Math.max(0, blocks.length - 1) });
        return;
      }
      if (mod && !e.shiftKey && !e.altKey && key === "c") {
        e.preventDefault();
        void writeClipboard(selectedMd());
        return;
      }
      if (mod && !e.shiftKey && !e.altKey && key === "x") {
        e.preventDefault();
        void writeClipboard(selectedMd());
        replaceSelectedBlocks([], "end");
        return;
      }
      if (e.key === "Backspace" || e.key === "Delete") {
        e.preventDefault();
        replaceSelectedBlocks([], "end");
        return;
      }
      if (e.shiftKey && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
        e.preventDefault();
        const dir = e.key === "ArrowDown" ? 1 : -1;
        setBlockSel((prev) => prev
          ? { anchor: prev.anchor, focus: Math.max(0, Math.min(blocks.length - 1, prev.focus + dir)) }
          : null);
        return;
      }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const target = blocks[e.key === "ArrowDown" ? end : start];
        setBlockSel(null);
        if (target) focusBlock(target.id, e.key === "ArrowDown" ? "end" : "start");
        return;
      }
      if (e.key === "Enter" && !e.shiftKey && !mod) {
        e.preventDefault();
        replaceSelectedBlocks([emptyBlock()], "start");
        return;
      }
      if (e.key.length === 1 && !mod && !e.altKey) {
        e.preventDefault();
        replaceSelectedBlocks([{ ...emptyBlock("paragraph"), text: e.key }], "end");
      }
    };

    const onCopy = (e: ClipboardEvent) => {
      e.preventDefault();
      const md = selectedMd();
      if (e.clipboardData) e.clipboardData.setData("text/plain", md);
      else void writeClipboard(md);
    };
    const onCut = (e: ClipboardEvent) => {
      e.preventDefault();
      const md = selectedMd();
      if (e.clipboardData) e.clipboardData.setData("text/plain", md);
      else void writeClipboard(md);
      replaceSelectedBlocks([], "end");
    };
    const onPaste = (e: ClipboardEvent) => {
      const raw = e.clipboardData?.getData("text/plain") || "";
      if (!raw) return;
      e.preventDefault();
      const pasted = markdownToBlocks(raw.replace(/\r\n?/g, "\n"));
      replaceSelectedBlocks(pasted, "end");
    };

    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("copy", onCopy);
    document.addEventListener("cut", onCut);
    document.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("copy", onCopy);
      document.removeEventListener("cut", onCut);
      document.removeEventListener("paste", onPaste);
    };
  }, [blockRange, blocks, focusBlock, replaceSelectedBlocks, writeClipboard]);

  return (
    <div
      ref={editorRef}
      tabIndex={-1}
      className={editorLayoutClass(note.fullWidth, settings.editorWidth)}
      style={{ fontSize: settings.fontSize, lineHeight: settings.lineHeight }}
      onCompositionStart={() => {
        composingRef.current = true;
      }}
      onCompositionEnd={() => {
        composingRef.current = false;
        if (pendingAfterComposeRef.current) {
          pendingAfterComposeRef.current = false;
          push(snapRef.current.title, snapRef.current.blocks);
        }
      }}
      onClickCapture={(e) => {
        const btn = (e.target as HTMLElement | null)?.closest?.("[data-copy-btn]") as HTMLElement | null;
        if (!btn) return;
        e.preventDefault();
        e.stopPropagation();
        const val = btn.closest("[data-copy='1']")?.querySelector("[data-copy-val]")?.textContent ?? "";
        if (val) {
          void writeClipboard(val);
          btn.setAttribute("data-copied", "1");
          btn.innerHTML = CHECK_ICON_SVG;
          setTimeout(() => {
            btn.removeAttribute("data-copied");
            btn.innerHTML = COPY_ICON_SVG;
          }, 1500);
        }
      }}
      onKeyDown={(e) => {
        const mod = e.metaKey || e.ctrlKey;
        if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "a") {
          if (e.target === titleRef.current) return;
          e.preventDefault();
          window.getSelection()?.removeAllRanges();
          (document.activeElement as HTMLElement | null)?.blur?.();
          editorRef.current?.focus({ preventScroll: true });
          setSelectAll(true);
        }
      }}
      onMouseDown={(e) => {
        if ((e.target as HTMLElement | null)?.closest?.("[data-copy-btn]")) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        if (e.button !== 0) return;
        const t = e.target as HTMLElement | null;
        if (t?.closest("button, [role='menuitem'], [role='checkbox'], [role='option'], .slash-menu")) return;
        if (t === titleRef.current) {
          if (blockSel) setBlockSel(null);
          return;
        }
        const host = t?.closest<HTMLElement>("[data-block-idx]");
        const idx = host ? Number(host.dataset.blockIdx) : blockIndexAtY(e.clientY);
        if (e.shiftKey && blockSel) {
          e.preventDefault();
          setBlockSel({ anchor: blockSel.anchor, focus: idx });
          return;
        }
        if (blockSel) setBlockSel(null);
        if (blocks.length > 1) {
          dragRef.current = { anchorIdx: idx, crossed: false };
        }
      }}
      onMouseUp={(e) => {
        lastMouse.current = { x: e.clientX, y: e.clientY };
        if (e.detail >= 2) {
          const s = window.getSelection();
          if (s && s.rangeCount > 0 && !s.isCollapsed) {
            const range = s.getRangeAt(0);
            const startEl = range.startContainer.nodeType === Node.ELEMENT_NODE
              ? (range.startContainer as HTMLElement)
              : range.startContainer.parentElement;
            const endEl = range.endContainer.nodeType === Node.ELEMENT_NODE
              ? (range.endContainer as HTMLElement)
              : range.endContainer.parentElement;
            const startBlock = startEl?.closest<HTMLElement>("[data-rich-block]");
            const endBlock = endEl?.closest<HTMLElement>("[data-rich-block]");
            if (startBlock && startBlock !== endBlock) {
              const clamped = document.createRange();
              clamped.setStart(range.startContainer, range.startOffset);
              clamped.setEnd(startBlock, startBlock.childNodes.length);
              s.removeAllRanges();
              s.addRange(clamped);
            }
          }
        }
      }}
    >
      {findOpen && (
        <FindInNoteBar
          inputRef={findInputRef}
          query={findQ}
          replaceQuery={replaceQ}
          matchCount={findMatches.length}
          activeIndex={activeMatchIdx}
          locked={locked}
          replaceOpen={replaceOpen}
          translucent={settings.translucentSearch}
          onQueryChange={(v) => { setFindQ(v); setFindIdx(0); }}
          onReplaceQueryChange={setReplaceQ}
          onToggleReplace={() => setReplaceOpen((v) => !v)}
          onPrev={() => { setFindIdx((i) => i - 1); setFindNavSeq((n) => n + 1); }}
          onNext={() => { setFindIdx((i) => i + 1); setFindNavSeq((n) => n + 1); }}
          onReplaceOne={replaceOne}
          onReplaceAll={replaceAll}
          onClose={() => setFindOpen(false)}
        />
      )}
      <input
        ref={titleRef}
        value={title}
        readOnly={locked}
        spellCheck={settings.spellcheck}
        autoCorrect="off"
        autoCapitalize="off"
        autoComplete="off"
        onChange={(e) => commit(e.target.value, blocks)}
        onPaste={(e) => {
          if (locked) { e.preventDefault(); return; }
          const raw = e.clipboardData?.getData("text/plain") ?? "";
          const text = raw.replace(/\r\n?/g, "\n");
          if (!text.includes("\n")) return;
          e.preventDefault();
          const lines = text.split("\n");
          const firstIdx = lines.findIndex((l) => l.trim().length > 0);
          let nextTitle = title;
          let bodyText = text;
          if (!title.trim() && firstIdx >= 0 && /^#\s+/.test(lines[firstIdx].trim())) {
            nextTitle = lines[firstIdx].trim().replace(/^#\s+/, "").trim();
            bodyText = lines.slice(firstIdx + 1).join("\n");
          }
          const htmlClip = e.clipboardData?.getData("text/html") ?? "";
          const urlMode = settings.smartUrl === "bookmark"
            ? "bookmark"
            : settings.smartUrl === "mention" || settings.smartUrl === "link"
              ? "mention"
              : null;
          const parsed = enhancePastedBlocks(markdownToBlocks(bodyText), htmlClip, urlMode, domainOf);
          const bodyEmpty = blocks.length === 1 && blocks[0].type === "paragraph" && !blocks[0].text.trim() && !blocks[0].table;
          const nextBlocks = bodyEmpty ? parsed : [...parsed, ...blocks];
          commit(nextTitle, nextBlocks);
          const focusTarget = parsed[parsed.length - 1] ?? nextBlocks[0];
          if (focusTarget) requestAnimationFrame(() => focusBlock(focusTarget.id, "end"));
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "ArrowDown" && blocks[0]) {
            e.preventDefault();
            focusBlock(blocks[0].id, "start");
            return;
          }
          if (e.key === "Enter") {
            e.preventDefault();
            const first = blocks[0];
            if (!locked && (!first || first.type !== "paragraph" || first.text !== "")) {
              const blank = emptyBlock("paragraph");
              commit(title, [blank, ...blocks]);
              requestAnimationFrame(() => focusBlock(blank.id, "start"));
            } else if (first) {
              focusBlock(first.id, "start");
            }
          }
        }}
        placeholder="Untitled"
        style={{ fontSize: `${settings.titleFontSize ?? 32}px` }}
        className={cn(editorTitleClass, "placeholder:text-[var(--noto-text-tertiary)]/55")}
      />
      {blocks.map((b, idx) => {
        const isBlockSelected = !!blockRange && idx >= blockRange.start && idx <= blockRange.end;
        const isSelFirst = !!blockRange && idx === blockRange.start;
        const isSelLast = !!blockRange && idx === blockRange.end;
        return (
        <div
          key={b.id}
          data-block-id={b.id}
          data-block-idx={idx}
          className={cn(
            "group relative -mx-2 px-2 transition-colors",
            isBlockSelected && "bg-[var(--noto-selection)]",
          )}
          style={
            isBlockSelected
              ? {
                  borderTopLeftRadius: isSelFirst ? "var(--noto-selection-radius, 8px)" : undefined,
                  borderTopRightRadius: isSelFirst ? "var(--noto-selection-radius, 8px)" : undefined,
                  borderBottomLeftRadius: isSelLast ? "var(--noto-selection-radius, 8px)" : undefined,
                  borderBottomRightRadius: isSelLast ? "var(--noto-selection-radius, 8px)" : undefined,
                }
              : undefined
          }
          onMouseEnter={() => setHover(b.id)}
          onMouseLeave={() => setHover((h) => (h === b.id ? null : h))}
        >
          {/* Gutter controls — stay visible while this block's menu is open */}
          {!locked && (
          <div className={cn("absolute -left-11 top-1/2 -translate-y-1/2 flex items-center gap-0.5 transition-opacity", hover === b.id || blockMenuFor === b.id ? "opacity-100" : "opacity-0")}>
            <button
              type="button"
              className="rounded-full p-1 text-[var(--noto-text-tertiary)] hover:bg-[var(--noto-hover)] hover:text-[var(--noto-text)]"
              title="Add block below"
              onClick={() => insertAfter(b.id, () => emptyBlock())}
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
            <Menu forceOpen={blockMenuFor === b.id} onOpen={() => setBlockMenuFor(b.id)} onClose={() => setBlockMenuFor((c) => (c === b.id ? null : c))}>
              <Menu.Trigger>
                <button
                  type="button"
                  className="rounded-full p-1 text-[var(--noto-text-tertiary)] hover:bg-[var(--noto-hover)] hover:text-[var(--noto-text)]"
                  title="Block menu"
                >
                  <PiDotsSixVertical className="h-3.5 w-3.5" />
                </button>
              </Menu.Trigger>
              <Menu.Content align="start" minWidth={190} maxHeight={340}>
                <Menu.Sub>
                  <Menu.SubTrigger>Turn into</Menu.SubTrigger>
                  <Menu.SubContent minWidth={165}>
                    {(["paragraph", "h1", "h2", "h3", "bullet", "numbered", "todo", "quote", "callout", "code", "divider", "table"] as BlockType[]).map((t) => (
                      <Menu.Item key={t} onSelect={() => turnInto(b.id, t)}>
                        <span className="capitalize">{t === "paragraph" ? "Text" : t}</span>
                      </Menu.Item>
                    ))}
                  </Menu.SubContent>
                </Menu.Sub>
                <Menu.Separator />
                {b.type === "table" && (() => {
                  const tbl = b.table ?? { headers: ["Name", "Value"], rows: [["", ""]] };
                  return (
                    <>
                      <Menu.Item onSelect={() => patchBlock(b.id, { table: { headers: tbl.headers, rows: [...tbl.rows, tbl.headers.map(() => "")] } })}>
                        <span className="flex items-center gap-2"><Plus className="h-3.5 w-3.5" /> Add row</span>
                      </Menu.Item>
                      <Menu.Item onSelect={() => patchBlock(b.id, { table: { headers: [...tbl.headers, `Col ${tbl.headers.length + 1}`], rows: tbl.rows.map((r) => [...r, ""]) } })}>
                        <span className="flex items-center gap-2"><Plus className="h-3.5 w-3.5" /> Add column</span>
                      </Menu.Item>
                      {tbl.headers.length > 1 && (
                        <Menu.Item onSelect={() => patchBlock(b.id, { table: { headers: tbl.headers.slice(0, -1), rows: tbl.rows.map((r) => r.slice(0, -1)) } })}>
                          <span className="flex items-center gap-2"><Trash className="h-3.5 w-3.5" /> Delete last column</span>
                        </Menu.Item>
                      )}
                      <Menu.Separator />
                    </>
                  );
                })()}
                <Menu.Item onSelect={() => insertAfter(b.id, () => ({ ...emptyBlock(b.type), text: b.text, table: b.table, url: b.url }))}>
                  <span className="flex w-full items-center gap-2"><Copy className="h-3.5 w-3.5 shrink-0" /><span className="flex-1">Duplicate</span><span className="text-[10px] text-[var(--noto-text-tertiary)]">D</span></span>
                </Menu.Item>
                {b.type === "image" && b.url && (
                  <>
                    <Menu.Item onSelect={() => {
                      const src = b.url!;
                      void (async () => {
                        try {
                          const img = new Image();
                          img.crossOrigin = "anonymous";
                          await new Promise<void>((resolve, reject) => {
                            img.onload = () => resolve();
                            img.onerror = () => reject(new Error("load failed"));
                            img.src = src;
                          });
                          const canvas = document.createElement("canvas");
                          canvas.width = img.naturalWidth;
                          canvas.height = img.naturalHeight;
                          canvas.getContext("2d")?.drawImage(img, 0, 0);
                          const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/png"));
                          if (blob && typeof ClipboardItem !== "undefined") {
                            await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
                            toast("Copied image");
                            return;
                          }
                        } catch { /* fallback to URL copy */ }
                        await navigator.clipboard.writeText(src).catch(() => {});
                        toast("Copied image link");
                      })();
                    }}>
                      <span className="flex items-center gap-2"><ImageSquare className="h-3.5 w-3.5" /> Copy image</span>
                    </Menu.Item>
                    <Menu.Item onSelect={() => {
                      void navigator.clipboard.writeText(b.url!).then(() => toast("Copied image link")).catch(() => {});
                    }}>
                      <span className="flex items-center gap-2"><Link className="h-3.5 w-3.5" /> Copy image link</span>
                    </Menu.Item>
                  </>
                )}
                {TEXT_BLOCK_TYPES.has(b.type) && b.text.trim() !== "" && (
                  <Menu.Item onSelect={() => {
                    const has = b.text.includes("<copy>");
                    const nextText = has ? b.text.replace(/<\/?copy>/g, "") : `<copy>${b.text}</copy>`;
                    patchBlock(b.id, { text: nextText });
                    requestAnimationFrame(() => {
                      const el = richRefs.current.get(b.id);
                      if (el) el.innerHTML = renderInline(nextText);
                    });
                  }}>
                    <span className="flex items-center gap-2"><Copy className="h-3.5 w-3.5" /> {b.text.includes("<copy>") ? "Remove copyable" : "Make copyable"}</span>
                  </Menu.Item>
                )}
                <Menu.Item onSelect={() => {
                  const i = blocks.findIndex((x) => x.id === b.id);
                  if (i > 0) {
                    const next = [...blocks];
                    [next[i - 1], next[i]] = [next[i], next[i - 1]];
                    commit(title, next);
                  }
                }}>
                  <span className="flex w-full items-center gap-2"><ArrowUp className="h-3.5 w-3.5 shrink-0" /><span className="flex-1">Move up</span><span className="text-[10px] text-[var(--noto-text-tertiary)]">U</span></span>
                </Menu.Item>
                <Menu.Item onSelect={() => {
                  const i = blocks.findIndex((x) => x.id === b.id);
                  if (i < blocks.length - 1) {
                    const next = [...blocks];
                    [next[i + 1], next[i]] = [next[i], next[i + 1]];
                    commit(title, next);
                  }
                }}>
                  <span className="flex w-full items-center gap-2"><ArrowDown className="h-3.5 w-3.5 shrink-0" /><span className="flex-1">Move down</span><span className="text-[10px] text-[var(--noto-text-tertiary)]">J</span></span>
                </Menu.Item>
                <Menu.Separator />
                <Menu.Item className="text-red-500" onSelect={() => deleteBlock(b.id)}>
                  <span className="flex w-full items-center gap-2"><Trash className="h-3.5 w-3.5 shrink-0" /><span className="flex-1">Delete</span><span className="text-[10px] opacity-70">⌫</span></span>
                </Menu.Item>
              </Menu.Content>
            </Menu>
          </div>
          )}

          {/* Block body */}
          <div className={b.type === "quote" ? "py-0" : "py-[3px]"} style={b.level ? { paddingLeft: b.level * 24 } : undefined}>
            {(b.type === "paragraph" || b.type === "h1" || b.type === "h2" || b.type === "h3" ||
              b.type === "h4" || b.type === "h5" || b.type === "h6") && (
              <RichText
                blockId={b.id} text={b.text} hint={ph(b)}
                spellcheck={settings.spellcheck}
                readOnly={locked}
                registerRef={(el) => { if (el) richRefs.current.set(b.id, el); else richRefs.current.delete(b.id); }}
                onInput={() => handleRichInput(b.id)}
                onKeyDown={(e) => handleRichKey(b.id, e)}
                onPaste={(e) => handleRichPaste(b.id, e)}
                {...focusHandlers(b.id)}
                onClickLink={handleRichLinkClick}
                resolveNoteLink={resolveNoteLink}
                className={HEADING_CLS[b.type]}
              />
            )}
            {(b.type === "bullet" || b.type === "numbered") && (() => {
              const lvl = b.level ?? 0;
              let num = 1;
              if (b.type === "numbered") {
                for (let j = idx - 1; j >= 0; j--) {
                  const prev = blocks[j];
                  if ((prev.level ?? 0) < lvl) break;
                  if ((prev.level ?? 0) === lvl) {
                    if (prev.type === "numbered") num++;
                    else break;
                  }
                }
              }
              const styleKey = settings.bulletStyle ?? "dot";
              const glyphs = resolveBulletGlyphs(styleKey);
              const bulletChar = glyphs[lvl % 3];
              const isSmallBullet = styleKey === "heart" || styleKey === "diamond";
              const isRingBullet = styleKey === "ring";
              const isCustomEmoji = !(styleKey in BULLET_GLYPHS);
              const bulletSizeClass = isCustomEmoji
                ? "text-[0.88em] leading-[1.45]"
                : isRingBullet
                  ? "text-[0.78em] leading-[1.8]"
                  : isSmallBullet
                    ? "text-[0.9em] leading-[1.55]"
                    : "text-[1.35em] leading-[1.05]";
              const listGapPx = settings.bulletGap ?? 12;
              return (
                <div className="flex" style={{ gap: `${listGapPx}px` }}>
                  {b.type === "bullet" && !locked && onBulletStyle ? (
                    <button
                      type="button"
                      tabIndex={-1}
                      aria-label="Change bullet icon"
                      title="Change bullet icon"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={(e) => {
                        const rect = e.currentTarget.getBoundingClientRect();
                        setBulletPick((cur) => cur ? null : { x: rect.left, y: rect.bottom + 6 });
                      }}
                      className={cn(
                        "w-5 shrink-0 cursor-pointer select-none rounded text-right text-muted-foreground transition-colors hover:bg-[var(--noto-hover)] hover:text-[var(--noto-text)]",
                        bulletSizeClass,
                      )}
                    >
                      {bulletChar}
                    </button>
                  ) : (
                    <span
                      className={cn(
                        "w-5 shrink-0 select-none text-right text-muted-foreground",
                        b.type === "bullet" ? bulletSizeClass : "mt-[1px]",
                      )}
                    >
                      {b.type === "bullet" ? bulletChar : `${num}.`}
                    </span>
                  )}
                  <RichText
                    blockId={b.id} text={b.text} hint={ph(b)} spellcheck={settings.spellcheck}
                    readOnly={locked}
                    registerRef={(el) => { if (el) richRefs.current.set(b.id, el); else richRefs.current.delete(b.id); }}
                    onInput={() => handleRichInput(b.id)}
                    onKeyDown={(e) => handleRichKey(b.id, e)} onPaste={(e) => handleRichPaste(b.id, e)}
                    {...focusHandlers(b.id)}
                    onClickLink={handleRichLinkClick}
                    resolveNoteLink={resolveNoteLink}
                  />
                </div>
              );
            })()}
            {b.type === "todo" && (
              <div className="flex items-start gap-2">
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={!!b.checked}
                  aria-label={b.checked ? "Mark todo incomplete" : "Mark todo complete"}
                  disabled={locked}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => patchBlock(b.id, { checked: !b.checked })}
                  className={cn(
                    "mt-[0.28em] flex h-[15px] w-[15px] shrink-0 cursor-pointer items-center justify-center rounded-[4px] border transition-colors disabled:cursor-default disabled:opacity-60",
                    b.checked
                      ? "border-[var(--noto-text)] bg-[var(--noto-text)] text-[var(--noto-bg)]"
                      : "border-[var(--noto-border-strong)] bg-transparent hover:border-[var(--noto-text-secondary)]",
                  )}
                >
                  {b.checked && <Check className="h-[10px] w-[10px]" />}
                </button>
                <RichText
                  blockId={b.id} text={b.text} hint={ph(b)} spellcheck={settings.spellcheck}
                  readOnly={locked}
                  registerRef={(el) => { if (el) richRefs.current.set(b.id, el); else richRefs.current.delete(b.id); }}
                  onInput={() => handleRichInput(b.id)}
                  onKeyDown={(e) => handleRichKey(b.id, e)} onPaste={(e) => handleRichPaste(b.id, e)}
                  {...focusHandlers(b.id)}
                  onClickLink={handleRichLinkClick}
                  resolveNoteLink={resolveNoteLink}
                  className={cn(b.checked && "text-[var(--noto-text-tertiary)] line-through")} />
              </div>
            )}
            {b.type === "quote" && (
              <div className="border-l-2 border-[var(--noto-border-strong)] py-[3px] pl-3.5">
                <RichText
                  blockId={b.id} text={b.text} hint={ph(b)} spellcheck={settings.spellcheck}
                  readOnly={locked}
                  registerRef={(el) => { if (el) richRefs.current.set(b.id, el); else richRefs.current.delete(b.id); }}
                  onInput={() => handleRichInput(b.id)}
                  onKeyDown={(e) => handleRichKey(b.id, e)} onPaste={(e) => handleRichPaste(b.id, e)}
                  {...focusHandlers(b.id)}
                  onClickLink={handleRichLinkClick}
                  resolveNoteLink={resolveNoteLink}
                  className="italic text-[var(--noto-text-secondary)]" />
              </div>
            )}
            {b.type === "callout" && (
              <div className="rounded-xl border noto-border bg-[var(--noto-hover)] px-4 py-3">
                <RichText
                  blockId={b.id} text={b.text} hint={ph(b)} spellcheck={settings.spellcheck}
                  readOnly={locked}
                  registerRef={(el) => { if (el) richRefs.current.set(b.id, el); else richRefs.current.delete(b.id); }}
                  onInput={() => handleRichInput(b.id)}
                  onKeyDown={(e) => handleRichKey(b.id, e)} onPaste={(e) => handleRichPaste(b.id, e)}
                  {...focusHandlers(b.id)}
                  onClickLink={handleRichLinkClick}
                  resolveNoteLink={resolveNoteLink}
                />
              </div>
            )}
            {b.type === "divider" && (
              <div className="relative flex items-center py-3">
                <div className="h-px w-full bg-[var(--noto-border)]" />
                <button
                  type="button"
                  className="absolute left-1/2 hidden -translate-x-1/2 rounded bg-[var(--noto-bg)] p-1 text-[var(--noto-text-tertiary)] hover:bg-[var(--noto-hover)] group-hover:inline-flex"
                  onClick={() => turnInto(b.id, "paragraph")}
                  title="Turn into text"
                >
                  <Plus className="h-3 w-3" />
                </button>
              </div>
            )}
            {b.type === "code" && (
              <CodeBlock block={b} locked={locked} onUnlock={onUnlockNote} showNumbers={settings.showLineNumbers} defaultSize={settings.codeFontSize} defaultHeight={settings.codeBlockHeight ?? 0} hint={ph(b)} {...focusHandlers(b.id)} onPatch={(p) => patchBlock(b.id, p)} registerRef={(el) => { if (el) refs.current.set(b.id, el); else refs.current.delete(b.id); }} onDelete={() => deleteBlock(b.id)} />
            )}
            {b.type === "html" && (
              <div className="overflow-hidden rounded-xl border noto-border">
                <div className="border-b noto-border bg-[var(--noto-hover)] px-3 py-1.5 text-[11px] font-medium text-[var(--noto-text-secondary)]">HTML preview</div>
                <AutoText value={b.text} mono spellcheck={false} onChange={(v) => patchBlock(b.id, { text: v })}
                  onKeyDown={(e) => handleKey(b.id, e)} className="px-3 py-2" />
                <iframe title="html-preview" sandbox="" srcDoc={b.text}
                  className="min-h-[80px] w-full border-t noto-border bg-white" />
              </div>
            )}
            {b.type === "table" && <TableBlock block={b} locked={locked} onPatch={(p) => patchBlock(b.id, p)} onCellSelect={setCellSel} />}
            {b.type === "bookmark" && (
              <BookmarkCard
                block={b}
                fallbackIcon={settings.linkIcon}
                locked={locked}
                onPatch={(p) => patchBlock(b.id, p)}
                onConvertToMention={locked ? undefined : () => {
                  const u = b.url ?? "";
                  const label = (b.text || domainOf(u) || u).replace(/[\[\]]/g, "");
                  morphBlock(b.id, "paragraph", { clearText: true, seed: { text: `[${label}](${u}) `, url: undefined }, focus: "end" });
                }}
                onDelete={locked ? undefined : () => deleteBlock(b.id)}
              />
            )}
            {b.type === "image" && (
              b.url ? (
                <div className="overflow-hidden rounded-xl">
                  <img src={b.url} alt={b.text} loading="lazy" decoding="async" className="max-h-[480px] w-full object-contain" />
                </div>
              ) : (
                <div className="overflow-hidden rounded-xl border noto-border">
                  <input value={b.url ?? ""} onChange={(e) => patchBlock(b.id, { url: e.target.value })}
                    placeholder="Paste image URL…"
                    className="w-full border-b noto-border bg-[var(--noto-hover)] px-3 py-1.5 text-xs outline-none" />
                  <div className="flex items-center justify-center gap-2 py-8 text-sm text-[var(--noto-text-tertiary)]">
                    <ImageSquare className="h-4 w-4" /> Add an image URL above
                  </div>
                </div>
              )
            )}
            {/* Links now render inline in the rich surface itself. */}
          </div>

          {/* Slash popup — opens upward when the block sits near the viewport bottom */}
          {slash?.blockId === b.id && (() => {
            const rect = refs.current.get(b.id)?.getBoundingClientRect();
            const openUp = rect ? window.innerHeight - rect.bottom < 380 : false;
            return (
              <div className={cn("absolute left-0 z-30", openUp ? "bottom-full mb-1" : "top-full mt-1")}>
                <SlashMenu query={slash.query} onPick={(i) => applySlash(b.id, i)} onClose={() => setSlash(null)} />
              </div>
            );
          })()}
          {linkPicker?.blockId === b.id && (() => {
            const rect = richRefs.current.get(b.id)?.getBoundingClientRect();
            const openUp = rect ? window.innerHeight - rect.bottom < 280 : false;
            return (
              <div className={cn("absolute left-0 z-30", openUp ? "bottom-full mb-1" : "top-full mt-1")}>
                <NoteLinkMenu
                  query={linkPicker.query}
                  defaultIcon={settings.noteIcon}
                  withInput={linkPicker.withInput}
                  onQuery={(q) => setLinkPicker((cur) => cur ? { ...cur, query: q } : null)}
                  notes={(notes ?? []).filter((n) => !n.deletedAt && n.id !== note.id)}
                  onPick={(target) => insertNoteLink(b.id, target)}
                  onCreateNew={onCreateChild ? () => {
                    const childTitle = linkPicker.query.trim();
                    const childId = onCreateChild(note.id, childTitle, false);
                    insertNoteLink(b.id, { id: childId, title: childTitle || "Untitled" }, true);
                    onOpenNote?.(childId);
                  } : undefined}
                  onClose={() => { setLinkPicker(null); focusBlock(b.id, "end"); }}
                />
              </div>
            );
          })()}
          {/* Smart-URL suggestion */}
          {suggestUrl?.blockId === b.id && (
            <div className="mt-1.5 flex items-center gap-2 rounded-xl border noto-border bg-[var(--noto-hover)] px-3 py-2 text-xs">
              <Link className="h-3.5 w-3.5 text-[var(--noto-text-secondary)]" />
              <span className="flex-1 truncate">Convert <strong>{domainOf(suggestUrl.url)}</strong>?</span>
              <Button color="secondary" variant="soft" size="2xs" pill={false}
                onClick={() => {
                  const u = suggestUrl.url;
                  const label = domainOf(u) || u;
                  const md = `[${label}](${u})`;
                  const curText = b.text;
                  const fullLink = `[${u}](${u})`;
                  const nextText = curText.includes(fullLink)
                    ? curText.replace(fullLink, md)
                    : curText.includes(u)
                      ? curText.replace(u, md)
                      : (curText.trim() ? `${curText} ${md}` : md);
                  patchBlock(b.id, { text: nextText });
                  const el = richRefs.current.get(b.id);
                  if (el) el.innerHTML = renderInline(nextText);
                  void unfurlUrl(u).then((meta) => {
                    if (!meta?.title) return;
                    const nice = flipSiteTitle(meta.title, meta.site || label, u).replace(/[\[\]]/g, "");
                    if (!nice) return;
                    const liveEl = richRefs.current.get(b.id);
                    if (liveEl) {
                      liveEl.querySelectorAll<HTMLAnchorElement>("a[href]").forEach((a) => {
                        if (a.getAttribute("href") !== u) return;
                        const mount = a.querySelector<HTMLElement>("i[data-ext-link-icon]");
                        Array.from(a.childNodes).forEach((node) => {
                          if (node !== mount) node.remove();
                        });
                        a.appendChild(document.createTextNode(nice));
                      });
                      patchBlock(b.id, { text: htmlToMarkdown(liveEl.innerHTML) });
                    } else {
                      setBlocks((prev) => {
                        const updated = prev.map((blk) => {
                          if (blk.id !== b.id) return blk;
                          if (!blk.text.includes(md)) return blk;
                          return { ...blk, text: blk.text.replace(md, `[${nice}](${u})`) };
                        });
                        snapRef.current = { title: snapRef.current.title, blocks: updated };
                        push(snapRef.current.title, updated);
                        return updated;
                      });
                    }
                  });
                  setSuggestUrl(null);
                }}>
                Mention
              </Button>
              <Button color="secondary" variant="soft" size="2xs" pill={false}
                onClick={() => {
                  const u = suggestUrl.url;
                  morphBlock(b.id, "bookmark", { clearText: true, seed: { text: domainOf(u), url: u }, focus: "start" });
                  setSuggestUrl(null);
                }}>
                Bookmark
              </Button>
              <Button color="secondary" variant="ghost" size="2xs" pill={false} onClick={() => setSuggestUrl(null)}>Keep link</Button>
            </div>
          )}
        </div>
        );
      })}
      {cellSel && !sel && !blockSel && (
        <FormatMenu
          x={cellSel.x} y={cellSel.y} blockType="paragraph"
          onUnlock={locked ? unlockSelection : undefined}
          onAction={(kind, arg) => {
            const s = window.getSelection();
            if (!s || s.rangeCount === 0) return;
            if (kind === "clear") {
              document.execCommand("removeFormat");
              const anchorEl = s.anchorNode instanceof Element ? s.anchorNode : s.anchorNode?.parentElement;
              const existing = anchorEl?.closest?.("[data-copy='1']") as HTMLElement | null;
              if (existing && cellSel.el.contains(existing)) {
                const plain = existing.querySelector("[data-copy-val]")?.textContent ?? existing.textContent ?? "";
                existing.replaceWith(document.createTextNode(plain));
              }
              cellSel.onSync();
              setCellSel(null);
              return;
            }
            if (kind === "copy") {
              const anchorEl = s.anchorNode instanceof Element ? s.anchorNode : s.anchorNode?.parentElement;
              const existing = anchorEl?.closest?.("[data-copy='1']") as HTMLElement | null;
              if (existing && cellSel.el.contains(existing)) {
                const plain = existing.querySelector("[data-copy-val]")?.textContent ?? existing.textContent ?? "";
                existing.replaceWith(document.createTextNode(plain));
              } else {
                const t = s.toString();
                if (!t) return;
                const tag = `<span data-copy="1" class="noto-copy-chip"><span data-copy-val="1">${escapeHtml(t)}</span><button type="button" data-copy-btn="1" contenteditable="false" title="Copy" aria-label="Copy">${COPY_ICON_SVG}</button></span>`;
                document.execCommand("insertHTML", false, tag);
              }
              cellSel.onSync();
              setCellSel(null);
              return;
            }
            if (kind === "bold") document.execCommand("bold");
            else if (kind === "italic") document.execCommand("italic");
            else if (kind === "underline") document.execCommand("underline");
            else if (kind === "strike") document.execCommand("strikeThrough");
            else if (kind === "code") {
              const t = s.toString();
              if (t) document.execCommand("insertHTML", false, `<code>${escapeHtml(t)}</code>`);
            } else if ((kind === "color" || kind === "bg") && arg) {
              const prop = kind === "color" ? `color:${arg}` : `background:${arg}`;
              const t = s.toString();
              if (t) document.execCommand("insertHTML", false, `<span style="${prop}">${escapeHtml(t)}</span>`);
            }
            cellSel.onSync();
          }}
          onTurnInto={() => {}}
        />
      )}
      {sel && !blockSel && (() => {
        const b = blocks.find((x) => x.id === sel.blockId);
        if (!b || !TEXT_BLOCK_TYPES.has(b.type)) return null;
        return (
          <FormatMenu
            x={sel.x} y={sel.y} blockType={b.type}
            onUnlock={locked ? unlockSelection : undefined}
            onAction={(kind, arg) => applyInline(sel.blockId, kind, arg)}
            onTurnInto={(t) => morphBlock(sel.blockId, t)}
          />
        );
      })()}
      {blockRange && (() => {
        const first = blocks[blockRange.start];
        const lastEl = editorRef.current?.querySelector<HTMLElement>(`[data-block-idx="${blockRange.end}"]`);
        if (!first || !lastEl) return null;
        const r = lastEl.getBoundingClientRect();
        const x = r.left + Math.min(r.width / 2, 160);
        const y = r.bottom;
        return (
          <FormatMenu
            x={x}
            y={y}
            blockType={first.type}
            onUnlock={locked ? unlockSelection : undefined}
            onAction={(kind, arg) => {
              const next = blocks.map((b, i) => {
                if (i < blockRange.start || i > blockRange.end) return b;
                if (!TEXT_BLOCK_TYPES.has(b.type) || !b.text) return b;
                if (kind === "clear") {
                  return { ...b, text: clearInline(b.text, 0, b.text.length).text };
                }
                const pair = inlineWrap(kind, arg);
                if (!pair) return b;
                const res = toggleWrap(b.text, 0, b.text.length, pair[0], pair[1]);
                return { ...b, text: res.text };
              });
              commit(title, next);
            }}
            onTurnInto={(t) => {
              const next = blocks.map((b, i) => {
                if (i < blockRange.start || i > blockRange.end) return b;
                return {
                  ...b,
                  type: t,
                  checked: t === "todo" ? (b.checked ?? false) : b.checked,
                  language: t === "code" ? (b.language ?? "text") : b.language,
                };
              });
              commit(title, next);
            }}
          />
        );
      })()}
      {!locked && settings.showAddBlock && (
        <div className="mt-4 flex items-center">
          <Button
            color="secondary"
            variant="ghost"
            size="sm"
            pill={false}
            onClick={() => insertAfter(blocks[blocks.length - 1]?.id ?? "", () => emptyBlock())}
          >
            <Plus className="h-4 w-4" />
            <span>Add block</span>
          </Button>
        </div>
      )}
      {/*
       * Trailing dead zone: the remaining page height is clickable writing
       * space. Guards: left button only, no modifiers (selection/shortcut
       * clicks pass through), drags (text-selection gestures) are ignored via
       * the movement threshold, and a first click while the whole page is
       * selected only clears the selection instead of appending.
       */}
      <div
        className="min-h-[38vh] cursor-text"
        onMouseDown={(e) => {
          if (e.button !== 0 || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
          deadDown.current = { x: e.clientX, y: e.clientY, hadSelection: !!blockSel };
        }}
        onClick={(e) => {
          const d = deadDown.current;
          deadDown.current = null;
          if (locked || !d || d.hadSelection || justDraggedBlocks.current) return;
          if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5) return;
          appendAtEnd();
        }}
      />
      {mentionHover && !locked && (
        <MentionPopover
          anchorRect={mentionHover.rect}
          url={mentionHover.url}
          title={mentionHover.title}
          onMouseEnter={cancelMentionClose}
          onMouseLeave={scheduleMentionClose}
          onClose={() => setMentionHover(null)}
          onEdit={(nextTitle, nextUrl) => {
            const { blockId, url: oldUrl } = mentionHover;
            const cur = snapRef.current.blocks.find((blk) => blk.id === blockId);
            if (!cur) return;
            const escaped = oldUrl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            const nextText = cur.text.replace(new RegExp(`\\[[^\\]]*\\]\\(${escaped}\\)`), `[${nextTitle.replace(/[\[\]]/g, "")}](${nextUrl})`);
            patchBlock(blockId, { text: nextText });
            const el = richRefs.current.get(blockId);
            if (el) el.innerHTML = renderInline(nextText);
          }}
          onConvertToBookmark={() => {
            const { blockId, url: targetUrl, title: targetTitle } = mentionHover;
            const cur = snapRef.current.blocks.find((blk) => blk.id === blockId);
            if (!cur) return;
            const escaped = targetUrl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            const remaining = cur.text
              .replace(new RegExp(`\\[[^\\]]*\\]\\(${escaped}\\)`), "")
              .replace(new RegExp(escaped), "")
              .trim();
            if (!remaining) {
              morphBlock(blockId, "bookmark", { clearText: true, seed: { text: targetTitle || domainOf(targetUrl), url: targetUrl }, focus: "start" });
            } else {
              patchBlock(blockId, { text: remaining });
              const el = richRefs.current.get(blockId);
              if (el) el.innerHTML = renderInline(remaining);
              insertAfter(blockId, () => ({ ...emptyBlock("bookmark"), text: targetTitle || domainOf(targetUrl), url: targetUrl }));
            }
          }}
          onRemoveLink={() => {
            const { blockId, url: targetUrl } = mentionHover;
            const cur = snapRef.current.blocks.find((blk) => blk.id === blockId);
            if (!cur) return;
            const escaped = targetUrl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            const nextText = cur.text
              .replace(new RegExp(`\\[([^\\]]*)\\]\\(${escaped}\\)`, "g"), "$1")
              .replace(new RegExp(escaped, "g"), "")
              .replace(/\s{2,}/g, " ")
              .trim();
            patchBlock(blockId, { text: nextText });
            const el = richRefs.current.get(blockId);
            if (el) el.innerHTML = renderInline(nextText);
          }}
        />
      )}
      {bulletPick && onBulletStyle && (
        <>
          <div className="fixed inset-0 z-40" onMouseDown={() => setBulletPick(null)} />
          <div
            role="menu"
            aria-label="Choose bullet icon"
            onKeyDown={(e) => { if (e.key === "Escape") setBulletPick(null); }}
            className="fixed z-50 flex items-center gap-0.5 rounded-full border border-[var(--noto-border-strong)] bg-[var(--noto-elevated)] p-1 shadow-[var(--noto-shadow-menu)]"
            style={{
              left: Math.min(Math.max(8, bulletPick.x - 8), window.innerWidth - 340),
              top: Math.min(bulletPick.y, window.innerHeight - 48),
            }}
          >
            {(Object.keys(BULLET_GLYPHS) as BulletStyle[]).map((style) => {
              const active = (settings.bulletStyle ?? "dot") === style;
              const isCompact = style === "heart" || style === "diamond" || style === "ring";
              return (
                <button
                  key={style}
                  type="button"
                  role="menuitemradio"
                  aria-checked={active}
                  title={style[0].toUpperCase() + style.slice(1)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    onBulletStyle(style);
                    setBulletPick(null);
                  }}
                  className={cn(
                    "flex h-7 w-7 cursor-pointer items-center justify-center rounded-full transition-colors",
                    isCompact ? (style === "ring" ? "text-[10px]" : "text-[10.5px]") : "text-[14px]",
                    active
                      ? "bg-[var(--noto-active)] text-[var(--noto-text)]"
                      : "text-[var(--noto-text-secondary)] hover:bg-[var(--noto-hover)] hover:text-[var(--noto-text)]",
                  )}
                >
                  {BULLET_GLYPHS[style][0]}
                </button>
              );
            })}
            <input
              value={bulletEmojiDraft}
              onChange={(e) => setBulletEmojiDraft(e.target.value)}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Enter" && bulletEmojiDraft.trim()) {
                  onBulletStyle(Array.from(bulletEmojiDraft.trim())[0]);
                  setBulletEmojiDraft("");
                  setBulletPick(null);
                } else if (e.key === "Escape") {
                  setBulletPick(null);
                }
              }}
              placeholder="😀"
              aria-label="Custom bullet emoji"
              className="ml-0.5 h-7 w-10 rounded-full bg-[var(--noto-hover)] text-center text-[13px] text-[var(--noto-text)] outline-none placeholder:opacity-60"
            />
          </div>
        </>
      )}
    </div>
  );
}

export { SLASH_ITEMS };
