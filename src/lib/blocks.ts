import type { Block, BlockType, Note } from "./types";
import { uid } from "./utils";
import { codeFenceInfo, parseCodeFenceInfo } from "./codeFence";

export { detectFencedCode } from "./codeFence";

/** Title attribute that marks a standalone link line as a bookmark card (vs. an inline mention). */
export const BOOKMARK_MARK = "bookmark";

export function emptyBlock(type: BlockType = "paragraph"): Block {
  const base: Block = { id: uid(), type, text: "" };
  if (type === "code") base.language = "text";
  if (type === "todo") base.checked = false;
  if (type === "table")
    base.table = { headers: ["Name", "Value"], rows: [["", ""]] };
  return base;
}

export function welcomeNote(): Note {
  const now = Date.now();
  return {
    id: uid(),
    title: "Welcome to Noteworthy",
    tags: ["getting-started"],
    favorite: true,
    pinned: false,
    icon: null,
    folderId: null,
    createdAt: now,
    updatedAt: now,
    blocks: [
      { id: uid(), type: "h1", text: "Markdown underneath. Beautiful blocks on top." },
      { id: uid(), type: "paragraph", text: "This is Noto — a Markdown notes app backed by Google Drive. Press / in any empty block to open the slash menu, or type Markdown like # , - , [] , > , ``` directly." },
      { id: uid(), type: "h2", text: "Try the essentials" },
      { id: uid(), type: "todo", text: "Press / and insert a Todo — tick it off with click or Cmd+Enter", checked: false },
      { id: uid(), type: "bullet", text: "Bulleted lists nest with Tab and outdent with Shift+Tab" },
      { id: uid(), type: "numbered", text: "Numbered lists renumber automatically" },
      { id: uid(), type: "quote", text: "Quotes are for the lines worth keeping." },
      { id: uid(), type: "code", text: 'echo "fast, local, markdown-first"\nnoto open welcome.md', language: "bash" },
      { id: uid(), type: "divider", text: "" },
      { id: uid(), type: "h2", text: "Modular tables" },
      { id: uid(), type: "table", text: "", table: { headers: ["Environment", "Base URL"], rows: [["Dev", "https://api.local/dev"], ["Prod (US)", "https://api.example.com/us"]] } },
      { id: uid(), type: "paragraph", text: "Paste a URL like https://example.com and Noto can turn it into a mention, a bookmark card, a plain link, or ask you each time — your call in Settings." },
    ],
  };
}

