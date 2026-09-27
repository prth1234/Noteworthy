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

export function htmlToMarkdown(html: string): string {
  let s = html;
  // 0. Normalize: drop every attribute except href / style / data-math, so
  //    browser- and renderer-added classes never leak into storage.
  s = s.replace(/<([a-z][a-z0-9]*)\b([^>]*)>/gi, (_m, tag: string, attrs: string) => {
    const t = tag.toLowerCase();
    const attr = (re: RegExp): string => {
      const x = re.exec(attrs);
      return x ? ` ${x[0]}` : "";
    };
    if (t === "a") return `<a${attr(/\bhref="[^"]*"/i)}>`;
    if (t === "span") return `<span${attr(/\bstyle="[^"]*"/i)}${/data-math="1"/i.test(attrs) ? ' data-math="1"' : ""}>`;
    return `<${t}>`;
  });
  s = s.replace(/<\/(div|p|li|h[1-6]|blockquote|ul|ol)>/gi, () => "\n");
  s = s.replace(/<(div|p|li|h[1-6]|blockquote|ul|ol)>/gi, () => "");
  s = s.replace(/<br\s*\/?>/gi, () => "\n");
  s = s.replace(/<(strong|b)>(.*?)<\/\1>/gis, (_m, _t, inner: string) => `**${inner}**`);
  s = s.replace(/<(em|i)>(.*?)<\/\1>/gis, (_m, _t, inner: string) => `*${inner}*`);
  s = s.replace(/<u>(.*?)<\/u>/gis, (_m, inner: string) => `<u>${inner}</u>`);
  s = s.replace(/<(s|del|strike)>(.*?)<\/\1>/gis, (_m, _t, inner: string) => `~~${inner}~~`);
  s = s.replace(/<code>(.*?)<\/code>/gis, (_m, inner: string) => `\`${inner}\``);
  s = s.replace(/<span data-math="1">(.*?)<\/span>/gis, (_m, inner: string) => `$${inner}$`);
  // Renderer equation spans (serif-styled) fold back to $…$ too.
  s = s.replace(/<span style="[^"]*Georgia[^"]*">(.*?)<\/span>/gis, (_m, inner: string) => `$${inner}$`);
  s = s.replace(/<font color="([^"]*)">(.*?)<\/font>/gis, (_m, color: string, inner: string) => `<span style="color:${color}">${inner}</span>`);
  s = s.replace(/<a href="([^"]*)">(.*?)<\/a>/gis, (_m, href: string, inner: string) =>
    /^https?:\/\//i.test(href) ? `[${inner}](${href})` : inner,
  );
  // Styled spans are storage-compatible: shelter them, strip everything else.
  // <u> survives too (underline has no Markdown equivalent — it IS the storage).
  const kept: string[] = [];
  s = s.replace(/(<span style="[^"]*">.*?<\/span>)/gis, (m: string) => {
    kept.push(m);
    return `\uE000${kept.length - 1}\uE000`;
  });
  s = s.replace(/<(?!\/?u\b)[^>]+>/g, () => "");
  s = kept.reduce((acc, k, i) => acc.split(`\uE000${i}\uE000`).join(k), s);
  s = decodeEntities(s);
  s = s.replace(/\n{3,}/g, "\n\n").replace(/^\n+|\n+$/g, "");
  return s;
}
