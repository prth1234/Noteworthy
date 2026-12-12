/**
 * Inline formatting model: Markdown markers where they exist, minimal safe
 * HTML where Markdown has none (underline, colors). Equations use $…$.
 */
export type InlineKind =
  | "bold" | "italic" | "underline" | "strike"
  | "code" | "equation" | "copy" | "color" | "bg" | "clear";

export function inlineWrap(kind: InlineKind, arg?: string): [string, string] | null {
  switch (kind) {
    case "bold": return ["**", "**"];
    case "italic": return ["*", "*"];
    case "underline": return ["<u>", "</u>"];
    case "strike": return ["~~", "~~"];
    case "code": return ["`", "`"];
    case "equation": return ["$", "$"];
    case "copy": return ["<copy>", "</copy>"];
    case "color": return arg ? [`<span style="color:${arg}">`, "</span>"] : null;
    case "bg": return arg ? [`<span style="background:${arg}">`, "</span>"] : null;
    default: return null;
  }
}

const EQUATION_RE = /\$(?!\s)([^$\n]+?)(?<!\s)\$/g;

/** Strip every inline marker we can produce from the range. */
export function clearInline(text: string, start: number, end: number) {
  let sel = text.slice(start, end);
  sel = sel
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/~~(.+?)~~/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/<u>(.*?)<\/u>/g, "$1")
    .replace(/<copy>(.*?)<\/copy>/g, "$1")
    .replace(/<span[^>]*>(.*?)<\/span>/g, "$1")
    .replace(EQUATION_RE, "$1")
    .replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,;!?]|$)/g, "$1$2");
  const next = text.slice(0, start) + sel + text.slice(end);
  return { text: next, start, end: start + sel.length };
}

export const TEXT_COLORS = [
  "#9ca3af", "#ef4444", "#f97316", "#eab308", "#22c55e",
  "#3b82f6", "#a855f7", "#ec4899", "#14b8a6", "#f5f5f4",
];

export const BG_COLORS = [
  "#3f3f46", "#7f1d1d", "#7c2d12", "#713f12", "#14532d",
  "#1e3a8a", "#581c87", "#831843", "#134e4a", "#44403c",
];

export const TEXT_BLOCK_TYPES = new Set([
  "paragraph", "h1", "h2", "h3", "h4", "h5", "h6",
  "bullet", "numbered", "todo", "quote", "callout",
]);
