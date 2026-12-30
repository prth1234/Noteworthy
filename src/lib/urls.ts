import type { SmartUrlMode } from "./types";
import { isTauri } from "./utils";

export const URL_RE = /https?:\/\/[^\s<>"')\]]+/g;

export function findUrls(text: string): string[] {
  return text.match(URL_RE) ?? [];
}

/** True when the whole string is one bare URL (for mention rendering). */
export function isBareUrl(text: string): boolean {
  return /^https?:\/\/\S+$/i.test(text.trim());
}

export function domainOf(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; }
}

export interface Unfurled {
  title: string;
  site: string;
  icon: string | null;
  /** Page summary (og:description) — shown on bookmark cards. */
  description?: string | null;
  /** Preview image (og:image) — shown on bookmark cards. */
  image?: string | null;
}

function parsePublicHttpUrl(url: string): URL | null {
  try {
    const link = new URL(url);
    if ((link.protocol !== "https:" && link.protocol !== "http:") || link.username || link.password || link.port) {
      return null;
    }
    const host = link.hostname;
    if (!/[a-z]\.[a-z]/i.test(host) || /\.(?:localhost|local|internal|test|invalid)$/i.test(host)) {
      return null;
    }
    return link;
  } catch {
    return null;
  }
}

/** Direct origin /favicon.ico URL for valid public http(s) links. */
export function browserBookmarkIcon(url: string): string | undefined {
  const link = parsePublicHttpUrl(url);
  return link ? new URL("/favicon.ico", link.origin).href : undefined;
}

