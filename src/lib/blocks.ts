import type { Block, BlockType, Note } from "./types";
import { uid } from "./utils";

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
      { id: uid(), type: "paragraph", text: "This is Noto — a fast, local-first notes app. Press / in any empty block to open the slash menu, or type Markdown like # , - , [] , > , ``` directly." },
      { id: uid(), type: "h2", text: "Try the essentials" },
      { id: uid(), type: "todo", text: "Press / and insert a Todo — tick it off with click or Cmd+Enter", checked: false },
      { id: uid(), type: "bullet", text: "Bulleted lists nest with Tab and outdent with Shift+Tab" },
      { id: uid(), type: "numbered", text: "Numbered lists renumber automatically" },
      { id: uid(), type: "quote", text: "Quotes are for the lines worth keeping." },
      { id: uid(), type: "code", text: 'echo "fast, local, markdown-first"\nnoto open welcome.md', language: "bash" },
      { id: uid(), type: "divider", text: "" },
      { id: uid(), type: "h2", text: "Modular tables" },
      { id: uid(), type: "table", text: "", table: { headers: ["Environment", "Base URL"], rows: [["Dev", "https://api.local/dev"], ["Prod (US)", "https://api.example.com/us"]] } },
      { id: uid(), type: "paragraph", text: "Paste a URL like https://example.com and Noto can keep it plain, make it a link, or save it as a bookmark — your call in Settings." },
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
  if (/^-\s?\[[ xX]\]\s/.test(text)) {
    const checked = /\[x\]/i.test(text.slice(0, 6));
    return { type: "todo", rest: text.replace(/^-\s?\[[ xX]\]\s/, ""), extra: { checked } };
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
 * - Convert standalone URL lines/bullets into bookmark blocks while keeping inline prose links intact.
 */
export function enhancePastedBlocks(
  parsed: Block[],
  html: string,
  autoBookmark: boolean,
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
    if (autoBookmark && (b.type === "paragraph" || b.type === "bullet") && BARE_URL_RE.test(t)) {
      return { ...b, type: "bookmark", text: getDomain(t), url: t };
    }
    return b;
  });
}
/**
 * Detect a full fenced-code paste (```lang … ```) → { language, code }.
 * Only fires when the WHOLE paste is a single fence (no inner fence lines),
 * so multi-block pastes with multiple code fences fall through to markdownToBlocks.
 */
export function detectFencedCode(text: string): { language: string; code: string } | null {
  const m = text.match(/^```([^\n`]*)[ \t]*\r?\n([\s\S]*?)\r?\n?```[ \t]*$/);
  if (!m) return null;
  if (/^[ \t]*```/m.test(m[2])) return null;
  return { language: m[1].trim() || "text", code: m[2].replace(/\r?\n$/, "") };
}

/**
 * Detect a pasted Markdown table (header + delimiter + rows) → TableData.
 * Requires ≥2 pipe-lines and a delimiter row, so prose with pipes is safe.
 */
export function detectTable(text: string): { headers: string[]; rows: string[][] } | null {
  const lines = text.split("\n").map((l) => l.trim()).filter((l) => l.length > 0);
  if (lines.length < 2 || !lines.every((l) => /^\|.*\|$/.test(l))) return null;
  if (!lines[1].includes("-") || !/^\|?[\s:|\-.]+\|?$/.test(lines[1])) return null;
  const cells = (l: string) => l.replace(/^\||\|$/g, "").split("|").map((s) => s.trim());
  const headers = cells(lines[0]);
  if (headers.length < 2) return null;
  const width = headers.length;
  const rows = lines.slice(2).map((l) => {
    const r = cells(l);
    while (r.length < width) r.push("");
    return r.slice(0, width);
  });
  if (rows.length === 0) return null;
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

/** Inline markdown: `code`, **bold**, *italic*, [links](url), bare URLs. */
export function renderInline(text: string): string {
  let out = esc(text);
  out = out.replace(/`([^`]+)`/g, "<code class=\"rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]\">$1</code>");
  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/~~(.+?)~~/g, "<del>$1</del>");
  out = out.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,;!?]|$)/g, "$1<em>$2</em>");
  out = out.replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, `<a href="$2" class="underline decoration-primary/40 underline-offset-2">$1</a>`);
  out = out.replace(/(^|\s)(https?:\/\/[^\s<]+)(?![^<]*>)/g, `$1<a href="$2" class="underline decoration-primary/40 underline-offset-2">$2</a>`);
  // Equations ($…$, tight): math-styled text.
  out = out.replace(
    /\$(?!\s)([^$\n]+?)(?<!\s)\$/g,
    `<span style="font-family: Georgia, 'Times New Roman', serif; font-style: italic; background: hsl(var(--muted)); border-radius: 4px; padding: 0 4px;">$1</span>`,
  );
  // Restore formatter-produced safe tags (u, mark, single-prop color spans).
  // Everything else stays escaped: no script/style handlers can pass through.
  out = out
    .replace(/&lt;(\/?)(u|mark)&gt;/g, "<$1$2>")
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
      case "code": lines.push(`\`\`\`${b.language ?? "text"}`, b.text, "```"); break;
      case "html": lines.push("```html", b.text, "```"); break;
      case "table":
        if (b.table) {
          lines.push(`| ${b.table.headers.join(" | ")} |`, `| ${b.table.headers.map(() => "---").join(" | ")} |`);
          for (const r of b.table.rows) lines.push(`| ${r.join(" | ")} |`);
        }
        break;
      case "bookmark": lines.push(`[${b.text || b.url}](${b.url})`); break;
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
      const lang = line.slice(3).trim() || "text";
      const buf: string[] = [];
      i++;
      while (i < lines.length && !lines[i].startsWith("```")) buf.push(lines[i++]);
      i++;
      blocks.push({ id: uid(), type: "code", text: buf.join("\n"), language: lang });
      continue;
    }
    if (/^\|.+\|$/.test(line.trim()) && /^\|?[\s:|-]+\|?[\s:|.-]*$/.test((lines[i + 1] ?? "").trim())) {
      const headers = line.split("|").map((s) => s.trim()).filter(Boolean);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        rows.push(lines[i].split("|").map((s) => s.trim()).filter(Boolean));
        i++;
      }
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
      // Bookmark / image links must round-trip back to their block types —
      // otherwise every reload demotes them to raw "[text](url)" paragraphs.
      const img = line.trim().match(/^!\[([^\]]*)\]\((\S+?)\)$/);
      if (img) {
        blocks.push({ id: uid(), type: "image", text: img[1], url: img[2] });
      } else {
        const bm = line.trim().match(/^\[([^\]]+)\]\((https?:\S+?)\)$/);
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
