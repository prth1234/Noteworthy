import { createPortal } from "preact/compat";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import {
  BARE_URL_RE, blocksToMarkdown, CHECK_ICON_SVG, codeListKey, COPY_ICON_SVG, detectFencedCode, detectTable, domainOf, emptyBlock,
  enhancePastedBlocks, extractHtmlTable, htmlToInline, inlineToHtml, markdownShortcut, markdownToBlocks, uid,
  type Block, type BlockType, type Note,
} from "./lib/blocks";
import { IconCheck, IconCopy, IconDots, IconDotsSixVertical, IconLock, IconPlus, IconTrash } from "./icons";

import { preserveEditorSelection, readEditorSelection } from "../../src/lib/editorSelection";
import { BULLET_GLYPHS, type BulletStyle } from "../../src/lib/types";
import { noteLinkIcon } from "./lib/noteLinkIcon";

const INLINE_BOOKMARK_SELECTOR = 'a[href^="http"]:not([data-note-link])';

/**
 * If the collapsed caret sits at the end of an inline bookmark (inside the
 * link label or immediately after it, allowing only non-breaking/zero-width
 * spacing), return that link so Backspace can arm it for two-step deletion.
 */
function inlineBookmarkAtCaretEnd(el: HTMLElement): HTMLAnchorElement | null {
  const s = window.getSelection();
  if (!s || s.rangeCount === 0 || !s.isCollapsed) return null;
  const caret = s.getRangeAt(0);
  if (!el.contains(caret.startContainer)) return null;
  let match: HTMLAnchorElement | null = null;
  el.querySelectorAll<HTMLAnchorElement>(INLINE_BOOKMARK_SELECTOR).forEach((link) => {
    if (link.contains(caret.startContainer)) {
      const tail = document.createRange();
      try {
        tail.setStart(caret.startContainer, caret.startOffset);
        tail.setEnd(link, link.childNodes.length);
      } catch {
        return;
      }
      if (/^[\u00A0\u200B]*$/.test(tail.toString())) match = link;
      return;
    }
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

function PageIcon({ id, fallback }: { id?: string | null; fallback: string }) {
  const icon = noteLinkIcon(id, fallback);
  if (icon.image) return <img class="page-icon" src={icon.image} alt="" loading="lazy" decoding="async" />;
  if (icon.glyph) return <span class="page-icon" aria-hidden="true">{icon.glyph}</span>;
  return <span class="page-icon preset" aria-hidden="true" style={{ mask: icon.mask + " center / contain no-repeat", WebkitMask: icon.mask + " center / contain no-repeat" }} />;
}

const LANGS = ["text", "typescript", "javascript", "python", "bash", "json", "sql", "html", "css", "go", "rust", "docker", "markdown"];
const HEIGHTS = [0, 120, 180, 260, 380, 520];

const SLASH: { id: BlockType | "page"; label: string; hint: string; kw?: string }[] = [
  { id: "paragraph", label: "Text", hint: "", kw: "p plain" },
  { id: "page", label: "Page", hint: "[[", kw: "page subpage child note link" },
  { id: "h1", label: "Heading 1", hint: "#", kw: "h1 title" },
  { id: "h2", label: "Heading 2", hint: "##", kw: "h2 subtitle" },
  { id: "h3", label: "Heading 3", hint: "###", kw: "h3" },
  { id: "h4", label: "Heading 4", hint: "####", kw: "h4" },
  { id: "bullet", label: "Bulleted list", hint: "-", kw: "ul list" },
  { id: "numbered", label: "Numbered list", hint: "1.", kw: "ol ordered" },
  { id: "todo", label: "To-do", hint: "[]", kw: "task check" },
  { id: "quote", label: "Quote", hint: ">", kw: "cite" },
  { id: "callout", label: "Callout", hint: "!", kw: "note info" },
  { id: "code", label: "Code", hint: "```", kw: "cb pre snippet" },
  { id: "table", label: "Table", hint: "|", kw: "grid" },
  { id: "image", label: "Image", hint: "img", kw: "photo pic" },
  { id: "divider", label: "Divider", hint: "---", kw: "hr line" },
];

function Rich({
  blockId, text, hint, cls, readOnly, regRef, onInput, onKeyDown, onPaste, resolveNoteLink,
}: {
  blockId: string;
  text: string;
  hint?: string;
  cls?: string;
  readOnly?: boolean;
  regRef: (el: HTMLDivElement | null) => void;
  onInput: () => void;
  onKeyDown: (e: KeyboardEvent) => void;
  onPaste: (e: ClipboardEvent) => void;
  resolveNoteLink?: (id: string) => { title: string; icon?: string | null; fallback: string };
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const lastText = useRef<string | null>(null);
  const [icons, setIcons] = useState<{ mount: HTMLElement; icon?: string | null; fallback: string }[]>([]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!(document.activeElement === el && lastText.current !== null) && lastText.current !== text) {
      el.innerHTML = inlineToHtml(text);
      lastText.current = text;
    }
    const nextIcons: typeof icons = [];
    el.querySelectorAll<HTMLAnchorElement>("a[data-note-link]").forEach((link) => {
      const target = resolveNoteLink?.(link.dataset.noteLink ?? "");
      if (!target) return;
      let mount = link.querySelector<HTMLElement>("i[data-note-link-icon]");
      const label = (link.textContent ?? "").slice(mount?.textContent?.length ?? 0);
      if (document.activeElement !== el && target.title.trim() && (label === "Untitled" || !label)) {
        link.textContent = target.title.trim();
        mount = null;
      }
      if (!mount) {
        mount = document.createElement("i");
        mount.setAttribute("data-note-link-icon", "");
        mount.setAttribute("contenteditable", "false");
        mount.setAttribute("aria-hidden", "true");
        link.prepend(mount);
      }
      nextIcons.push({ mount, icon: target.icon, fallback: target.fallback });
    });
    setIcons(nextIcons);
  }, [text, resolveNoteLink]);

  return (
    <>
    <div
      ref={(el) => { ref.current = el; regRef(el); }}
      data-rich={blockId}
      data-ph={hint}
      contentEditable={!readOnly}
      class={`rich ${cls ?? ""}`}
      onInput={() => {
        const el = ref.current;
        if (el) lastText.current = htmlToInline(el.innerHTML);
        onInput();
      }}
      onKeyDown={onKeyDown}
      onPaste={onPaste}
    />
    {icons.map(({ mount, icon, fallback }) => createPortal(<PageIcon id={icon} fallback={fallback} />, mount))}
    </>
  );
}

function CodeBlock({
  block, locked, onUnlock, onPatch, onDelete, regRef,
}: {
  block: Block;
  locked: boolean;
  onUnlock: () => void;
  onPatch: (p: Partial<Block>) => void;
  onDelete: () => void;
  regRef: (el: HTMLTextAreaElement | null) => void;
}) {
  const taRef = useRef<HTMLTextAreaElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const [copied, setCopied] = useState(false);
  const [drop, setDrop] = useState<"options" | "lang" | "h" | null>(null);
  const wrapped = !!block.wrap;
  const h = block.codeHeight ?? 0;

  useLayoutEffect(() => {
    const el = taRef.current;
    if (!el) return;
    const prev = el.style.overflow;
    el.style.overflow = "hidden";
    el.style.height = "0px";
    el.style.height = `${el.scrollHeight}px`;
    el.style.overflow = prev;
  }, [block.text, wrapped]);

  useEffect(() => {
    if (!drop) return;
    const close = () => setDrop(null);
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [drop]);

  const copy = async () => {
    try { await navigator.clipboard.writeText(block.text); } catch { /* noop */ }
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };

  const startResize = (e: MouseEvent) => {
    e.preventDefault();
    const startY = e.clientY;
    const startH = bodyRef.current?.getBoundingClientRect().height ?? (h || 140);
    const onMove = (ev: MouseEvent) => {
      onPatch({ codeHeight: Math.max(60, Math.min(720, Math.round(startH + (ev.clientY - startY)))) });
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  return (
    <div class="code-box">
      <div class={`code-pill ${drop || copied ? "open" : ""}`} onMouseDown={(e) => e.stopPropagation()}>
        <button type="button" onClick={copy} title={copied ? "Copied" : "Copy code"} aria-label={copied ? "Copied code" : "Copy code"}>
          {copied ? <IconCheck size={11} /> : <IconCopy size={11} />}
        </button>
        <button type="button" aria-label="Code block options" aria-expanded={!!drop}
          onClick={() => setDrop(drop ? null : "options")}><IconDots size={13} /></button>
        {drop && (
          <div class="menu code-options">
            {locked ? (
              <button type="button" class="menu-item" onClick={() => { setDrop(null); onUnlock(); }}>
                <IconLock size={12} /><span class="m-lbl">Unlock to edit</span>
              </button>
            ) : drop === "options" ? (
              <>
                <button type="button" class="menu-item" onClick={() => setDrop("lang")}><span class="m-lbl">Language</span>›</button>
                <button type="button" class="menu-item" onClick={() => setDrop("h")}><span class="m-lbl">Height</span>›</button>
                <button type="button" class="menu-item" role="switch" aria-checked={wrapped} onClick={() => onPatch({ wrap: !wrapped })}>
                  <span class="m-lbl">Wrap lines</span><span class="code-wrap-track" aria-hidden="true" />
                </button>
              </>
            ) : (
              <>
                <button type="button" class="menu-item" onClick={() => setDrop("options")}>‹ {drop === "lang" ? "Language" : "Height"}</button>
                {drop === "lang" ? LANGS.map((l) => (
                  <button key={l} type="button" class="menu-item" onClick={() => { onPatch({ language: l }); setDrop(null); }}>
                    <span class="m-lbl">{l}</span>{(block.language ?? "text") === l && <IconCheck size={11} />}
                  </button>
                )) : HEIGHTS.map((v) => (
                  <button key={v} type="button" class="menu-item" onClick={() => { onPatch({ codeHeight: v }); setDrop(null); }}>
                    <span class="m-lbl">{v === 0 ? "Auto" : `${v}px`}</span>{h === v && <IconCheck size={11} />}
                  </button>
                ))}
              </>
            )}
          </div>
        )}
        {!locked && <button type="button" class="del" onClick={onDelete} title="Delete"><IconTrash size={11} /></button>}
      </div>

      <div ref={bodyRef} class={`code-body ${h > 0 ? "fixed-h" : ""}`} style={h > 0 ? { height: h } : undefined}>
        <textarea
          ref={(el) => { taRef.current = el; regRef(el); }}
          class={`code-ta ${!wrapped ? "nowrap no-scrollbar" : ""}`}
          rows={1}
          readOnly={locked}
          spellcheck={false}
          wrap={wrapped ? "soft" : "off"}
          value={block.text}
          placeholder="Code…"
          onInput={(e) => onPatch({ text: (e.currentTarget as HTMLTextAreaElement).value })}
          onKeyDown={(e) => {
            if (locked) return;
            const el = e.currentTarget;
            const s = el.selectionStart, en = el.selectionEnd;
            const listRes = (!e.metaKey && !e.ctrlKey) ? codeListKey(block.text, s, en, e.key, e.shiftKey) : null;
            if (listRes) {
              e.preventDefault();
              onPatch({ text: listRes.text });
              requestAnimationFrame(() => el.setSelectionRange(listRes.caret, listRes.caret));
              return;
            }
            if (e.key === "Tab" && !e.shiftKey) {
              e.preventDefault();
              onPatch({ text: block.text.slice(0, s) + "  " + block.text.slice(en) });
              requestAnimationFrame(() => el.setSelectionRange(s + 2, s + 2));
            }
          }}
        />
      </div>
      {!locked && <div class="code-resize" onMouseDown={startResize} onDblClick={() => onPatch({ codeHeight: 0 })} title="Drag to resize (double-click to auto-fit)" />}
    </div>
  );
}

function BookmarkCard({ block, onDelete }: { block: Block; onDelete: () => void }) {
  const url = block.url ?? "";
  const dom = domainOf(url);
  const [icoFail, setIcoFail] = useState(false);
  const raw = block.text || dom;
  const sep = raw.lastIndexOf(" · ");
  const title = sep > 0 ? raw.slice(0, sep) : raw;
  const noteSuffix = sep > 0 ? raw.slice(sep + 3) : "";
  const open = async () => {
    if (!url) return;
    try {
      const { openUrl } = await import("@tauri-apps/plugin-opener");
      await openUrl(url);
    } catch {
      window.open(url, "_blank", "noopener");
    }
  };
  return (
    <div class="bm-card">
      <button type="button" class="bm-link" title={url} onClick={() => void open()}>
        {!icoFail ? (
          <img
            src={`https://www.google.com/s2/favicons?domain=${encodeURIComponent(dom)}&sz=32`}
            alt=""
            class="bm-ico"
            onError={() => setIcoFail(true)}
          />
        ) : (
          <svg class="bm-star" viewBox="0 0 256 256" fill="currentColor" aria-hidden="true">
            <path d="M236.2,118.6,161.3,94.7,137.4,19.8a9.9,9.9,0,0,0-18.8,0L94.7,94.7,19.8,118.6a9.9,9.9,0,0,0,0,18.8l74.9,23.9,23.9,74.9a9.9,9.9,0,0,0,18.8,0l23.9-74.9,74.9-23.9a9.9,9.9,0,0,0,0-18.8Z" />
          </svg>
        )}
        <span class="bm-title">{title}</span>
        {noteSuffix && <span class="bm-note">{noteSuffix}</span>}
      </button>
      <button type="button" class="bm-del" title="Remove bookmark" onClick={(e) => { e.stopPropagation(); onDelete(); }}>
        <IconTrash size={11} />
      </button>
    </div>
  );
}

function ImageBlock({ block, onPatch, onDelete }: { block: Block; onPatch: (p: Partial<Block>) => void; onDelete: () => void }) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const onFile = (f: File | undefined) => {
    if (!f) return;
    const r = new FileReader();
    r.onload = () => onPatch({ url: String(r.result ?? ""), text: block.text || f.name });
    r.readAsDataURL(f);
  };
  if (block.url) {
    return (
      <div class="img-box" style={{ border: "none", background: "transparent" }}>
        <img src={block.url} alt={block.text} loading="lazy" decoding="async" class="img-view" />
      </div>
    );
  }
  return (
    <div class="img-box">
      <div class="img-bar">
        <input
          value={block.url ?? ""}
          placeholder="Paste image URL or choose a file…"
          onInput={(e) => onPatch({ url: (e.currentTarget as HTMLInputElement).value })}
        />
        <button type="button" onClick={() => fileRef.current?.click()}>Upload</button>
        <button type="button" onClick={onDelete} title="Remove image"><IconTrash size={11} /></button>
        <input ref={fileRef} type="file" accept="image/*" style={{ display: "none" }} onChange={(e) => onFile((e.currentTarget as HTMLInputElement).files?.[0])} />
      </div>
      <div class="img-empty">Drop a URL above, click Upload, or paste an image with ⌘V</div>
    </div>
  );
}

function TableCell({
  value, placeholder, bold, locked, onChange, onSelectChange,
}: {
  value: string;
  placeholder: string;
  bold?: boolean;
  locked?: boolean;
  onChange: (v: string) => void;
  onSelectChange?: (sel: { x: number; y: number } | null) => void;
}) {
  const cellRef = useRef<HTMLDivElement | null>(null);
  const [copied, setCopied] = useState(false);
  const cleanVal = value.replace(/<\/?copy>/g, "");

  useEffect(() => {
    const el = cellRef.current;
    if (!el || document.activeElement === el) return;
    const html = value ? inlineToHtml(value) : "";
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
      x: Math.max(12, Math.min(window.innerWidth - 180, r.left + r.width / 2 - 75)),
      y: Math.max(46, r.top - 34),
    });
  };

  return (
    <div class="tbl-cell-wrap">
      <div
        ref={cellRef}
        contentEditable={!locked}
        data-tbl-cell="1"
        data-ph={placeholder}
        class="tbl-cell"
        style={{ ...(bold ? { fontWeight: 600 } : {}), paddingRight: cleanVal.trim() ? 20 : 0 }}
        onMouseDown={(e) => { if ((e.target as HTMLElement).closest("[data-copy-btn]")) e.preventDefault(); }}
        onInput={(e) => onChange(htmlToInline(e.currentTarget.innerHTML))}
        onPaste={(e) => {
          e.preventDefault();
          const txt = (e.clipboardData?.getData("text/plain") ?? "").replace(/\r?\n/g, " ");
          document.execCommand("insertText", false, txt);
          onChange(htmlToInline(e.currentTarget.innerHTML));
        }}
        onMouseUp={reportSel}
        onKeyUp={reportSel}
        onBlur={(e) => {
          onSelectChange?.(null);
          onChange(htmlToInline(e.currentTarget.innerHTML));
        }}
        onKeyDown={(e) => {
          if ((e.key === "Enter" && !e.shiftKey) || e.key === "Escape") {
            e.preventDefault();
            e.currentTarget.blur();
          }
        }}
      />
      {cleanVal.trim() !== "" && !value.includes("<copy>") && (
        <button
          type="button"
          class="tbl-copy-btn"
          title="Copy cell"
          onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            void navigator.clipboard?.writeText(cleanVal);
            setCopied(true);
            setTimeout(() => setCopied(false), 1200);
          }}
        >
          {copied ? <IconCheck size={11} /> : <IconCopy size={11} />}
        </button>
      )}
    </div>
  );
}

function TableBlock({ block, locked, onPatch, onCellSelect }: { block: Block; locked?: boolean; onPatch: (p: Partial<Block>) => void; onCellSelect?: (sel: { x: number; y: number } | null) => void }) {
  const t = block.table ?? { headers: ["Column 1", "Column 2"], rows: [["", ""]] };
  const [colWidths, setColWidths] = useState<Record<number, number>>({});
  const set = (headers: string[], rows: string[][]) => onPatch({ table: { headers, rows } });

  const startResizeCol = (colIdx: number, startX: number, thEl: HTMLElement | null) => {
    const startW = colWidths[colIdx] ?? thEl?.getBoundingClientRect().width ?? 140;
    const apply = (clientX: number) => {
      const next = Math.round(Math.min(720, Math.max(72, startW + (clientX - startX))));
      setColWidths((prev) => ({ ...prev, [colIdx]: next }));
    };
    const onMouseMove = (ev: MouseEvent) => apply(ev.clientX);
    const onTouchMove = (ev: TouchEvent) => {
      if (ev.touches[0]) {
        ev.preventDefault();
        apply(ev.touches[0].clientX);
      }
    };
    const stop = () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", stop);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("touchend", stop);
      window.removeEventListener("touchcancel", stop);
    };
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", stop);
    window.addEventListener("touchmove", onTouchMove, { passive: false });
    window.addEventListener("touchend", stop);
    window.addEventListener("touchcancel", stop);
  };

  const colStyle = (c: number) => {
    const w = colWidths[c];
    return w ? { width: `${w}px`, minWidth: `${w}px`, maxWidth: `${w}px` } : undefined;
  };
  const hasCustomWidths = Object.keys(colWidths).length > 0;

  return (
    <div class="tbl-outer">
      <div class="tbl-wrap">
        <table class={`tbl${hasCustomWidths ? " custom-widths" : ""}`}>
        <thead>
          <tr>
            {t.headers.map((h, c) => (
              <th key={c} style={colStyle(c)}>
                <TableCell value={h} placeholder={`Col ${c + 1}`} bold locked={locked} onChange={(v) => set(t.headers.map((x, i) => (i === c ? v : x)), t.rows)} onSelectChange={onCellSelect} />
                <div
                  class="tbl-col-resize"
                  title="Drag to resize column (double-click to reset)"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    startResizeCol(c, e.clientX, (e.currentTarget as HTMLElement).parentElement);
                  }}
                  onTouchStart={(e) => {
                    if (!e.touches[0]) return;
                    e.stopPropagation();
                    startResizeCol(c, e.touches[0].clientX, (e.currentTarget as HTMLElement).parentElement);
                  }}
                  onDblClick={(e) => {
                    e.stopPropagation();
                    setColWidths((prev) => {
                      const next = { ...prev };
                      delete next[c];
                      return next;
                    });
                  }}
                />
              </th>
            ))}
            <th class="tbl-act" style={{ textAlign: "right" }}>
              {!locked && (
                <button type="button" style={{ color: "var(--text-3)" }} title="Add column" onClick={() => set([...t.headers, `Col ${t.headers.length + 1}`], t.rows.map((r) => [...r, ""]))}>+</button>
              )}
            </th>
          </tr>
        </thead>
        <tbody>
          {t.rows.map((row, r) => (
            <tr key={r}>
              {row.map((cell, c) => (
                <td key={c} style={colStyle(c)}>
                  <TableCell value={cell} placeholder="…" locked={locked} onChange={(v) => set(t.headers, t.rows.map((rw, ri) => rw.map((cl, ci) => (ri === r && ci === c ? v : cl))))} onSelectChange={onCellSelect} />
                </td>
              ))}
              <td class="tbl-act" style={{ textAlign: "right" }}>
                {!locked && t.rows.length > 1 && (
                  <button type="button" style={{ color: "var(--text-3)" }} title="Delete row" onClick={() => set(t.headers, t.rows.filter((_, i) => i !== r))}>×</button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
        </table>
      </div>
      {!locked && (
        <button type="button" class="tbl-add-out" title="Add row" onClick={() => set(t.headers, [...t.rows, t.headers.map(() => "")])}>
          +
        </button>
      )}
    </div>
  );
}

export function Editor({
  note, autoFocusTitle, onChange, notes, defaultNoteIcon = "apps", bulletStyle = "dot", onBulletStyle, onOpenNote, onCreateChild, onUnlockNote,
}: {
  note: Note;
  onUnlockNote: () => void;
  autoFocusTitle: number;
  onChange: (title: string, body: string) => void;
  notes?: Note[];
  defaultNoteIcon?: string;
  bulletStyle?: BulletStyle;
  onBulletStyle?: (style: BulletStyle) => void;
  onOpenNote?: (id: string) => void;
  onCreateChild?: (parentId: string, title?: string, open?: boolean) => string;
}) {
  const locked = !!note.locked;
  const [bulletPick, setBulletPick] = useState<{ x: number; y: number } | null>(null);
  const [title, setTitle] = useState(note.title);
  const [blocks, setBlocks] = useState<Block[]>(() => markdownToBlocks(note.body));
  const [slash, setSlash] = useState<{ id: string; q: string; idx: number } | null>(null);
  const [linkPick, setLinkPick] = useState<{ id: string; q: string; idx: number; withInput?: boolean } | null>(null);
  const linkInputRef = useRef<HTMLInputElement | null>(null);
  const [findOpen, setFindOpen] = useState(false);
  const [replaceOpen, setReplaceOpen] = useState(false);
  const [findQ, setFindQ] = useState("");
  const [replaceQ, setReplaceQ] = useState("");
  const [findIdx, setFindIdx] = useState(0);
  const findInputRef = useRef<HTMLInputElement | null>(null);
  const [blockSel, setBlockSel] = useState<{ a: number; b: number } | null>(null);
  const [fmtBar, setFmtBar] = useState<{ x: number; y: number } | null>(null);
  const [blockMenu, setBlockMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const titleRef = useRef<HTMLInputElement | null>(null);
  const richRefs = useRef(new Map<string, HTMLDivElement>());
  const taRefs = useRef(new Map<string, HTMLTextAreaElement>());
  const edRef = useRef<HTMLDivElement | null>(null);
  const restoreSelection = useRef<(() => void) | null>(null);
  const unlockSelection = () => {
    restoreSelection.current = preserveEditorSelection(edRef.current);
    onUnlockNote();
  };
  useLayoutEffect(() => {
    if (locked) return;
    const restore = restoreSelection.current;
    restoreSelection.current = null;
    restore?.();
  }, [locked]);
  const dragRef = useRef<{ anchor: number; crossed: boolean } | null>(null);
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
    // Normalize a caret inside the link label to sit right after the bookmark,
    // so typing adds text after it instead of editing the link.
    const s = window.getSelection();
    if (s) {
      const r = document.createRange();
      r.setStartAfter(link);
      r.collapse(true);
      s.removeAllRanges();
      s.addRange(r);
    }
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

  useEffect(() => {
    if (!blockMenu) return;
    const close = () => setBlockMenu(null);
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [blockMenu]);

  const snapRef = useRef({ title, blocks });
  snapRef.current = { title, blocks };
  const noteIdRef = useRef(note.id);
  noteIdRef.current = note.id;

  const findMatches = useMemo(() => {
    const q = findQ.trim().toLowerCase();
    if (!findOpen || !q) return [] as { blockId: string; start: number; end: number }[];
    const out: { blockId: string; start: number; end: number }[] = [];
    for (const b of blocks) {
      if (!b.text || b.type === "divider" || b.type === "image" || b.type === "bookmark" || b.type === "table") continue;
      const lower = b.text.toLowerCase();
      let from = 0;
      while (true) {
        const at = lower.indexOf(q, from);
        if (at < 0) break;
        out.push({ blockId: b.id, start: at, end: at + q.length });
        from = at + Math.max(1, q.length);
      }
    }
    return out;
  }, [blocks, findOpen, findQ]);

  const activeMatchIdx = findMatches.length > 0 ? ((findIdx % findMatches.length) + findMatches.length) % findMatches.length : 0;

  useEffect(() => {
    const m = findMatches[activeMatchIdx];
    if (!m) return;
    const el = richRefs.current.get(m.blockId) ?? taRefs.current.get(m.blockId);
    el?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [activeMatchIdx, findMatches]);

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

  const replaceOne = () => {
    if (locked || findMatches.length === 0) return;
    const m = findMatches[activeMatchIdx];
    const next = blocks.map((b) => {
      if (b.id !== m.blockId) return b;
      return { ...b, text: b.text.slice(0, m.start) + replaceQ + b.text.slice(m.end) };
    });
    commit(title, next);
    requestAnimationFrame(() => {
      const updated = next.find((b) => b.id === m.blockId);
      const rd = richRefs.current.get(m.blockId);
      if (rd && updated) rd.innerHTML = inlineToHtml(updated.text);
    });
  };

  const replaceAll = () => {
    const q = findQ.trim();
    if (locked || !q || findMatches.length === 0) return;
    const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
    const next = blocks.map((b) => {
      if (!b.text || b.type === "divider" || b.type === "image" || b.type === "bookmark" || b.type === "table") return b;
      return { ...b, text: b.text.replace(re, () => replaceQ) };
    });
    commit(title, next);
    requestAnimationFrame(() => {
      for (const b of next) {
        const rd = richRefs.current.get(b.id);
        if (rd) rd.innerHTML = inlineToHtml(b.text);
      }
    });
    setFindIdx(0);
  };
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

  const commit = useCallback((t: string, bs: Block[]) => {
    if (locked) return;
    recordHistory(snapRef.current.title, snapRef.current.blocks, t, bs);
    snapRef.current = { title: t, blocks: bs };
    setTitle(t);
    setBlocks(bs);
    if (composingRef.current) {
      pendingAfterComposeRef.current = true;
      return;
    }
    onChangeRef.current(t, blocksToMarkdown(bs));
  }, [locked, recordHistory]);

  useEffect(() => {
    const flushNow = () => {
      if (!pendingAfterComposeRef.current) return;
      pendingAfterComposeRef.current = false;
      onChangeRef.current(snapRef.current.title, blocksToMarkdown(snapRef.current.blocks));
    };
    window.addEventListener("noto:flush-editor", flushNow);
    return () => {
      window.removeEventListener("noto:flush-editor", flushNow);
      flushNow();
    };
  }, []);

  const applySnapshot = useCallback((snap: { title: string; blocks: Block[] }) => {
    clearArmedLink();
    pendingAfterComposeRef.current = false;
    const activeEl = document.activeElement as HTMLElement | null;
    if (activeEl && activeEl !== titleRef.current) activeEl.blur();
    snapRef.current = { title: snap.title, blocks: snap.blocks };
    setTitle(snap.title);
    setBlocks(snap.blocks);
    setSlash(null);
    setBlockSel(null);
    onChange(snap.title, blocksToMarkdown(snap.blocks));
    const target = snap.blocks[snap.blocks.length - 1];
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
    applySnapshot({ title: prev.title, blocks: prev.blocks });
  }, [applySnapshot]);

  const redoNoteEdit = useCallback(() => {
    const nid = noteIdRef.current;
    const stack = redoMapRef.current[nid];
    const next = stack?.pop();
    if (!next) return;
    const undo = undoMapRef.current[nid] ?? (undoMapRef.current[nid] = []);
    undo.push({ title: snapRef.current.title, blocks: snapRef.current.blocks, ts: Date.now() });
    applySnapshot(next);
  }, [applySnapshot]);

  useEffect(() => {
    const onUndoKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod || e.altKey || e.key.toLowerCase() !== "z") return;
      const active = document.activeElement as HTMLElement | null;
      if (active?.closest?.("[role='dialog'], .palette, select")) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.shiftKey) redoNoteEdit();
      else undoNoteEdit();
    };
    window.addEventListener("keydown", onUndoKey, true);
    return () => window.removeEventListener("keydown", onUndoKey, true);
  }, [undoNoteEdit, redoNoteEdit]);

  const pendingFocusRef = useRef<{ id: string; at: "start" | "end" } | null>(null);

  const applyFocusNow = useCallback((id: string, at: "start" | "end") => {
    const ta = taRefs.current.get(id);
    if (ta) { ta.focus(); const p = at === "start" ? 0 : ta.value.length; ta.setSelectionRange(p, p); return true; }
    const el = richRefs.current.get(id);
    if (!el) return false;
    el.focus();
    const s = window.getSelection();
    if (!s) return true;
    const r = document.createRange();
    r.selectNodeContents(el);
    r.collapse(at === "start");
    s.removeAllRanges();
    s.addRange(r);
    return true;
  }, []);

  useLayoutEffect(() => {
    const pending = pendingFocusRef.current;
    if (!pending) return;
    if (applyFocusNow(pending.id, pending.at)) {
      pendingFocusRef.current = null;
    }
  }, [blocks, applyFocusNow]);

  const focusBlock = useCallback((id: string, at: "start" | "end" = "end") => {
    pendingFocusRef.current = { id, at };
    requestAnimationFrame(() => {
      const pending = pendingFocusRef.current;
      if (!pending || pending.id !== id) return;
      if (applyFocusNow(pending.id, pending.at)) {
        pendingFocusRef.current = null;
      }
    });
  }, [applyFocusNow]);

  const patchBlock = useCallback((id: string, p: Partial<Block>) => {
    commit(title, blocks.map((b) => (b.id === id ? { ...b, ...p } : b)));
  }, [blocks, commit, title]);

  const deleteInlineBookmark = useCallback((el: HTMLDivElement, link: HTMLAnchorElement) => {
    clearArmedLink();
    const parent = link.parentNode;
    if (!parent) return;
    const index = Array.from(parent.childNodes).indexOf(link);
    link.remove();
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
    // Let the rich field notify itself so its cached text stays in sync with
    // the DOM and undo can repaint the restored bookmark.
    el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "deleteContentBackward" }));
  }, [clearArmedLink]);

  const insertAfter = useCallback((id: string, make: () => Block) => {
    const nb = make();
    const i = blocks.findIndex((b) => b.id === id);
    const next = i < 0 ? [...blocks, nb] : [...blocks.slice(0, i + 1), nb, ...blocks.slice(i + 1)];
    commit(title, next);
    focusBlock(nb.id, "start");
  }, [blocks, commit, focusBlock, title]);

  const deleteBlock = useCallback((id: string) => {
    const i = blocks.findIndex((b) => b.id === id);
    if (blocks.length <= 1) { commit(title, [emptyBlock()]); return; }
    const next = blocks.filter((b) => b.id !== id);
    commit(title, next);
    const target = next[Math.max(0, i - 1)];
    if (target) focusBlock(target.id, "end");
  }, [blocks, commit, focusBlock, title]);

  const blockRange = blockSel ? { s: Math.min(blockSel.a, blockSel.b), e: Math.max(blockSel.a, blockSel.b) } : null;

  // Cross-block drag selection + copy/cut/delete
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const host = (e.target as HTMLElement | null)?.closest?.<HTMLElement>("[data-bidx]");
      if (!host) return;
      const idx = Number(host.dataset.bidx);
      if (idx !== d.anchor) {
        d.crossed = true;
        window.getSelection()?.removeAllRanges();
        setBlockSel({ a: d.anchor, b: idx });
      } else if (d.crossed) {
        setBlockSel({ a: d.anchor, b: idx });
      }
    };
    const onUp = () => { dragRef.current = null; };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => { window.removeEventListener("mousemove", onMove); window.removeEventListener("mouseup", onUp); };
  }, []);

  useEffect(() => {
    if (!blockRange) return;
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      const k = e.key.toLowerCase();
      if (e.key === "Escape") { setBlockSel(null); return; }
      if (mod && !e.shiftKey && !e.altKey && k === "a") {
        e.preventDefault();
        setBlockSel({ a: 0, b: Math.max(0, blocks.length - 1) });
        return;
      }
      if (e.key === "Backspace" || e.key === "Delete") {
        e.preventDefault();
        const next = [...blocks.slice(0, blockRange.s), ...blocks.slice(blockRange.e + 1)];
        const out = next.length ? next : [emptyBlock()];
        commit(title, out);
        setBlockSel(null);
        focusBlock(out[Math.min(blockRange.s, out.length - 1)].id, "end");
      }
    };
    const onCopy = (e: ClipboardEvent) => {
      e.preventDefault();
      e.clipboardData?.setData("text/plain", blocksToMarkdown(blocks.slice(blockRange.s, blockRange.e + 1)));
    };
    const onCut = (e: ClipboardEvent) => {
      e.preventDefault();
      e.clipboardData?.setData("text/plain", blocksToMarkdown(blocks.slice(blockRange.s, blockRange.e + 1)));
      const next = [...blocks.slice(0, blockRange.s), ...blocks.slice(blockRange.e + 1)];
      commit(title, next.length ? next : [emptyBlock()]);
      setBlockSel(null);
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("copy", onCopy);
    document.addEventListener("cut", onCut);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("copy", onCopy);
      document.removeEventListener("cut", onCut);
    };
  }, [blockRange, blocks, commit, focusBlock, title]);

  // ⌘A selects all blocks across the page (except inside title or inputs).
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
      if (active?.closest?.(".palette, .tag-input-wrap, .img-bar, select")) return;
      e.preventDefault();
      e.stopPropagation();
      window.getSelection()?.removeAllRanges();
      active?.blur?.();
      edRef.current?.focus({ preventScroll: true });
      setBlockSel({ a: 0, b: Math.max(0, blocks.length - 1) });
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [blocks.length]);

  // Floating format bar on inline text selection
  useEffect(() => {
    const onSel = () => {
      const selection = blockSel ? null : readEditorSelection(edRef.current);
      if (!selection) {
        setFmtBar(null);
        return;
      }
      const r = selection.range.getBoundingClientRect();
      if (r.width === 0) { setFmtBar(null); return; }
      setFmtBar({ x: Math.max(12, Math.min(window.innerWidth - 180, r.left + r.width / 2 - 75)), y: Math.max(46, r.top - 34) });
    };
    document.addEventListener("selectionchange", onSel);
    document.addEventListener("mouseup", onSel);
    return () => {
      document.removeEventListener("selectionchange", onSel);
      document.removeEventListener("mouseup", onSel);
    };
  }, [blockSel]);

  const execFmt = (cmd: string) => {
    if (locked) return;
    if (blockRange) {
      const markers: Record<string, [string, string]> = {
        bold: ["**", "**"], italic: ["*", "*"], underline: ["<u>", "</u>"],
        strikeThrough: ["~~", "~~"], copy: ["<copy>", "</copy>"],
      };
      const pair = markers[cmd];
      if (!pair) return;
      const [start, end] = pair;
      commit(title, blocks.map((block, index) => {
        if (index < blockRange.s || index > blockRange.e || !block.text.trim() ||
          !["paragraph", "h1", "h2", "h3", "bullet", "numbered", "todo", "quote", "callout"].includes(block.type)) return block;
        const text = block.text.startsWith(start) && block.text.endsWith(end)
          ? block.text.slice(start.length, -end.length)
          : start + (cmd === "copy" ? block.text.replace(/<\/?copy>/g, "") : block.text) + end;
        return { ...block, text };
      }));
      return;
    }
    const active = document.activeElement as HTMLElement | null;
    if (cmd === "copy") {
      const s = window.getSelection();
      if (!s || s.rangeCount === 0) return;
      const anchorEl = s.anchorNode instanceof Element ? s.anchorNode : s.anchorNode?.parentElement;
      const existing = anchorEl?.closest?.("[data-copy='1']") as HTMLElement | null;
      if (existing && (!active || active.contains(existing))) {
        const plain = existing.querySelector("[data-copy-val]")?.textContent ?? existing.textContent ?? "";
        existing.replaceWith(document.createTextNode(plain));
      } else {
        const t = s.toString();
        if (!t) return;
        const escT = t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
        const chip = `<span data-copy="1" class="noto-copy-chip"><span data-copy-val="1">${escT}</span><button type="button" data-copy-btn="1" contenteditable="false" title="Copy" aria-label="Copy">${COPY_ICON_SVG}</button></span>`;
        document.execCommand("insertHTML", false, chip);
      }
      if (active?.hasAttribute("data-tbl-cell")) {
        active.dispatchEvent(new Event("input", { bubbles: true }));
        setFmtBar(null);
      } else {
        const bid = active?.getAttribute("data-rich");
        if (bid && active) patchBlock(bid, { text: htmlToInline(active.innerHTML) });
      }
      return;
    }
    document.execCommand(cmd);
    if (active?.hasAttribute("data-tbl-cell")) {
      active.dispatchEvent(new Event("input", { bubbles: true }));
    } else {
      const bid = active?.getAttribute("data-rich");
      if (bid && active) patchBlock(bid, { text: htmlToInline(active.innerHTML) });
    }
  };

  useEffect(() => {
    if (linkPick?.withInput) requestAnimationFrame(() => linkInputRef.current?.focus());
  }, [linkPick?.id, linkPick?.withInput]);

  const resolveNoteLink = useCallback((id: string) => {
    const target = (notes ?? []).find((n) => n.id === id && !n.deletedAt);
    return { title: target?.title ?? "", icon: target?.icon, fallback: defaultNoteIcon };
  }, [notes, defaultNoteIcon]);

  const applySlash = (id: string, type: BlockType | "page") => {
    setSlash(null);
    const i = blocks.findIndex((b) => b.id === id);
    if (i < 0) return;
    const cur = blocks[i];
    const prefix = cur.text.replace(/(?:^|\s)\/[^\s/]*$/, "").trimEnd();
    if (type === "page") {
      commit(title, blocks.map((b, idx) => (idx === i ? { ...b, text: prefix } : b)));
      const el = richRefs.current.get(id);
      if (el) el.innerHTML = inlineToHtml(prefix);
      setLinkPick({ id, q: "", idx: 0, withInput: true });
      return;
    }
    const nonText = type === "table" || type === "divider" || type === "code" || type === "image" || type === "bookmark";
    if (prefix && nonText) {
      const nb = emptyBlock(type);
      const next = [...blocks.slice(0, i), { ...cur, text: prefix }, nb, ...blocks.slice(i + 1)];
      commit(title, next);
      const el = richRefs.current.get(id);
      if (el) el.innerHTML = inlineToHtml(prefix);
      focusBlock(nb.id, "start");
      return;
    }
    const nb = { ...emptyBlock(type), id, text: prefix };
    const next = blocks.map((b, idx) => (idx === i ? nb : b));
    commit(title, next);
    const el = richRefs.current.get(id);
    if (el) el.innerHTML = prefix ? inlineToHtml(prefix) : "";
    focusBlock(id, prefix ? "end" : "start");
  };

  const handlePaste = (id: string, e: ClipboardEvent) => {
    clearArmedLink();
    const dt = e.clipboardData;
    if (!dt) return;
    // Direct image paste (screenshots / copied images)
    const imgItem = Array.from(dt.items).find((it) => it.type.startsWith("image/"));
    if (imgItem) {
      e.preventDefault();
      const f = imgItem.getAsFile();
      if (!f) return;
      const r = new FileReader();
      r.onload = () => {
        const url = String(r.result ?? "");
        const idx = blocks.findIndex((b) => b.id === id);
        const nb: Block = { id: uid(), type: "image", text: f.name || "Image", url };
        const curEmpty = idx >= 0 && !blocks[idx].text.trim();
        const next = curEmpty
          ? [...blocks.slice(0, idx), nb, ...blocks.slice(idx + 1)]
          : [...blocks.slice(0, idx + 1), nb, ...blocks.slice(idx + 1)];
        commit(title, next);
      };
      r.readAsDataURL(f);
      return;
    }

    const raw = dt.getData("text/plain");
    const htmlClip = dt.getData("text/html") || "";
    if (!raw) return;
    e.preventDefault();
    const text = raw.replace(/\r\n?/g, "\n");
    const curBlock = blocks.find((b) => b.id === id);
    const hasText = !!curBlock?.text.trim();
    const fence = detectFencedCode(text);
    if (fence) {
      if (hasText) insertAfter(id, () => ({ ...emptyBlock("code"), language: fence.language, wrap: fence.wrap, text: fence.code }));
      else {
        patchBlock(id, { type: "code", language: fence.language, wrap: fence.wrap, text: fence.code });
        focusBlock(id, "start");
      }
      return;
    }
    const table = extractHtmlTable(htmlClip) ?? detectTable(text);
    if (table) {
      if (hasText) insertAfter(id, () => ({ ...emptyBlock("table"), text: "", table }));
      else patchBlock(id, { type: "table", text: "", table });
      return;
    }
    if (BARE_URL_RE.test(text.trim())) {
      const u = text.trim();
      if (hasText) insertAfter(id, () => ({ ...emptyBlock("bookmark"), text: domainOf(u), url: u }));
      else patchBlock(id, { type: "bookmark", text: domainOf(u), url: u });
      return;
    }
    if (text.includes("\n")) {
      const parsed = enhancePastedBlocks(markdownToBlocks(text), htmlClip);
      const idx = blocks.findIndex((b) => b.id === id);
      if (idx >= 0 && (parsed.length > 1 || (parsed.length === 1 && parsed[0].type !== "paragraph" && !blocks[idx].text.trim()))) {
        const curEmpty = !blocks[idx].text.trim();
        const next = curEmpty
          ? [...blocks.slice(0, idx), ...parsed, ...blocks.slice(idx + 1)]
          : [...blocks.slice(0, idx + 1), ...parsed, ...blocks.slice(idx + 1)];
        commit(title, next);
        focusBlock(parsed[parsed.length - 1].id, "end");
        return;
      }
    }
    document.execCommand("insertText", false, text);
    const el = richRefs.current.get(id);
    if (el) patchBlock(id, { text: htmlToInline(el.innerHTML) });
  };

  const slashQuery = slash?.q.trim().toLowerCase() ?? "";
  const namedSlashItems = SLASH.filter((item) => item.label.toLowerCase().startsWith(slashQuery));
  const slashItems = [...namedSlashItems, ...SLASH.filter((item) =>
    !namedSlashItems.includes(item) && (
      `${item.label} ${item.kw ?? ""}`.toLowerCase().split(/\s+/).some((word) => word.startsWith(slashQuery))
      || item.hint.toLowerCase().startsWith(slashQuery)
    ),
  )];

  const linkItems = useMemo(() => {
    if (!linkPick) return [];
    const q = linkPick.q.trim().toLowerCase();
    return (notes ?? [])
      .filter((n) => !n.deletedAt && n.id !== note.id && (n.title || "Untitled").toLowerCase().includes(q))
      .slice(0, 12);
  }, [linkPick, notes, note.id]);

  const insertNoteLink = (blockId: string, target: { id: string; title: string }, flushNow = false) => {
    const i = blocks.findIndex((b) => b.id === blockId);
    if (i < 0) return;
    const prefix = blocks[i].text.replace(/(?:^|\s)\[\[[^\]\n]*$/, "").trimEnd();
    const linkMd = `[${target.title.trim() || "Untitled"}](noto://note/${target.id}) `;
    const nextText = prefix ? `${prefix} ${linkMd}` : linkMd;
    const next = blocks.map((b, idx) => (idx === i ? { ...b, text: nextText } : b));
    const el = richRefs.current.get(blockId);
    if (el) el.innerHTML = inlineToHtml(nextText);
    commit(title, next);
    if (flushNow) {
      onChange(title, blocksToMarkdown(next));
    }
    setLinkPick(null);
    if (!flushNow) focusBlock(blockId, "end");
  };

  const selectedBlockRect = blockRange
    ? edRef.current?.querySelector(`[data-bidx="${blockRange.e}"]`)?.getBoundingClientRect()
    : undefined;
  const toolbarPosition = selectedBlockRect
    ? { x: selectedBlockRect.left + 8, y: Math.min(window.innerHeight - 34, selectedBlockRect.bottom + 8) }
    : fmtBar;
  return (
    <div
      ref={edRef}
      tabIndex={-1}
      class="editor"
      onClickCapture={(e) => {
        const a = (e.target as HTMLElement | null)?.closest?.("a[data-note-link]") as HTMLElement | null;
        if (a) {
          e.preventDefault();
          e.stopPropagation();
          const nid = a.getAttribute("data-note-link");
          if (nid) onOpenNote?.(nid);
          return;
        }
        const btn = (e.target as HTMLElement | null)?.closest?.("[data-copy-btn]") as HTMLElement | null;
        if (!btn) return;
        e.preventDefault();
        e.stopPropagation();
        const val = btn.closest("[data-copy='1']")?.querySelector("[data-copy-val]")?.textContent ?? "";
        if (val) {
          void navigator.clipboard?.writeText(val);
          btn.setAttribute("data-copied", "1");
          btn.innerHTML = CHECK_ICON_SVG;
          setTimeout(() => {
            btn.removeAttribute("data-copied");
            btn.innerHTML = COPY_ICON_SVG;
          }, 1500);
        }
      }}
      onMouseDown={(e) => {
        if (e.button !== 0) return;
        const t = e.target as HTMLElement;
        if (t.closest("button, input, textarea, .slash, .menu")) return;
        if (blockSel) setBlockSel(null);
        const host = t.closest<HTMLElement>("[data-bidx]");
        if (host && blocks.length > 1) dragRef.current = { anchor: Number(host.dataset.bidx), crossed: false };
      }}
      onCompositionStart={() => {
        composingRef.current = true;
      }}
      onCompositionEnd={() => {
        composingRef.current = false;
        if (pendingAfterComposeRef.current) {
          pendingAfterComposeRef.current = false;
          onChangeRef.current(snapRef.current.title, blocksToMarkdown(snapRef.current.blocks));
        }
      }}
    >
      {findOpen && (
        <div
          onMouseDown={(e) => e.stopPropagation()}
          style={{
            position: "fixed", right: 24, top: 52, zIndex: 40, width: 296,
            borderRadius: 10, border: "1px solid var(--border)",
            background: "var(--bg-elev)", padding: 8,
            boxShadow: "0 16px 40px rgba(0,0,0,0.45)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            {!locked && (
              <button
                type="button"
                aria-label="Toggle replace"
                onClick={() => setReplaceOpen((v) => !v)}
                style={{ width: 20, height: 24, color: "var(--text-3)", fontSize: 11 }}
              >
                {replaceOpen ? "▾" : "▸"}
              </button>
            )}
            <input
              ref={findInputRef}
              value={findQ}
              placeholder="Find in note…"
              onInput={(e) => { setFindQ((e.currentTarget as HTMLInputElement).value); setFindIdx(0); }}
              onKeyDown={(e) => {
                if (e.key === "Escape") { e.preventDefault(); setFindOpen(false); }
                else if (e.key === "Enter" && findMatches.length > 0) {
                  e.preventDefault();
                  setFindIdx((i) => i + (e.shiftKey ? -1 : 1));
                }
              }}
              style={{
                flex: 1, minWidth: 0, height: 26, borderRadius: 6,
                border: "1px solid var(--border)", background: "var(--bg)",
                padding: "0 8px", fontSize: 12, color: "var(--text)", outline: "none",
              }}
            />
            <span style={{ minWidth: 32, textAlign: "right", fontSize: 10.5, color: "var(--text-3)", fontFamily: "ui-monospace, SF Mono, monospace" }}>
              {findMatches.length > 0 ? `${activeMatchIdx + 1}/${findMatches.length}` : "0/0"}
            </span>
            <button type="button" aria-label="Previous match" disabled={findMatches.length === 0} onClick={() => setFindIdx((i) => i - 1)} style={{ width: 22, height: 24, color: "var(--text-2)", opacity: findMatches.length === 0 ? 0.35 : 1 }}>↑</button>
            <button type="button" aria-label="Next match" disabled={findMatches.length === 0} onClick={() => setFindIdx((i) => i + 1)} style={{ width: 22, height: 24, color: "var(--text-2)", opacity: findMatches.length === 0 ? 0.35 : 1 }}>↓</button>
            <button type="button" aria-label="Close find" onClick={() => setFindOpen(false)} style={{ width: 22, height: 24, color: "var(--text-3)" }}>×</button>
          </div>
          {replaceOpen && !locked && (
            <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 6, paddingLeft: 26 }}>
              <input
                value={replaceQ}
                placeholder="Replace…"
                onInput={(e) => setReplaceQ((e.currentTarget as HTMLInputElement).value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") { e.preventDefault(); setFindOpen(false); }
                  else if (e.key === "Enter") { e.preventDefault(); replaceOne(); }
                }}
                style={{
                  flex: 1, minWidth: 0, height: 26, borderRadius: 6,
                  border: "1px solid var(--border)", background: "var(--bg)",
                  padding: "0 8px", fontSize: 12, color: "var(--text)", outline: "none",
                }}
              />
              <button type="button" disabled={findMatches.length === 0} onClick={replaceOne} style={{ height: 26, padding: "0 8px", borderRadius: 6, border: "1px solid var(--border)", fontSize: 11, color: "var(--text-2)", opacity: findMatches.length === 0 ? 0.35 : 1 }}>Replace</button>
              <button type="button" disabled={findMatches.length === 0} onClick={replaceAll} style={{ height: 26, padding: "0 8px", borderRadius: 6, border: "1px solid var(--border)", fontSize: 11, color: "var(--text-2)", opacity: findMatches.length === 0 ? 0.35 : 1 }}>All</button>
            </div>
          )}
        </div>
      )}
      <input
        ref={titleRef}
        class="doc-title"
        value={title}
        placeholder="Untitled"
        readOnly={locked}
        onInput={(e) => commit((e.currentTarget as HTMLInputElement).value, blocks)}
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
          const parsed = enhancePastedBlocks(markdownToBlocks(bodyText), htmlClip);
          const bodyEmpty = blocks.length === 1 && blocks[0].type === "paragraph" && !blocks[0].text.trim() && !blocks[0].table;
          const nextBlocks = bodyEmpty ? parsed : [...parsed, ...blocks];
          commit(nextTitle, nextBlocks);
          const focusTarget = parsed[parsed.length - 1] ?? nextBlocks[0];
          if (focusTarget) requestAnimationFrame(() => focusBlock(focusTarget.id, "end"));
        }}
        onKeyDown={(e) => {
          if (e.isComposing) return;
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
      />

      {blocks.map((b, idx) => {
        const isSel = !!blockRange && idx >= blockRange.s && idx <= blockRange.e;
        const selCls = isSel ? `selected ${idx === blockRange.s ? "sel-first" : ""} ${idx === blockRange.e ? "sel-last" : ""}` : "";
        const handleInput = () => {
          clearArmedLink();
          const el = richRefs.current.get(b.id);
          if (!el) return;
          const md = htmlToInline(el.innerHTML);
          const sm = md.match(/(?:^|\s)\/([^\s/]{0,20})$/);
          if (sm) { setSlash({ id: b.id, q: sm[1], idx: 0 }); setLinkPick(null); }
          else if (slash?.id === b.id) setSlash(null);
          const lm = md.match(/(?:^|\s)\[\[([^\]\n]{0,40})$/);
          if (lm) { setLinkPick({ id: b.id, q: lm[1], idx: 0 }); setSlash(null); }
          else if (linkPick?.id === b.id) setLinkPick(null);
          const sc = b.type === "paragraph" ? markdownShortcut(md) : null;
          if (sc) {
            el.innerHTML = inlineToHtml(sc.rest);
            patchBlock(b.id, { type: sc.type, text: sc.rest, ...(sc.checked !== undefined ? { checked: sc.checked } : {}) });
            focusBlock(b.id, "end");
            return;
          }
          if (b.type === "paragraph" && md.trim() === "---") {
            patchBlock(b.id, { type: "divider", text: "" });
            return;
          }
          patchBlock(b.id, { text: md });
        };

        const handleKey = (e: KeyboardEvent) => {
          const mod = e.metaKey || e.ctrlKey;
          const plainBackspace = e.key === "Backspace" && !mod && !e.altKey;
          if (armedLinkRef.current) {
            const armed = armedLinkRef.current;
            const host = richRefs.current.get(b.id);
            const stillAtLink = !!host && armed.isConnected && host.contains(armed) && inlineBookmarkAtCaretEnd(host) === armed;
            if (plainBackspace && host && stillAtLink) {
              e.preventDefault();
              deleteInlineBookmark(host, armed);
              return;
            }
            if (!["Shift", "Control", "Alt", "Meta", "CapsLock"].includes(e.key)) clearArmedLink();
          }
          if (slash?.id === b.id) {
            if (e.key === "ArrowDown") { e.preventDefault(); setSlash((s) => s ? { ...s, idx: Math.min(slashItems.length - 1, s.idx + 1) } : null); return; }
            if (e.key === "ArrowUp") { e.preventDefault(); setSlash((s) => s ? { ...s, idx: Math.max(0, s.idx - 1) } : null); return; }
            if (e.key === "Enter" && slashItems[slash.idx]) { e.preventDefault(); applySlash(b.id, slashItems[slash.idx].id); return; }
            if (e.key === "Escape") { e.preventDefault(); setSlash(null); return; }
          }
          if (linkPick?.id === b.id) {
            const total = linkItems.length + (onCreateChild ? 1 : 0);
            if (e.key === "ArrowDown") { e.preventDefault(); setLinkPick((s) => s ? { ...s, idx: Math.min(Math.max(0, total - 1), s.idx + 1) } : null); return; }
            if (e.key === "ArrowUp") { e.preventDefault(); setLinkPick((s) => s ? { ...s, idx: Math.max(0, s.idx - 1) } : null); return; }
            if (e.key === "Enter") {
              e.preventDefault();
              if (linkItems[linkPick.idx]) insertNoteLink(b.id, linkItems[linkPick.idx]);
              else if (onCreateChild) {
                const ct = linkPick.q.trim();
                const cid = onCreateChild(note.id, ct, false);
                insertNoteLink(b.id, { id: cid, title: ct || "Untitled" });
                onOpenNote?.(cid);
              }
              return;
            }
            if (e.key === "Escape") { e.preventDefault(); setLinkPick(null); return; }
          }
          if (mod && e.altKey && e.code === "KeyT") { e.preventDefault(); patchBlock(b.id, { type: "todo", checked: b.checked ?? false }); focusBlock(b.id, "end"); return; }
          if (mod && e.key === "Enter" && b.type === "todo") { e.preventDefault(); patchBlock(b.id, { checked: !b.checked }); return; }
          if (mod && e.key.toLowerCase() === "b") { e.preventDefault(); execFmt("bold"); return; }
          if (mod && e.key.toLowerCase() === "i") { e.preventDefault(); execFmt("italic"); return; }
          if (mod && e.key.toLowerCase() === "u") { e.preventDefault(); execFmt("underline"); return; }
          if (e.key === "Tab") {
            e.preventDefault();
            const lvl = Math.min(4, Math.max(0, (b.level ?? 0) + (e.shiftKey ? -1 : 1)));
            patchBlock(b.id, { level: lvl });
            return;
          }
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            const el = richRefs.current.get(b.id);
            const cur = el ? htmlToInline(el.innerHTML) : b.text;
            if (cur === "" && b.type !== "paragraph") {
              if ((b.level ?? 0) > 0) {
                patchBlock(b.id, { level: (b.level ?? 1) - 1 });
                focusBlock(b.id, "start");
                return;
              }
              patchBlock(b.id, { type: "paragraph", level: 0 });
              focusBlock(b.id, "start");
              return;
            }
            const isList = b.type === "bullet" || b.type === "numbered" || b.type === "todo";
            insertAfter(b.id, () => ({
              ...emptyBlock(isList ? b.type : "paragraph"),
              ...(isList && b.level ? { level: b.level } : {}),
            }));
          } else if (e.key === "Backspace") {
            const el = richRefs.current.get(b.id);
            if (el && !mod && !e.altKey) {
              const link = inlineBookmarkAtCaretEnd(el);
              if (link) {
                e.preventDefault();
                armLinkForDeletion(link);
                return;
              }
            }
            const cur = el ? htmlToInline(el.innerHTML) : b.text;
            if (cur === "") {
              e.preventDefault();
              if ((b.level ?? 0) > 0) {
                patchBlock(b.id, { level: (b.level ?? 1) - 1 });
                focusBlock(b.id, "start");
              } else if (b.type !== "paragraph") {
                patchBlock(b.id, { type: "paragraph", level: 0 });
                focusBlock(b.id, "start");
              } else {
                deleteBlock(b.id);
              }
            }
          } else if (e.key === "ArrowUp" && idx > 0) {
            const s = window.getSelection();
            if (s && s.isCollapsed && s.anchorOffset === 0) { e.preventDefault(); focusBlock(blocks[idx - 1].id, "end"); }
          } else if (e.key === "ArrowDown" && idx < blocks.length - 1) {
            const el = richRefs.current.get(b.id);
            const s = window.getSelection();
            if (el && s && s.isCollapsed && s.anchorOffset >= (el.textContent?.length ?? 0)) { e.preventDefault(); focusBlock(blocks[idx + 1].id, "start"); }
          }
        };

        const hint = b.type === "paragraph" && idx === 0 ? "Type / for blocks, or paste Markdown / images…" : undefined;

        return (
          <div key={b.id} data-bidx={idx} class={`blk ${selCls}`} style={b.level ? { paddingLeft: 8 + b.level * 22 } : undefined}>
            {!locked && (
              <div class={`blk-gutter${blockMenu?.id === b.id ? " open" : ""}`}>
                <button type="button" class="gutter-btn" title="Add block" onClick={() => insertAfter(b.id, () => emptyBlock())}><IconPlus size={12} /></button>
                <button
                  type="button"
                  class="gutter-btn"
                  title="Block menu"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    const rect = e.currentTarget.getBoundingClientRect();
                    setBlockMenu((cur) => cur?.id === b.id ? null : {
                      id: b.id,
                      x: Math.max(8, Math.min(rect.left, window.innerWidth - 180)),
                      y: Math.min(rect.bottom + 4, window.innerHeight - 210),
                    });
                  }}
                >
                  <IconDotsSixVertical size={13} />
                </button>
              </div>
            )}

            {(b.type === "paragraph" || b.type === "h1" || b.type === "h2" || b.type === "h3" || b.type === "h4") && (
              <Rich
                blockId={b.id} text={b.text} hint={hint}
                readOnly={locked}
                cls={b.type === "paragraph" ? "" : `b-${b.type}`}
                regRef={(el) => { if (el) richRefs.current.set(b.id, el); else richRefs.current.delete(b.id); }}
                onInput={handleInput} onKeyDown={handleKey} onPaste={(e) => handlePaste(b.id, e)} resolveNoteLink={resolveNoteLink}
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
              const glyphs = BULLET_GLYPHS[bulletStyle] ?? BULLET_GLYPHS.dot;
              const bulletChar = glyphs[lvl % 3];
              return (
                <div class="b-list">
                  {b.type === "bullet" && !locked && onBulletStyle ? (
                    <button
                      type="button"
                      tabIndex={-1}
                      class="b-marker b-marker-btn"
                      aria-label="Change bullet icon"
                      title="Change bullet icon"
                      style={{ fontSize: "1.35em", lineHeight: 1.05 }}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={(e) => {
                        const rect = (e.currentTarget as HTMLButtonElement).getBoundingClientRect();
                        setBulletPick((cur) => cur ? null : { x: rect.left, y: rect.bottom + 6 });
                      }}
                    >
                      {bulletChar}
                    </button>
                  ) : (
                    <span
                      class="b-marker"
                      style={b.type === "bullet" ? { fontSize: "1.35em", lineHeight: 1.05 } : undefined}
                    >
                      {b.type === "bullet" ? bulletChar : `${num}.`}
                    </span>
                  )}
                  <Rich
                    blockId={b.id} text={b.text} cls="flex-1" readOnly={locked}
                    regRef={(el) => { if (el) richRefs.current.set(b.id, el); else richRefs.current.delete(b.id); }}
                    onInput={handleInput} onKeyDown={handleKey} onPaste={(e) => handlePaste(b.id, e)} resolveNoteLink={resolveNoteLink}
                  />
                </div>
              );
            })()}
            {b.type === "todo" && (
              <div class={`b-todo ${b.checked ? "done" : ""}`}>
                <input type="checkbox" disabled={locked} checked={!!b.checked} onChange={(e) => patchBlock(b.id, { checked: (e.currentTarget as HTMLInputElement).checked })} />
                <Rich
                  blockId={b.id} text={b.text} readOnly={locked}
                  regRef={(el) => { if (el) richRefs.current.set(b.id, el); else richRefs.current.delete(b.id); }}
                  onInput={handleInput} onKeyDown={handleKey} onPaste={(e) => handlePaste(b.id, e)} resolveNoteLink={resolveNoteLink}
                />
              </div>
            )}
            {b.type === "quote" && (
              <div class="b-quote">
                <Rich
                  blockId={b.id} text={b.text} readOnly={locked}
                  regRef={(el) => { if (el) richRefs.current.set(b.id, el); else richRefs.current.delete(b.id); }}
                  onInput={handleInput} onKeyDown={handleKey} onPaste={(e) => handlePaste(b.id, e)} resolveNoteLink={resolveNoteLink}
                />
              </div>
            )}
            {b.type === "callout" && (
              <div class="b-callout">
                <Rich
                  blockId={b.id} text={b.text} readOnly={locked}
                  regRef={(el) => { if (el) richRefs.current.set(b.id, el); else richRefs.current.delete(b.id); }}
                  onInput={handleInput} onKeyDown={handleKey} onPaste={(e) => handlePaste(b.id, e)} resolveNoteLink={resolveNoteLink}
                />
              </div>
            )}
            {b.type === "divider" && <div class="b-divider" />}
            {b.type === "code" && (
              <CodeBlock
                block={b}
                locked={locked}
                onUnlock={onUnlockNote}
                onPatch={(p) => patchBlock(b.id, p)}
                onDelete={() => deleteBlock(b.id)}
                regRef={(el) => { if (el) taRefs.current.set(b.id, el); else taRefs.current.delete(b.id); }}
              />
            )}
            {b.type === "table" && <TableBlock block={b} locked={locked} onPatch={(p) => patchBlock(b.id, p)} onCellSelect={setFmtBar} />}
            {b.type === "image" && <ImageBlock block={b} onPatch={(p) => patchBlock(b.id, p)} onDelete={() => deleteBlock(b.id)} />}
            {b.type === "bookmark" && <BookmarkCard block={b} onDelete={() => deleteBlock(b.id)} />}

            {slash?.id === b.id && slashItems.length > 0 && (
              <div class="slash" onMouseDown={(e) => e.preventDefault()}>
                {slashItems.map((it, si) => (
                  <button
                    key={it.id}
                    type="button"
                    class={`slash-item ${si === slash.idx ? "active" : ""}`}
                    onMouseEnter={() => setSlash((s) => s ? { ...s, idx: si } : null)}
                    onClick={() => applySlash(b.id, it.id)}
                  >
                    <span>{it.label}</span>
                    {it.hint && <span class="slash-hint">{it.hint}</span>}
                  </button>
                ))}
              </div>
            )}
            {linkPick?.id === b.id && (
              <div
                class="slash"
                style={{ width: 236 }}
                onMouseDown={(e) => {
                  if ((e.target as HTMLElement).tagName !== "INPUT") e.preventDefault();
                }}
              >
                {linkPick.withInput && (
                  <div style={{ padding: "2px 2px 6px" }}>
                    <input
                      ref={linkInputRef}
                      value={linkPick.q}
                      placeholder="Search pages…"
                      onInput={(e) => setLinkPick((s) => s ? { ...s, q: (e.currentTarget as HTMLInputElement).value, idx: 0 } : null)}
                      onKeyDown={(e) => {
                        const total = linkItems.length + (onCreateChild ? 1 : 0);
                        if (e.key === "ArrowDown") { e.preventDefault(); setLinkPick((s) => s ? { ...s, idx: Math.min(Math.max(0, total - 1), s.idx + 1) } : null); }
                        else if (e.key === "ArrowUp") { e.preventDefault(); setLinkPick((s) => s ? { ...s, idx: Math.max(0, s.idx - 1) } : null); }
                        else if (e.key === "Enter") {
                          e.preventDefault();
                          if (linkItems[linkPick.idx]) insertNoteLink(b.id, linkItems[linkPick.idx]);
                          else if (onCreateChild) {
                            const ct = linkPick.q.trim();
                            const cid = onCreateChild(note.id, ct, false);
                            insertNoteLink(b.id, { id: cid, title: ct || "Untitled" }, true);
                            onOpenNote?.(cid);
                          }
                        } else if (e.key === "Escape") { e.preventDefault(); setLinkPick(null); focusBlock(b.id, "end"); }
                      }}
                      style={{
                        width: "100%", height: 26, borderRadius: 6,
                        border: "1px solid var(--border)", background: "var(--bg)",
                        padding: "0 8px", fontSize: 12, color: "var(--text)", outline: "none",
                      }}
                    />
                  </div>
                )}
                {linkItems.map((n, li) => (
                  <button
                    key={n.id}
                    type="button"
                    class={`slash-item ${li === linkPick.idx ? "active" : ""}`}
                    onMouseEnter={() => setLinkPick((s) => s ? { ...s, idx: li } : null)}
                    onClick={() => insertNoteLink(b.id, n)}
                  >
                    <PageIcon id={n.icon} fallback={defaultNoteIcon} />
                    <span>{n.title.trim() || "Untitled"}</span>
                  </button>
                ))}
                {onCreateChild && (
                  <button
                    type="button"
                    class={`slash-item ${linkPick.idx === linkItems.length ? "active" : ""}`}
                    onMouseEnter={() => setLinkPick((s) => s ? { ...s, idx: linkItems.length } : null)}
                    onClick={() => {
                      const ct = linkPick.q.trim();
                      const cid = onCreateChild(note.id, ct, false);
                      insertNoteLink(b.id, { id: cid, title: ct || "Untitled" }, true);
                      onOpenNote?.(cid);
                    }}
                  >
                    <span>+ {linkPick.q.trim() ? `New child “${linkPick.q.trim()}”` : "New child page"}</span>
                  </button>
                )}
              </div>
            )}
          </div>
        );
      })}

      {!locked && blockMenu && (() => {
        const b = blocks.find((x) => x.id === blockMenu.id);
        const idx = b ? blocks.findIndex((x) => x.id === b.id) : -1;
        if (!b || idx < 0) return null;
        const canCopyBlock = (b.type === "paragraph" || b.type === "h1" || b.type === "h2" || b.type === "h3" || b.type === "h4" || b.type === "bullet" || b.type === "numbered" || b.type === "todo" || b.type === "quote" || b.type === "callout") && b.text.trim() !== "";
        const hasCopy = b.text.includes("<copy>");
        return (
          <div class="menu" style={{ left: blockMenu.x, top: blockMenu.y }} onPointerDown={(e) => e.stopPropagation()}>
            {b.type === "table" && (() => {
              const tbl = b.table ?? { headers: ["Column 1", "Column 2"], rows: [["", ""]] };
              return (
                <>
                  <button type="button" class="menu-item" onClick={() => {
                    patchBlock(b.id, { table: { headers: tbl.headers, rows: [...tbl.rows, tbl.headers.map(() => "")] } });
                    setBlockMenu(null);
                  }}>
                    <IconPlus size={12} /><span class="m-lbl">Add row</span>
                  </button>
                  <button type="button" class="menu-item" onClick={() => {
                    patchBlock(b.id, { table: { headers: [...tbl.headers, `Col ${tbl.headers.length + 1}`], rows: tbl.rows.map((r) => [...r, ""]) } });
                    setBlockMenu(null);
                  }}>
                    <IconPlus size={12} /><span class="m-lbl">Add column</span>
                  </button>
                  {tbl.headers.length > 1 && (
                    <button type="button" class="menu-item" onClick={() => {
                      patchBlock(b.id, { table: { headers: tbl.headers.slice(0, -1), rows: tbl.rows.map((r) => r.slice(0, -1)) } });
                      setBlockMenu(null);
                    }}>
                      <IconTrash size={12} /><span class="m-lbl">Delete last column</span>
                    </button>
                  )}
                  <div class="menu-sep" />
                </>
              );
            })()}
            <button type="button" class="menu-item" onClick={() => {
              insertAfter(b.id, () => ({ ...b, id: uid() }));
              setBlockMenu(null);
            }}>
              <IconCopy size={12} /><span class="m-lbl">Duplicate</span>
            </button>
            {b.type === "image" && b.url && (
              <>
                <button type="button" class="menu-item" onClick={() => {
                  const src = b.url!;
                  setBlockMenu(null);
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
                        return;
                      }
                    } catch { /* fallback to URL copy */ }
                    await navigator.clipboard.writeText(src).catch(() => {});
                  })();
                }}>
                  <IconCopy size={12} /><span class="m-lbl">Copy image</span>
                </button>
                <button type="button" class="menu-item" onClick={() => {
                  const src = b.url!;
                  setBlockMenu(null);
                  void navigator.clipboard.writeText(src).catch(() => {});
                }}>
                  <IconCopy size={12} /><span class="m-lbl">Copy image link</span>
                </button>
              </>
            )}
            {canCopyBlock && (
              <button type="button" class="menu-item" onClick={() => {
                const nextText = hasCopy ? b.text.replace(/<\/?copy>/g, "") : `<copy>${b.text}</copy>`;
                patchBlock(b.id, { text: nextText });
                requestAnimationFrame(() => {
                  const el = richRefs.current.get(b.id);
                  if (el) el.innerHTML = inlineToHtml(nextText);
                });
                setBlockMenu(null);
              }}>
                <IconCopy size={12} /><span class="m-lbl">{hasCopy ? "Remove copyable" : "Make copyable"}</span>
              </button>
            )}
            <button type="button" class="menu-item" disabled={idx === 0} style={idx === 0 ? { opacity: 0.4, pointerEvents: "none" } : undefined} onClick={() => {
              const next = [...blocks];
              [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
              commit(title, next);
              setBlockMenu(null);
            }}>
              <span class="m-lbl">Move up</span>
            </button>
            <button type="button" class="menu-item" disabled={idx >= blocks.length - 1} style={idx >= blocks.length - 1 ? { opacity: 0.4, pointerEvents: "none" } : undefined} onClick={() => {
              const next = [...blocks];
              [next[idx + 1], next[idx]] = [next[idx], next[idx + 1]];
              commit(title, next);
              setBlockMenu(null);
            }}>
              <span class="m-lbl">Move down</span>
            </button>
            <div class="menu-sep" />
            <button type="button" class="menu-item danger" onClick={() => { deleteBlock(b.id); setBlockMenu(null); }}>
              <IconTrash size={12} /><span class="m-lbl">Delete</span>
            </button>
          </div>
        );
      })()}

      {toolbarPosition && (
        <div class="fmt-bar" role="toolbar" aria-label={locked ? "Locked text selection" : "Text formatting"}
          style={{ left: toolbarPosition.x, top: toolbarPosition.y }} onMouseDown={(e) => e.preventDefault()}>
          {locked ? (
            <button type="button" class="fmt-unlock" onClick={unlockSelection}>
              <IconLock size={12} />
              Unlock to edit
            </button>
          ) : (
            <>
              <button type="button" onClick={() => execFmt("bold")}><b>B</b></button>
              <button type="button" onClick={() => execFmt("italic")}><i>I</i></button>
              <button type="button" onClick={() => execFmt("underline")}><u>U</u></button>
              <button type="button" onClick={() => execFmt("strikeThrough")}><s>S</s></button>
              <button type="button" title="Make copyable" onClick={() => execFmt("copy")}><IconCopy size={11} /></button>
            </>
          )}
        </div>
      )}

      <div class="dead-zone" onClick={() => {
        if (locked) return;
        const last = blocks[blocks.length - 1];
        if (last && last.type === "paragraph" && !last.text) focusBlock(last.id, "end");
        else insertAfter(last?.id ?? "", () => emptyBlock());
      }} />
      {bulletPick && onBulletStyle && (
        <>
          <div class="bullet-pick-backdrop" onMouseDown={() => setBulletPick(null)} />
          <div
            class="bullet-pick-menu"
            role="menu"
            aria-label="Choose bullet icon"
            onKeyDown={(e) => { if (e.key === "Escape") setBulletPick(null); }}
            style={{
              left: `${Math.min(Math.max(8, bulletPick.x - 8), window.innerWidth - 260)}px`,
              top: `${Math.min(bulletPick.y, window.innerHeight - 48)}px`,
            }}
          >
            {(Object.keys(BULLET_GLYPHS) as BulletStyle[]).map((style) => {
              const active = bulletStyle === style;
              return (
                <button
                  key={style}
                  type="button"
                  role="menuitemradio"
                  aria-checked={active}
                  title={style[0].toUpperCase() + style.slice(1)}
                  class={`bullet-pick-btn ${active ? "active" : ""}`}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    onBulletStyle(style);
                    setBulletPick(null);
                  }}
                >
                  {BULLET_GLYPHS[style][0]}
                </button>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