/** Fallback favicon service URL when origin /favicon.ico is blocked or missing. */
export function googleFaviconUrl(url: string): string | undefined {
  const link = parsePublicHttpUrl(url);
  return link ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(link.hostname)}&sz=64` : undefined;
}

/** Ordered, deduplicated favicon candidates for a link: explicit icon -> origin /favicon.ico -> Google favicon CDN. */
export function faviconCandidates(url: string, icon?: string): string[] {
  const out: string[] = [];
  for (const candidate of [icon?.trim(), browserBookmarkIcon(url), googleFaviconUrl(url)]) {
    if (candidate && !out.includes(candidate)) out.push(candidate);
  }
  return out;
}

const unfurlCache = new Map<string, Promise<Unfurled | null>>();
const UNFURL_LS_KEY = "noto.unfurl.v2";
const UNFURL_LS_MAX = 150;
const unfurlResolved = new Map<string, Unfurled>();
let unfurlStoreLoaded = false;

function loadUnfurlStore() {
  if (unfurlStoreLoaded) return;
  unfurlStoreLoaded = true;
  try {
    const raw = localStorage.getItem(UNFURL_LS_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, Unfurled>;
    for (const [k, v] of Object.entries(parsed)) {
      if (v && typeof v.title === "string") unfurlResolved.set(k, v);
    }
  } catch { /* corrupt cache is simply ignored */ }
}

function persistUnfurlStore() {
  try {
    const entries = Array.from(unfurlResolved.entries()).slice(-UNFURL_LS_MAX);
    localStorage.setItem(UNFURL_LS_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch { /* quota */ }
}

/** Synchronous last-known page details so reopened notes render instantly (and offline). */
export function cachedUnfurl(url: string): Unfurled | null {
  loadUnfurlStore();
  return unfurlResolved.get(url.trim()) ?? null;
}

/**
 * Page details for a URL (session-cached, deduped in flight, remembered on disk).
 * Shell fetches it via Rust; outside Tauri it resolves the remembered copy or
 * null → domain fallback.
 */
export function unfurlUrl(url: string): Promise<Unfurled | null> {
  const key = url.trim();
  if (!isTauri()) return Promise.resolve(cachedUnfurl(key));
  let p = unfurlCache.get(key);
  if (!p) {
    p = (async (): Promise<Unfurled | null> => {
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        const r = await invoke<Unfurled>("unfurl_url", { url: key });
        if (r && r.title) {
          loadUnfurlStore();
          unfurlResolved.delete(key);
          unfurlResolved.set(key, r);
          persistUnfurlStore();
          return r;
        }
        return cachedUnfurl(key);
      } catch {
        return cachedUnfurl(key);
      }
    })();
    unfurlCache.set(key, p);
  }
  return p;
}

/**
 * Amazon blocks scrapers, but product URLs carry a readable slug:
 * /Nestasia-PickSip40-1-2L-Lilac-Haze/dp/B0G4GP792C/ → product words.
 */
export function amazonSlugTitle(url: string): string | null {
  try {
    const u = new URL(url);
    if (!/(^|\.)amazon\.[a-z.]+$/i.test(u.hostname)) return null;
    const segs = u.pathname.split("/").filter(Boolean);
    const dp = segs.findIndex((s) => /^(dp|gp|product|aw)$/i.test(s));
    let slug = "";
    if (dp > 0) slug = segs[dp - 1] ?? "";
    else {
      const asin = segs.findIndex((s) => /^[A-Z0-9]{10}$/.test(s));
      if (asin > 0) slug = segs[asin - 1] ?? "";
    }
    if (!slug || /^[A-Z0-9]{10}$/.test(slug) || /^(gp|dp|product|aw|d)$/i.test(slug)) return null;
    const words = slug.replace(/[_+]+/g, " ").replace(/-+/g, " ").replace(/\s+/g, " ").trim();
    if (words.length < 4) return null;
    return words.length > 90 ? `${words.slice(0, 90)}…` : words;
  } catch {
    return null;
  }
}

/** A title carrying zero information (brand-only, captcha page, empty). */
function isGenericTitle(t: string, site: string): boolean {
  if (!t) return true;
  const low = t.toLowerCase();
  return (
    low === site.toLowerCase() ||
    low === `www.${site.toLowerCase()}` ||
    /sorry|something went wrong|captcha|robot check|verify you are|enter the characters/i.test(t)
  );
}
export function siteHue(domain: string): number {
  let h = 0;
  for (let i = 0; i < domain.length; i++) h = (h * 31 + domain.charCodeAt(i)) % 360;
  return h;
}

const SITE_SUFFIX = /\.(com|in|org|net|io|co|dev|app)$/;

function siteBase(site: string): string {
  return site.replace(/^www\./, "").split(".")[0].toLowerCase();
}

/**
 * Flip site-first titles ("GitHub - user/repo") to specific-first
 * ("user/repo - GitHub"). Only fires when the leading segment is the site
 * itself, so genuine "A - B" titles are never touched.
 * Google search URLs get their query as the title ("Godrej Vanantara…").
 */
export function flipSiteTitle(title: string, site: string, url?: string): string {
  if (url) {
    try {
      const u = new URL(url);
      const host = u.hostname.replace(/^www\./, "");
      if (/(^|\.)google\.[a-z.]+$/i.test(host) && u.pathname === "/search") {
        const q = u.searchParams.get("q")?.replace(/\s+/g, " ").trim();
        if (q) return q.length > 80 ? `${q.slice(0, 80)}…` : q;
      }
      // Amazon walls off scrapers: a useless title falls back to the product
      // slug baked into the URL; a successful fetch just loses its store suffix.
      if (/(^|\.)amazon\.[a-z.]+$/i.test(host)) {
        if (isGenericTitle(title, site)) {
          return amazonSlugTitle(url) ?? domainOf(url);
        } else {
          const m = title.trim().match(/^(.*?)\s*[-|:]\s*Amazon\.[a-z.]+$/i);
          if (m && m[1].trim().length > 10) return m[1].trim();
        }
      }
    } catch {
      /* fall through to segment logic */
    }
  }
  const t = title.trim();
  const base = siteBase(site);
  const parts = t.split(/\s+(?:-|\||–|—)\s+/);
  if (parts.length >= 2) {
    const first = parts[0].trim().toLowerCase().replace(SITE_SUFFIX, "");
    if (first === base) {
      return [...parts.slice(1), parts[0].trim()].join(" - ");
    }
    return t;
  }
  // Amazon-style "Amazon.in: Buy X" → "Buy X - Amazon.in"
  const colon = t.match(/^([^:]{2,30}):\s+(.+)$/);
  if (colon && colon[1].toLowerCase().replace(SITE_SUFFIX, "") === base) {
    return `${colon[2].trim()} - ${colon[1].trim()}`;
  }
  return t;
}

/**
 * Smart-paste policy for URLs, fully user-controlled:
 * - "mention":  inline chip that stays in the text line
 * - "bookmark": full-width bookmark card block
 * - "ask":      insert as a link but surface Mention / Bookmark / Keep link
 * - "link":     keep as an inline link (rendered, still Markdown underneath)
 * - "plain" / "off": never convert or suggest
 */
export function decorateUrlPaste(
  text: string,
  mode: SmartUrlMode,
): { mention: boolean; bookmark: boolean; suggest: boolean } {
  const isBareUrl = /^https?:\/\/\S+$/.test(text.trim());
  const none = { mention: false, bookmark: false, suggest: false };
  if (!isBareUrl) return none;
  if (mode === "mention") return { ...none, mention: true };
  if (mode === "bookmark") return { ...none, bookmark: true };
  if (mode === "ask") return { ...none, suggest: true };
  return none;
}

/** Old builds called the inline chip "bookmark"; carry those users over to "mention" once. */
export function migrateSmartUrl(mode: string | undefined, alreadyMigrated: boolean): SmartUrlMode {
  if (mode === "bookmark" && !alreadyMigrated) return "mention";
  if (mode === "ask" || mode === "mention" || mode === "bookmark" || mode === "link" || mode === "plain" || mode === "off") return mode;
  return "mention";
}
