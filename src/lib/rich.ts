import { renderInline } from "./blocks";

/**
 * Rich-text bridge: the editor surface is HTML (contentEditable) while
 * storage stays Markdown. Markdown → HTML reuses renderInline; HTML →
 * Markdown is a regex pass over the narrow tag set we ever produce
 * (strong/b, em/i, u, del/s/strike, code, spans, links, br/div).
 * Replacer FUNCTIONS throughout — literal "$" in text must survive.
 */

export const mdToHtml = (md: string): string => renderInline(md);

function decodeEntities(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");
}

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Fold style-span presentational tags (what execCommand actually emits:
 * font-weight/font-style/text-decoration spans) into canonical b/i/u/del,
 * preserving color/background spans. Innermost-first, looped for nesting.
 * Also used as a one-time migration for text stored before this existed.
 */
export function normalizeStyleSpans(s: string): string {
  const one = (x: string) =>
    x.replace(
      /<span style="([^"]*)">((?:(?!<\/?span[\s>]).)*?)<\/span>/gis,
      (m: string, style: string, inner: string) => {
        // Serif math spans belong to the equation rule below — leave them.
        if (/Georgia/i.test(style)) return m;
        let o = inner;
        let touched = false;
        if (/font-weight:\s*(bold|[7-9]\d\d)/i.test(style)) {
          o = `<b>${o}</b>`;
          touched = true;
        }
        if (/font-style:\s*italic/i.test(style)) {
          o = `<i>${o}</i>`;
          touched = true;
        }
        if (/underline/i.test(style)) {
          o = `<u>${o}</u>`;
          touched = true;
        }
        if (/line-through/i.test(style)) {
          o = `<del>${o}</del>`;
          touched = true;
        }
        const color = style.match(/(?:^|;)\s*color\s*:\s*([^;]+)/i)?.[1]?.trim();
        const bg = style.match(/background(?:-color)?\s*:\s*([^;]+)/i)?.[1]?.trim();
        if (bg) {
          o = `<span style="background:${bg}">${o}</span>`;
          touched = true;
        } else if (color) {
          o = `<span style="color:${color}">${o}</span>`;
          touched = true;
        }
        return touched ? o : m;
      },
    );
  let prev = "";
  let out = s;
  let guard = 0;
  while (out !== prev && guard++ < 5) {
    prev = out;
    out = one(out);
  }
  return out;
}

export function stripNoteLinkIcons(html: string): string {
  return html
    .replace(/<i\b[^>]*\bdata-note-link-icon=""[^>]*>[\s\S]*?<\/i>/gi, "")
    .replace(/<i\b[^>]*\bdata-ext-link-icon=""[^>]*>[\s\S]*?<\/i>/gi, "");
}

export function htmlToMarkdown(html: string): string {
  let s = stripNoteLinkIcons(html);
  s = s.replace(/<button\b[^>]*data-copy-btn="1"[^>]*>[\s\S]*?<\/button>/gi, "");
  // 0. Normalize: drop every attribute except href / style / data-math / data-copy, so
  //    browser- and renderer-added classes never leak into storage.
  s = s.replace(/<([a-z][a-z0-9]*)\b([^>]*)>/gi, (_m, tag: string, attrs: string) => {
    const t = tag.toLowerCase();
    const attr = (re: RegExp): string => {
      const x = re.exec(attrs);
      return x ? ` ${x[0]}` : "";
    };
    if (t === "a") return `<a${attr(/\bhref="[^"]*"/i)}>`;
    if (t === "span") {
      const extra = /data-math="1"/i.test(attrs) ? ' data-math="1"' : /data-copy="1"/i.test(attrs) ? ' data-copy="1"' : /data-copy-val="1"/i.test(attrs) ? ' data-copy-val="1"' : "";
      return `<span${attr(/\bstyle="[^"]*"/i)}${extra}>`;
    }
    return `<${t}>`;
  });
  s = s.replace(/<\/(div|p|li|h[1-6]|blockquote|ul|ol)>/gi, () => "\n");
  s = s.replace(/<(div|p|li|h[1-6]|blockquote|ul|ol)>/gi, () => "");
  s = s.replace(/<br\s*\/?>/gi, () => "\n");
  // Fold execCommand-style spans to canonical tags FIRST so the rules below
  // see <b>/<i>/<u>. Serif math spans are skipped here (later rule → $…$).
  s = normalizeStyleSpans(s);
  s = s.replace(/<(strong|b)>(.*?)<\/\1>/gis, (_m, _t, inner: string) => `**${inner}**`);
  s = s.replace(/<(em|i)>(.*?)<\/\1>/gis, (_m, _t, inner: string) => `*${inner}*`);
  s = s.replace(/<u>(.*?)<\/u>/gis, (_m, inner: string) => `<u>${inner}</u>`);
  s = s.replace(/<(s|del|strike)>(.*?)<\/\1>/gis, (_m, _t, inner: string) => `~~${inner}~~`);
  s = s.replace(/<code>(.*?)<\/code>/gis, (_m, inner: string) => `\`${inner}\``);
  s = s.replace(/<span data-math="1">(.*?)<\/span>/gis, (_m, inner: string) => `$${inner}$`);
  s = s.replace(/<span data-copy-val="1">(.*?)<\/span>/gis, (_m, inner: string) => inner);
  s = s.replace(/<span data-copy="1">(.*?)<\/span>/gis, (_m, inner: string) => `<copy>${inner}</copy>`);
  // Renderer equation spans (serif-styled) fold back to $…$ too.
  s = s.replace(/<span style="[^"]*Georgia[^"]*">(.*?)<\/span>/gis, (_m, inner: string) => `$${inner}$`);
  s = s.replace(/<font color="([^"]*)">(.*?)<\/font>/gis, (_m, color: string, inner: string) => `<span style="color:${color}">${inner}</span>`);
  s = s.replace(/<a href="([^"]*)">(.*?)<\/a>/gis, (_m, href: string, inner: string) =>
    /^(https?:\/\/|noto:\/\/note\/)/i.test(href) ? `[${inner}](${href})` : inner,
  );
  // Styled spans are storage-compatible: shelter them, strip everything else.
  // <u> survives too (underline has no Markdown equivalent — it IS the storage).
  const kept: string[] = [];
  s = s.replace(/(<span style="[^"]*">.*?<\/span>)/gis, (m: string) => {
    kept.push(m);
    return `\uE000${kept.length - 1}\uE000`;
  });
  s = s.replace(/<(?!\/?(?:u|copy)\b)[^>]+>/g, () => "");
  s = kept.reduce((acc, k, i) => acc.split(`\uE000${i}\uE000`).join(k), s);
  s = decodeEntities(s);
  s = s.replace(/\u200B/g, "");
  s = s.replace(/\n{3,}/g, "\n\n").replace(/^\n+|\n+$/g, "");
  return s;
}