/** Convert a line of text typed at block start into a block type (Markdown shortcuts). */
export function markdownShortcut(text: string): { type: BlockType; rest: string; extra?: Partial<Block> } | null {
  if (/^#{1,6}\s/.test(text)) {
    const level = text.match(/^#+/)![0].length;
    const map = ["h1", "h2", "h3", "h4", "h5", "h6"] as BlockType[];
    return { type: map[level - 1], rest: text.replace(/^#{1,6}\s/, "") };
  }
  if (/^```(\w*)\s?$/.test(text)) {
    const lang = text.replace(/```/g, "").trim() || "text";
    return { type: "code", rest: "", extra: { language: lang } };
  }
  if (/^>\s/.test(text)) return { type: "quote", rest: text.replace(/^>\s/, "") };
  const bareTodo = text.match(/^\[([ xX]?)\](?:\s(.*)|$)$/);
  if (bareTodo) {
    return { type: "todo", rest: bareTodo[2] ?? "", extra: { checked: bareTodo[1].toLowerCase() === "x" } };
  }
  const todo = text.match(/^[-*]\s?\[([ xX])\](?:\s(.*)|$)$/);
  if (todo) {
    return { type: "todo", rest: todo[2] ?? "", extra: { checked: todo[1].toLowerCase() === "x" } };
  }
  if (/^-\s/.test(text) || /^\*\s/.test(text)) return { type: "bullet", rest: text.replace(/^[-*]\s/, "") };
  if (/^\d+\.\s/.test(text)) return { type: "numbered", rest: text.replace(/^\d+\.\s/, "") };
  if (/^---+\s?$/.test(text)) return { type: "divider", rest: "" };
  if (/^\|\s?.*\|\s?$/.test(text) && text.includes("|")) return null;
  return null;
}

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * Junk-note predicate for the cleanup job: no real title and no real content.
 * A titled note with an empty body is a draft, not junk — it is kept.
 */
export function isJunkNote(title: string, bodyMd: string): boolean {
  return (title === "" || title === "Untitled") && isEffectivelyEmpty(bodyMd);
}

export interface EmptyCheckNote {
  id: string;
  title: string;
  body?: string;
  blocks?: Block[];
  tags?: string[];
  deletedAt?: number | null;
  createdAt: number;
}

/** True only when a non-trashed note has blank title, no tags, and no body/blocks/images. */
export function isNoteEmpty(n: EmptyCheckNote): boolean {
  if (n.deletedAt) return false;
  if (n.title.trim() !== "") return false;
  if (n.tags && n.tags.length > 0) return false;
  if (n.body !== undefined) return n.body.trim() === "";
  if (n.blocks && n.blocks.length > 0) {
    if (n.blocks.length > 1) return false;
    const b = n.blocks[0];
    return b.type === "paragraph" && b.text.trim() === "" && !b.url && !b.table;
  }
  return true;
}

/**
 * Shared atomic check-and-create for "New note":
 * reuses the most recently created empty non-trashed note if any exists,
 * otherwise creates one via `makeEmpty`. Leaves all other notes untouched.
 */
export function resolveNewNote<T extends EmptyCheckNote>(
  notes: T[],
  activeId: string | null,
  makeEmpty: () => T,
): { notes: T[]; targetId: string; reused: boolean; wasActive: boolean } {
  let best: T | null = null;
  for (const n of notes) {
    if (!isNoteEmpty(n)) continue;
    if (!best || n.createdAt > best.createdAt) best = n;
  }
  if (best) {
    return { notes, targetId: best.id, reused: true, wasActive: activeId === best.id };
  }
  const created = makeEmpty();
  return { notes: [created, ...notes], targetId: created.id, reused: false, wasActive: false };
}

/** Smart list continuation & Shift+Tab outdent inside code block textareas. */
export function codeListKey(
  text: string,
  selStart: number,
  selEnd: number,
  key: string,
  shiftKey: boolean,
): { text: string; caret: number } | null {
  const lineStart = text.lastIndexOf("\n", selStart - 1) + 1;
  const lineEndRaw = text.indexOf("\n", selEnd);
  const lineEnd = lineEndRaw === -1 ? text.length : lineEndRaw;
  const line = text.slice(lineStart, selStart);

  if (key === "Tab" && shiftKey) {
    const fullLine = text.slice(lineStart, lineEnd);
    const m = fullLine.match(/^(  |\t)/);
    if (!m) return { text, caret: selStart };
    const rm = m[1].length;
    return {
      text: text.slice(0, lineStart) + fullLine.slice(rm) + text.slice(lineEnd),
      caret: Math.max(lineStart, selStart - rm),
    };
  }
  if (key === "Enter" && !shiftKey && selStart === selEnd) {
    const m = line.match(/^([ \t]*)(?:([-*•])|(\d+)\.) (.*)$/);
    if (!m) return null;
    const [, indent, bullet, num, body] = m;
    if (body.trim() === "") {
      return {
        text: text.slice(0, lineStart) + text.slice(selEnd),
        caret: lineStart,
      };
    }
    const marker = bullet ? bullet : `${Number(num) + 1}.`;
    const ins = `\n${indent}${marker} `;
    return {
      text: text.slice(0, selStart) + ins + text.slice(selEnd),
      caret: selStart + ins.length,
    };
  }
  return null;
}

/** Extract real <img> elements from clipboard HTML (e.g. Notion/web copies). */
export function extractHtmlImages(html: string): { src: string; alt: string }[] {
  if (!html || typeof DOMParser === "undefined") return [];
  const doc = new DOMParser().parseFromString(html, "text/html");
  const out: { src: string; alt: string }[] = [];
  doc.querySelectorAll("img").forEach((img) => {
    const src = img.getAttribute("src") ?? "";
    if (!src || (!/^https?:\/\//i.test(src) && !/^data:image\//i.test(src))) return;
    out.push({ src, alt: img.getAttribute("alt") ?? "" });
  });
  return out;
}

const IMG_NAME_RE = /^[\w .()-]+\.(?:png|jpe?g|gif|webp|svg)$/i;
const BARE_URL_RE = /^https?:\/\/[^\s<>"'`]+$/i;

/**
 * Post-process pasted blocks:
 * - Replace plain image filename placeholders (e.g. Notion's "image.png") with actual <img> URLs from HTML.
 * - Convert standalone URL lines/bullets per the paste mode while keeping inline prose links intact:
 *   "mention" keeps the line as text with an inline [domain](url) link, "bookmark" makes a card block.
 */
export function enhancePastedBlocks(
  parsed: Block[],
  html: string,
  urlMode: "mention" | "bookmark" | null,
  getDomain: (url: string) => string,
): Block[] {
  const imgs = extractHtmlImages(html);
  let imgIdx = 0;
  return parsed.map((b) => {
    const t = b.text.trim();
    if (b.type === "paragraph" && IMG_NAME_RE.test(t) && imgIdx < imgs.length) {
      const im = imgs[imgIdx++];
      return { ...b, type: "image", text: im.alt || t, url: im.src };
    }
    if (urlMode && (b.type === "paragraph" || b.type === "bullet" || b.type === "numbered" || b.type === "todo")) {
      const m = t.match(/^(https?:\/\/[^\s<>"'`]+)(?:\s+(.+))?$/i);
      if (m) {
        const [, u, rest] = m;
        const label = getDomain(u) || u;
        if (urlMode === "bookmark" && b.type === "paragraph") {
          if (!rest) return { ...b, type: "bookmark", text: label, url: u };
          if (rest.length <= 60) return { ...b, type: "bookmark", text: rest.trim(), url: u };
        } else if (urlMode === "mention" || b.type !== "paragraph") {
          return { ...b, text: rest ? `[${label}](${u}) ${rest.trim()}` : `[${label}](${u})` };
        }
      }
    }
    return b;
  });
}
function splitPipeRow(row: string): string[] {
  const s = row.trim().replace(/^\|/, "").replace(/\|$/, "");
  const out: string[] = [];
  let cur = "";
  let bracket = 0;
  let paren = 0;
  let code = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "`" && s[i - 1] !== "\\") { code = !code; cur += ch; continue; }
    if (!code) {
      if (ch === "[" && s[i - 1] !== "\\") bracket++;
      else if (ch === "]" && s[i - 1] !== "\\" && bracket > 0) bracket--;
      else if (ch === "(" && s[i - 1] === "]") paren++;
      else if (ch === ")" && paren > 0) paren--;
      else if (ch === "|" && bracket === 0 && paren === 0 && s[i - 1] !== "\\") {
        out.push(cur.trim().replace(/<br\s*\/?>/gi, "\n"));
        cur = "";
        continue;
      }
    }
    cur += ch;
  }
  out.push(cur.trim().replace(/<br\s*\/?>/gi, "\n"));
  return out;
}

function collectMarkdownTableRows(lines: string[], startIdx: number, colCount: number): { rows: string[][]; nextIdx: number } {
  const rows: string[][] = [];
  let i = startIdx;
  while (i < lines.length) {
    const t = lines[i].trim();
    if (!t || !t.startsWith("|")) break;
    let buf = lines[i];
    i++;
    while (i < lines.length) {
      const next = lines[i];
      const nextTrim = next.trim();
      if (!nextTrim) break;
      const cellsSoFar = splitPipeRow(buf);
      if (cellsSoFar.length >= colCount && buf.trimEnd().endsWith("|")) break;
      buf += "\n" + next;
      i++;
    }
    const r = splitPipeRow(buf);
    while (r.length < colCount) r.push("");
    rows.push(r.slice(0, colCount));
  }
  return { rows, nextIdx: i };
}

function cellElementText(el: Element): string {
  const parts: string[] = [];
  const walk = (node: Node) => {
    if (node.nodeType === 3) {
      parts.push(node.textContent ?? "");
      return;
    }
    if (node.nodeType !== 1) return;
    const elem = node as Element;
    const tag = elem.tagName.toLowerCase();
    if (tag === "br") {
      parts.push("\n");
      return;
    }
    if (tag === "a") {
      const href = elem.getAttribute("href") ?? "";
      const label = (elem.textContent ?? "").replace(/\s+/g, " ").trim();
      if (/^(https?:\/\/|noto:\/\/note\/)/i.test(href) && label && label !== href) {
        parts.push(`[${label}](${href})`);
        return;
      }
    }
    const isBlock = tag === "p" || tag === "div" || tag === "li";
    if (isBlock && parts.length > 0 && !parts[parts.length - 1].endsWith("\n")) {
      parts.push("\n");
    }
    node.childNodes.forEach(walk);
    if (isBlock && parts.length > 0 && !parts[parts.length - 1].endsWith("\n")) {
      parts.push("\n");
    }
  };
  el.childNodes.forEach(walk);
  return parts.join("").replace(/\n{3,}/g, "\n\n").trim();
}

/** Extract a clean TableData when the clipboard HTML is primarily a <table>. */
export function extractHtmlTable(html: string): { headers: string[]; rows: string[][] } | null {
  if (!html || typeof DOMParser === "undefined") return null;
  const doc = new DOMParser().parseFromString(html, "text/html");
  const tables = doc.querySelectorAll("table");
  if (tables.length !== 1) return null;
  const table = tables[0];
  const tableText = (table.textContent ?? "").trim();
  if (!tableText) return null;
  const clone = doc.body.cloneNode(true) as HTMLElement;
  clone.querySelectorAll("table").forEach((t) => t.remove());
  const outsideText = (clone.textContent ?? "").trim();
  if (outsideText.length > 0) return null;

  const trs = Array.from(table.querySelectorAll("tr"));
  if (trs.length < 2) return null;
  const parsedRows = trs
    .map((tr) => Array.from(tr.querySelectorAll(":scope > th, :scope > td")).map(cellElementText))
    .filter((r) => r.length > 0);
  if (parsedRows.length < 2) return null;

  const headers = parsedRows[0];
  if (headers.length < 2) return null;
  const width = headers.length;
  const rows = parsedRows.slice(1).map((r) => {
    const copy = r.slice(0, width);
    while (copy.length < width) copy.push("");
    return copy;
  });
  return rows.length ? { headers, rows } : null;
}

/**
 * Detect a pasted Markdown table (header + delimiter + rows) → TableData.
 * Supports multi-line cells and empty cells.
 */
export function detectTable(text: string): { headers: string[]; rows: string[][] } | null {
  const lines = text.split("\n").map((l) => l.trimEnd()).filter((l) => l.trim().length > 0);
  if (lines.length < 3 || !/^\|.*\|$/.test(lines[0].trim())) return null;
  if (!lines[1].includes("-") || !/^\|?[\s:|\-.]+\|?$/.test(lines[1].trim())) return null;
  const headers = splitPipeRow(lines[0]);
  if (headers.length < 2) return null;
  const { rows, nextIdx } = collectMarkdownTableRows(lines, 2, headers.length);
  if (rows.length === 0 || nextIdx < lines.length) return null;
  return { headers, rows };
}
/**
 * True when a stored Markdown body carries no real content — only blank
 * lines, empty list markers, empty code fences, or empty table scaffolding.
 * Used to recognise never-titled notes for the Untitled migration.
 */
export function isEffectivelyEmpty(md: string): boolean {
  const stripped = md
    .replace(/```[\s\S]*?```/g, "")
    .replace(/[#>*`~\-+|[\]()!]/g, "")
    .replace(/\d+\./g, "")
    .replace(/\s+/g, "");
  return stripped.length === 0;
}

/**
 * Pure wrap/unwrap helper behind ⌘B / ⌘I / ⌘E.
 * Wraps the [start,end) range in before/after markers; unwraps if already
 * wrapped; with an empty range inserts an empty pair and parks the caret
 * between the markers so typing continues inside the formatting.
 */
export function toggleWrap(text: string, start: number, end: number, before: string, after: string = before) {
  const sel = text.slice(start, end);
  if (sel.length >= before.length + after.length && sel.startsWith(before) && sel.endsWith(after)) {
    const inner = sel.slice(before.length, sel.length - after.length);
    return { text: text.slice(0, start) + inner + text.slice(end), start, end: end - before.length - after.length };
  }
  if (start === end) {
    return { text: text.slice(0, start) + before + after + text.slice(end), start: start + before.length, end: start + before.length };
  }
  // Wrap AND expand the selection to cover the markers, so pressing the
  // shortcut again sees the markers and unwraps instead of stacking more.
  return {
    text: text.slice(0, start) + before + sel + after + text.slice(end),
    start,
    end: end + before.length + after.length,
  };
}

export const COPY_ICON_SVG = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>`;
export const CHECK_ICON_SVG = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`;

/** Inline markdown: `code`, **bold**, *italic*, [links](url), bare URLs. */
export function renderInline(text: string): string {
  let out = esc(text);
  out = out.replace(/`([^`]+)`/g, "<code class=\"rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]\">$1</code>");
  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/~~(.+?)~~/g, "<del>$1</del>");
  out = out.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,;!?]|$)/g, "$1<em>$2</em>");
  out = out.replace(/\[([^\]]+)\]\((noto:\/\/note\/([^)\s]+))\)/g, `<a href="$2" data-note-link="$3" class="noto-page-link">$1</a>`);
  out = out.replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, `<a href="$2" class="underline decoration-primary/40 underline-offset-2">$1</a>`);
  out = out.replace(/(^|\s)(https?:\/\/[^\s<]+)(?![^<]*>)/g, `$1<a href="$2" class="underline decoration-primary/40 underline-offset-2">$2</a>`);
  // Equations ($…$, tight): math-styled text.
  out = out.replace(
    /\$(?!\s)([^$\n]+?)(?<!\s)\$/g,
    `<span style="font-family: Georgia, 'Times New Roman', serif; font-style: italic; background: hsl(var(--muted)); border-radius: 4px; padding: 0 4px;">$1</span>`,
  );
  // Restore formatter-produced safe tags (u, mark, copy, single-prop color spans).
  // Everything else stays escaped: no script/style handlers can pass through.
  out = out
    .replace(/&lt;(\/?)(u|mark)&gt;/g, "<$1$2>")
    .replace(/&lt;copy&gt;([\s\S]*?)&lt;\/copy&gt;/g, `<span data-copy="1" class="noto-copy-chip"><span data-copy-val="1">$1</span><button type="button" data-copy-btn="1" contenteditable="false" title="Copy" aria-label="Copy">${COPY_ICON_SVG}</button></span>`)
    .replace(/&lt;span style="((?:color|background(?:-color)?):\s*[a-zA-Z0-9#(), .%]+)"&gt;/g, '<span style="$1">')
    .replace(/&lt;\/span&gt;/g, "</span>");
  return out;
}

export function blocksToMarkdown(title: string, blocks: Block[], includeTitle = true): string {
  const lines: string[] = includeTitle ? [`# ${title}`, ""] : [];
  let num = 0;
  for (const b of blocks) {
    switch (b.type) {
      case "h1": lines.push(`# ${b.text}`); break;
      case "h2": lines.push(`## ${b.text}`); break;
      case "h3": lines.push(`### ${b.text}`); break;
      case "h4": lines.push(`#### ${b.text}`); break;
      case "h5": lines.push(`##### ${b.text}`); break;
      case "h6": lines.push(`###### ${b.text}`); break;
      case "bullet": lines.push(`${"  ".repeat(b.level ?? 0)}- ${b.text}`); break;
      case "numbered": num++; lines.push(`${"  ".repeat(b.level ?? 0)}${num}. ${b.text}`); break;
      case "todo": lines.push(`${"  ".repeat(b.level ?? 0)}- [${b.checked ? "x" : " "}] ${b.text}`); break;
      case "quote": lines.push(`> ${b.text}`); break;
      case "callout": lines.push(`> [!NOTE] ${b.text}`); break;
      case "divider": lines.push("---"); break;
      case "code": lines.push(`\`\`\`${codeFenceInfo(b)}`, b.text, "```"); break;
      case "html": lines.push("```html", b.text, "```"); break;
      case "table":
        if (b.table) {
          const escCell = (c: string) => c.replace(/\r\n?|\n/g, "<br>");
          lines.push(`| ${b.table.headers.map(escCell).join(" | ")} |`, `| ${b.table.headers.map(() => "---").join(" | ")} |`);
          for (const r of b.table.rows) lines.push(`| ${r.map(escCell).join(" | ")} |`);
        }
        break;
      case "bookmark": lines.push(`[${b.text || b.url}](${b.url} "${BOOKMARK_MARK}")`); break;
      case "image": lines.push(`![${b.text}](${b.url})`); break;
      default: lines.push(b.text);
    }
    if (b.type !== "numbered") num = 0;
    lines.push("");
  }
  return lines.join("\n").trimEnd() + "\n";
}

export function markdownToBlocks(md: string, stripTitle?: string): Block[] {
  const blocks: Block[] = [];
  const lines = md.replace(/\r\n?/g, "\n").split("\n");
  let i = 0;
  // The title lives in its own column/input; a leading "# <title>" line is
  // the serialized title — drop it so save→reload never duplicates it.
  if (stripTitle && lines[0]?.trim() === `# ${stripTitle}`) i = 1;
  while (i < lines.length) {
    const line = lines[i];
    if (line.startsWith("```")) {
      const info = parseCodeFenceInfo(line.slice(3));
      const buf: string[] = [];
      i++;
      while (i < lines.length && !lines[i].startsWith("```")) buf.push(lines[i++]);
      i++;
      blocks.push({ id: uid(), type: "code", text: buf.join("\n"), ...info });
      continue;
    }
    if (/^\|.+\|$/.test(line.trim()) && /^\|?[\s:|-]+\|?[\s:|.-]*$/.test((lines[i + 1] ?? "").trim())) {
      const headers = splitPipeRow(line);
      const { rows, nextIdx } = collectMarkdownTableRows(lines, i + 2, headers.length);
      i = nextIdx;
      blocks.push({ id: uid(), type: "table", text: "", table: { headers, rows } });
      continue;
    }
    const indent = line.match(/^([ \t]*)/)?.[1].replace(/\t/g, "  ").length ?? 0;
    const indentLvl = Math.min(4, Math.floor(indent / 2));
    const trimmed = line.trimStart();
    const sc = markdownShortcut(trimmed);
    if (sc && line.trim() !== "") {
      const isList = sc.type === "bullet" || sc.type === "numbered" || sc.type === "todo";
      blocks.push({ id: uid(), type: sc.type, text: sc.rest, ...(sc.extra ?? {}), ...(isList && indentLvl > 0 ? { level: indentLvl } : {}) });
    } else if (/^---+$/.test(line.trim())) {
      blocks.push({ id: uid(), type: "divider", text: "" });
    } else if (line.trim() === "") {
      // Blank separator lines carry no content — never materialize a block.
    } else {
      // Bookmark cards and images must round-trip back to their block types.
      // A bare "[text](url)" line is a mention (inline chip) and stays a paragraph,
      // so you can always keep typing on the same line after reopening a note.
      const img = line.trim().match(/^!\[([^\]]*)\]\((\S+?)\)$/);
      if (img) {
        blocks.push({ id: uid(), type: "image", text: img[1], url: img[2] });
      } else {
        const bm = line.trim().match(new RegExp(`^\\[([^\\]]+)\\]\\((https?:\\S+?) "${BOOKMARK_MARK}"\\)$`));
        if (bm) {
          blocks.push({ id: uid(), type: "bookmark", text: bm[1], url: bm[2] });
        } else {
          blocks.push({ id: uid(), type: "paragraph", text: line });
        }
      }
    }
    i++;
  }
  return blocks.length ? blocks : [emptyBlock()];
}
