// Store wrap as an info-string option so the language and code stay intact in Markdown.
const WRAP_SUFFIX = " noto-wrap";

export function codeFenceInfo({ language = "text", wrap }: { language?: string; wrap?: boolean }) {
  return wrap ? `${language || "text"}${WRAP_SUFFIX}` : language;
}

export function parseCodeFenceInfo(info: string): { language: string; wrap?: boolean } {
  const value = info.trim();
  if (!value.endsWith(WRAP_SUFFIX)) return { language: value || "text" };
  return { language: value.slice(0, -WRAP_SUFFIX.length).trimEnd(), wrap: true };
}

/** Detect a paste that consists of a single fenced code block. */
export function detectFencedCode(text: string): { language: string; wrap?: boolean; code: string } | null {
  const match = text.match(/^```([^\n`]*)[ \t]*\r?\n([\s\S]*?)\r?\n?```[ \t]*$/);
  if (!match || /^[ \t]*```/m.test(match[2])) return null;
  return { ...parseCodeFenceInfo(match[1]), code: match[2].replace(/\r?\n$/, "") };
}
