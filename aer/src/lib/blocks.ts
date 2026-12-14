export type BlockType =
  | "paragraph" | "h1" | "h2" | "h3" | "h4"
  | "bullet" | "numbered" | "todo" | "quote" | "callout"
  | "divider" | "code" | "table" | "image" | "bookmark";

export interface TableData {
  headers: string[];
  rows: string[][];
}

export interface Block {
  id: string;
  type: BlockType;
  text: string;
  language?: string;
  checked?: boolean;
  level?: number;
  wrap?: boolean;
  codeHeight?: number;
  table?: TableData;
  url?: string;
}

export interface Tag {
  id: string;
  name: string;
}

export interface Note {
  id: string;
  title: string;
  body: string;
  tags: string[];
  favorite: boolean;
  pinned: boolean;
  parentId?: string | null;
  icon?: string | null;
  wide?: boolean | null;
  locked?: boolean;
  createdAt: number;
  updatedAt: number;
  deletedAt?: number | null;
  pendingRemote?: boolean;
}

export const uid = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export function isNoteEmpty(n: Pick<Note, "title" | "body" | "tags" | "deletedAt">): boolean {
  if (n.deletedAt) return false;
  if (n.title.trim() !== "") return false;
  if (n.tags && n.tags.length > 0) return false;
  return n.body.trim() === "";
}

export function resolveNewNote(
  notes: Note[],
  activeId: string | null,
  makeEmpty: () => Note,
): { notes: Note[]; targetId: string; reused: boolean; wasActive: boolean } {
  let best: Note | null = null;
  for (const n of notes) {
    if (!isNoteEmpty(n)) continue;
    if (!best || n.createdAt > best.createdAt) best = n;
  }
  if (best) return { notes, targetId: best.id, reused: true, wasActive: activeId === best.id };
  const created = makeEmpty();
  return { notes: [created, ...notes], targetId: created.id, reused: false, wasActive: false };
}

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
      return { text: text.slice(0, lineStart) + text.slice(selEnd), caret: lineStart };
    }
    const marker = bullet ? bullet : `${Number(num) + 1}.`;
    const ins = `\n${indent}${marker} `;
    return { text: text.slice(0, selStart) + ins + text.slice(selEnd), caret: selStart + ins.length };
  }
  return null;
}

export const emptyBlock = (type: BlockType = "paragraph"): Block => ({
  id: uid(),
  type,
  text: "",
  ...(type === "todo" ? { checked: false } : {}),
  ...(type === "code" ? { language: "text" } : {}),
  ...(type === "table" ? { table: { headers: ["Column 1", "Column 2"], rows: [["", ""]] } } : {}),
});

export function detectFencedCode(text: string): { language: string; code: string } | null {
  const m = text.match(/^```([^\n`]*)[ \t]*\r?\n([\s\S]*?)\r?\n?```[ \t]*$/);
  if (!m) return null;
  if (/^[ \t]*```/m.test(m[2])) return null;
  return { language: m[1].trim() || "text", code: m[2].replace(/\r?\n$/, "") };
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
    if (node.nodeType === 3) { parts.push(node.textContent ?? ""); return; }
    if (node.nodeType !== 1) return;
    const elem = node as Element;
    const tag = elem.tagName.toLowerCase();
    if (tag === "br") { parts.push("\n"); return; }
    if (tag === "a") {
      const href = elem.getAttribute("href") ?? "";
      const label = (elem.textContent ?? "").replace(/\s+/g, " ").trim();
      if (/^(https?:\/\/|noto:\/\/note\/)/i.test(href) && label && label !== href) { parts.push(`[${label}](${href})`); return; }
    }
    const isBlock = tag === "p" || tag === "div" || tag === "li";
    if (isBlock && parts.length > 0 && !parts[parts.length - 1].endsWith("\n")) parts.push("\n");
    node.childNodes.forEach(walk);
    if (isBlock && parts.length > 0 && !parts[parts.length - 1].endsWith("\n")) parts.push("\n");
  };
  el.childNodes.forEach(walk);
  return parts.join("").replace(/\n{3,}/g, "\n\n").trim();
}

export function extractHtmlTable(html: string): TableData | null {
  if (!html || typeof DOMParser === "undefined") return null;
  const doc = new DOMParser().parseFromString(html, "text/html");
  const tables = doc.querySelectorAll("table");
  if (tables.length !== 1) return null;
  const table = tables[0];
  const tableText = (table.textContent ?? "").trim();
  if (!tableText) return null;
  const clone = doc.body.cloneNode(true) as HTMLElement;
  clone.querySelectorAll("table").forEach((t) => t.remove());
  if ((clone.textContent ?? "").trim().length > 0) return null;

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

export function detectTable(text: string): TableData | null {
  const lines = text.split("\n").map((l) => l.trimEnd()).filter((l) => l.trim().length > 0);
  if (lines.length < 3 || !/^\|.*\|$/.test(lines[0].trim())) return null;
  if (!lines[1].includes("-") || !/^\|?[\s:|\-.]+\|?$/.test(lines[1].trim())) return null;
  const headers = splitPipeRow(lines[0]);
  if (headers.length < 2) return null;
  const { rows, nextIdx } = collectMarkdownTableRows(lines, 2, headers.length);
  return rows.length && nextIdx === lines.length ? { headers, rows } : null;
}

export function markdownShortcut(line: string): { type: BlockType; rest: string; checked?: boolean } | null {
  const h = line.match(/^(#{1,4}) (.*)$/);
  if (h) return { type: `h${h[1].length}` as BlockType, rest: h[2] };
  const bareTodo = line.match(/^\[([ xX]?)\] (.*)$/);
  if (bareTodo) return { type: "todo", rest: bareTodo[2], checked: bareTodo[1].toLowerCase() === "x" };
  const todo = line.match(/^[-*] \[([ xX])\] (.*)$/);
  if (todo) return { type: "todo", rest: todo[2], checked: todo[1].toLowerCase() === "x" };
  const b = line.match(/^[-*] (.*)$/);
  if (b) return { type: "bullet", rest: b[1] };
  const n = line.match(/^\d+\. (.*)$/);
  if (n) return { type: "numbered", rest: n[1] };
  const callout = line.match(/^> \[!NOTE\] (.*)$/i);
  if (callout) return { type: "callout", rest: callout[1] };
  const q = line.match(/^> (.*)$/);
  if (q) return { type: "quote", rest: q[1] };
  return null;
}

export const BARE_URL_RE = /^https?:\/\/[^\s<>"'`]+$/i;

export function domainOf(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; }
}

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

export function enhancePastedBlocks(parsed: Block[], html: string): Block[] {
  const imgs = extractHtmlImages(html);
  let imgIdx = 0;
  return parsed.map((b) => {
    const t = b.text.trim();
    if (b.type === "paragraph" && IMG_NAME_RE.test(t) && imgIdx < imgs.length) {
      const im = imgs[imgIdx++];
      return { ...b, type: "image", text: im.alt || t, url: im.src };
    }
    if (b.type === "paragraph" || b.type === "bullet" || b.type === "numbered") {
      const m = t.match(/^(https?:\/\/[^\s<>"'`]+)(?:\s+(.+))?$/i);
      if (m) {
        const [, u, rest] = m;
        if (!rest) return { ...b, type: "bookmark", text: domainOf(u), url: u };
        if (rest.length <= 60) return { ...b, type: "bookmark", text: `${domainOf(u)} · ${rest.trim()}`, url: u };
      }
    }
    return b;
  });
}

export function blocksToMarkdown(blocks: Block[]): string {
  const lines: string[] = [];
  let num = 0;
  for (const b of blocks) {
    switch (b.type) {
      case "h1": lines.push(`# ${b.text}`); break;
      case "h2": lines.push(`## ${b.text}`); break;
      case "h3": lines.push(`### ${b.text}`); break;
      case "h4": lines.push(`#### ${b.text}`); break;
      case "bullet": lines.push(`${"  ".repeat(b.level ?? 0)}- ${b.text}`); break;
      case "numbered": num++; lines.push(`${"  ".repeat(b.level ?? 0)}${num}. ${b.text}`); break;
      case "todo": lines.push(`${"  ".repeat(b.level ?? 0)}- [${b.checked ? "x" : " "}] ${b.text}`); break;
      case "quote": lines.push(`> ${b.text}`); break;
      case "callout": lines.push(`> [!NOTE] ${b.text}`); break;
      case "divider": lines.push("---"); break;
      case "code": lines.push(`\`\`\`${b.language ?? "text"}`, b.text, "```"); break;
      case "table":
        if (b.table) {
          const escCell = (c: string) => c.replace(/\r\n?|\n/g, "<br>");
          lines.push(`| ${b.table.headers.map(escCell).join(" | ")} |`, `| ${b.table.headers.map(() => "---").join(" | ")} |`);
          for (const r of b.table.rows) lines.push(`| ${r.map(escCell).join(" | ")} |`);
        }
        break;
      case "image": lines.push(`![${b.text}](${b.url ?? ""})`); break;
      case "bookmark": lines.push(`[${b.text || b.url}](${b.url ?? ""})`); break;
      default: lines.push(b.text);
    }
    if (b.type !== "numbered") num = 0;
    lines.push("");
  }
  return lines.join("\n").trimEnd();
}

export function markdownToBlocks(md: string): Block[] {
  const blocks: Block[] = [];
  const lines = md.replace(/\r\n?/g, "\n").split("\n");
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.startsWith("```")) {
      const lang = line.slice(3).trim() || "text";
      const buf: string[] = [];
      i++;
      while (i < lines.length && !lines[i].startsWith("```")) buf.push(lines[i++]);
      i++;
      blocks.push({ id: uid(), type: "code", text: buf.join("\n"), language: lang });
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
    const sc = markdownShortcut(line.trimStart());
    if (sc && line.trim() !== "") {
      const isList = sc.type === "bullet" || sc.type === "numbered" || sc.type === "todo";
      blocks.push({ id: uid(), type: sc.type, text: sc.rest, ...(sc.checked !== undefined ? { checked: sc.checked } : {}), ...(isList && indentLvl > 0 ? { level: indentLvl } : {}) });
    } else if (/^---+$/.test(line.trim())) {
      blocks.push({ id: uid(), type: "divider", text: "" });
    } else if (line.trim() !== "") {
      const img = line.trim().match(/^!\[([^\]]*)\]\((\S+?)\)$/);
      if (img) blocks.push({ id: uid(), type: "image", text: img[1], url: img[2] });
      else {
        const bm = line.trim().match(/^\[([^\]]+)\]\((https?:\S+?)\)$/);
        if (bm) blocks.push({ id: uid(), type: "bookmark", text: bm[1], url: bm[2] });
        else blocks.push({ id: uid(), type: "paragraph", text: line });
      }
    }
    i++;
  }
  return blocks.length ? blocks : [emptyBlock()];
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export const COPY_ICON_SVG = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>`;
export const CHECK_ICON_SVG = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`;

export function inlineToHtml(md: string): string {
  let out = esc(md);
  out = out.replace(/`([^`]+)`/g, "<code>$1</code>");
  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/~~(.+?)~~/g, "<del>$1</del>");
  out = out.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,;!?]|$)/g, "$1<em>$2</em>");
  out = out.replace(/\[([^\]]+)\]\((noto:\/\/note\/([^)\s]+))\)/g, '<a href="$2" data-note-link="$3" class="noto-page-link">$1</a>');
  out = out.replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2">$1</a>');
  out = out.replace(/&lt;(\/?)(u)&gt;/g, "<$1$2>");
  out = out.replace(
    /&lt;copy&gt;([\s\S]*?)&lt;\/copy&gt;/g,
    `<span data-copy="1" class="noto-copy-chip"><span data-copy-val="1">$1</span><button type="button" data-copy-btn="1" contenteditable="false" title="Copy" aria-label="Copy">${COPY_ICON_SVG}</button></span>`,
  );
  return out;
}

export function htmlToInline(html: string): string {
  const div = document.createElement("div");
  div.innerHTML = html;
  const walk = (n: Node): string => {
    if (n.nodeType === 3) return (n.textContent ?? "").replace(/\u00a0/g, " ");
    if (n.nodeType !== 1) return "";
    const el = n as HTMLElement;
    const t = el.tagName.toLowerCase();
    if (t === "br") return "\n";
    if (el.hasAttribute("data-note-link-icon")) return "";
    if (el.getAttribute("data-copy-btn") === "1" || t === "button") return "";
    const inner = Array.from(el.childNodes).map(walk).join("");
    if (!inner) return "";
    if (el.getAttribute("data-copy") === "1") return `<copy>${inner}</copy>`;
    if (t === "strong" || t === "b") return `**${inner}**`;
    if (t === "em" || t === "i") return `*${inner}*`;
    if (t === "del" || t === "s") return `~~${inner}~~`;
    if (t === "u") return `<u>${inner}</u>`;
    if (t === "code") return `\`${inner}\``;
    if (t === "a") return `[${inner}](${el.getAttribute("href") ?? inner})`;
    if (t === "div" || t === "p") return `\n${inner}`;
    return inner;
  };
  return Array.from(div.childNodes).map(walk).join("").replace(/^\n/, "");
}
