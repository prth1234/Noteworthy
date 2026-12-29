import { useEffect, useRef, useState } from "react";
import { ArrowTopRightSm, Check, Copy, EditPencil, Link } from "@openai/apps-sdk-ui/components/Icon";
import { Button } from "@openai/apps-sdk-ui/components/Button";
import {
  PiArrowUpRight,
  PiBookmarkSimple,
  PiCompass,
  PiDiamond,
  PiGlobeSimple,
  PiHash,
  PiLightning,
  PiLinkSimple,
  PiPaperclip,
  PiStarFourLight,
} from "react-icons/pi";
import type { Block } from "@/lib/types";
import { openExternal, cn } from "@/lib/utils";
import { domainOf, faviconCandidates, flipSiteTitle, unfurlUrl, type Unfurled } from "@/lib/urls";

export const LINK_ICONS: { id: string; label: string; Icon: React.ComponentType<{ className?: string }> }[] = [
  { id: "star-four", label: "Sparkle", Icon: PiStarFourLight },
  { id: "link", label: "Link", Icon: PiLinkSimple },
  { id: "globe", label: "Globe", Icon: PiGlobeSimple },
  { id: "bookmark", label: "Bookmark", Icon: PiBookmarkSimple },
  { id: "compass", label: "Compass", Icon: PiCompass },
  { id: "arrow-ne", label: "Arrow", Icon: PiArrowUpRight },
  { id: "paperclip", label: "Clip", Icon: PiPaperclip },
  { id: "hash", label: "Hash", Icon: PiHash },
  { id: "diamond", label: "Diamond", Icon: PiDiamond },
  { id: "lightning", label: "Bolt", Icon: PiLightning },
];

export function LinkFallbackIcon({ id, className }: { id?: string; className?: string }) {
  const entry = LINK_ICONS.find((o) => o.id === id) ?? LINK_ICONS[0];
  const Icon = entry.Icon;
  return <Icon aria-hidden className={cn("h-4 w-4 shrink-0 text-[var(--noto-text-secondary)]", className)} />;
}

export function siteLetter(url: string): string {
  const m = domainOf(url).match(/[a-z0-9]/i);
  return (m ? m[0] : "•").toUpperCase();
}

export function LetterTile({ url, icon, fallbackIcon, className }: { url: string; icon?: string; fallbackIcon?: string; className?: string }) {
  const candidates = faviconCandidates(url, icon);
  const [failedState, setFailedState] = useState<{ url: string; srcs: string[] }>({ url, srcs: [] });
  const failed = failedState.url === url ? failedState.srcs : [];
  const source = candidates.find((src) => !failed.includes(src));
  if (source) {
    return (
      <img
        key={source}
        src={source}
        alt=""
        aria-hidden
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() =>
          setFailedState((prev) => {
            const srcs = prev.url === url ? prev.srcs : [];
            return srcs.includes(source) ? prev : { url, srcs: [...srcs, source] };
          })
        }
        className={cn("h-4 w-4 shrink-0 rounded bg-[var(--noto-surface)] object-contain", className)}
      />
    );
  }
  return <LinkFallbackIcon id={fallbackIcon} className={className} />;
}

export function useUnfurl(url: string | undefined): Unfurled | null {
  const [data, setData] = useState<Unfurled | null>(null);
  useEffect(() => {
    if (!url) { setData(null); return; }
    let live = true;
    void unfurlUrl(url).then((r) => { if (live) setData(r); });
    return () => { live = false; };
  }, [url]);
  return data;
}

/** Clean ChatGPT-style resource link row with live page title. */
export function BookmarkPill({
  block, fallbackIcon, onPatch, onInsertAfter,
}: {
  block: Block;
  fallbackIcon?: string;
  onPatch: (p: Partial<Block>) => void;
  onInsertAfter?: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draftUrl, setDraftUrl] = useState("");
  const [draftTitle, setDraftTitle] = useState("");
  const [copied, setCopied] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (copyTimer.current) clearTimeout(copyTimer.current); }, []);
  const url = block.url ?? "";
  const meta = useUnfurl(url);
  const savedFor = useRef("");

  useEffect(() => {
    if (!meta || !url || savedFor.current === url) return;
    const d = domainOf(url);
    const sep = " · ";
    const suffix = block.text.startsWith(`${d}${sep}`) ? block.text.slice(d.length) : block.text.startsWith(`www.${d}${sep}`) ? block.text.slice(d.length + 4) : "";
    if (block.text === "" || block.text === d || block.text === `www.${d}` || suffix) {
      savedFor.current = url;
      const base = flipSiteTitle(meta.title, meta.site || d, url);
      onPatch({ text: suffix ? `${base}${suffix}` : base, icon: meta.icon ?? undefined });
    } else if (!block.icon && meta.icon) {
      savedFor.current = url;
      onPatch({ icon: meta.icon });
    }
  }, [meta, url, block.text, block.icon, onPatch]);

  const rawTitle = block.text || meta?.title || domainOf(url);
  const title = flipSiteTitle(rawTitle, domainOf(url), url);
  const sepIdx = title.lastIndexOf(" · ");
  const mainTitle = sepIdx > 0 ? title.slice(0, sepIdx) : title;
  const noteSuffix = sepIdx > 0 ? title.slice(sepIdx + 3) : "";
  const dom = domainOf(url);
  const siteLabel = meta?.site?.trim() || (dom ? dom.charAt(0).toUpperCase() + dom.slice(1) : "");
  const showSite =
    !!siteLabel &&
    mainTitle.toLowerCase() !== dom.toLowerCase() &&
    mainTitle.toLowerCase() !== `www.${dom.toLowerCase()}` &&
    !mainTitle.toLowerCase().startsWith(`${siteLabel.toLowerCase()} `);

  const startEditing = () => {
    setDraftUrl(url);
    setDraftTitle(block.text || title);
    setEditing(true);
  };

  const commitEditing = () => {
    const nextUrl = draftUrl.trim();
    const nextTitle = draftTitle.trim();
    const patch: Partial<Block> = {};
    if (nextUrl !== url) {
      patch.url = nextUrl;
      savedFor.current = "";
    }
    if (nextTitle !== (block.text || "")) {
      patch.text = nextTitle;
    }
    if (Object.keys(patch).length > 0) onPatch(patch);
    setEditing(false);
  };

  if (editing) {
    return (
      <div
        className="flex w-full max-w-[460px] flex-col gap-1.5 rounded-lg border noto-border bg-[var(--noto-elevated,transparent)] px-3 py-2"
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) commitEditing();
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") {
            e.preventDefault();
            commitEditing();
          } else if (e.key === "Escape") {
            e.preventDefault();
            setEditing(false);
          }
        }}
      >
        <div className="flex items-center gap-2">
          <Link className="h-3.5 w-3.5 shrink-0 text-[var(--noto-text-secondary)]" />
          <input
            autoFocus
            value={draftUrl}
            onChange={(e) => setDraftUrl(e.target.value)}
            placeholder="https://…"
            aria-label="Bookmark link URL"
            className="min-w-0 flex-1 bg-transparent text-[13.5px] text-[var(--noto-text)] outline-none placeholder:text-[var(--noto-text-tertiary)]"
          />
        </div>
        <div className="flex items-center gap-2 border-t noto-border pt-1.5">
          <EditPencil className="h-3.5 w-3.5 shrink-0 text-[var(--noto-text-tertiary)]" />
          <input
            value={draftTitle}
            onChange={(e) => setDraftTitle(e.target.value)}
            placeholder="Display name (optional)"
            aria-label="Bookmark display name"
            className="min-w-0 flex-1 bg-transparent text-[12.5px] text-[var(--noto-text-secondary)] outline-none placeholder:text-[var(--noto-text-tertiary)]"
          />
        </div>
      </div>
    );
  }

  return (
    <div
      className={cn("group/bm inline-flex max-w-full flex-wrap items-center gap-1.5 py-0 align-middle", onInsertAfter && "cursor-text")}
      onClick={(e) => {
        if (onInsertAfter && e.target === e.currentTarget) onInsertAfter();
      }}
    >
      <button
        type="button"
        onClick={() => url && void openExternal(url)}
        title={url}
        data-link-url={url}
        data-link-text={title}
        className="inline-flex min-w-0 max-w-full cursor-pointer items-center gap-2 py-[1px] text-left"
      >
        <LetterTile url={url} icon={block.icon || meta?.icon || undefined} fallbackIcon={fallbackIcon} />
        {showSite && (
          <span className="shrink-0 text-[13px] font-normal text-[var(--noto-text-secondary)]">
            {siteLabel}
          </span>
        )}
        <span className="min-w-0 truncate text-[13.5px] font-medium text-[var(--noto-text)] underline decoration-[var(--noto-border-strong)] underline-offset-[3px] transition-colors group-hover/bm:decoration-[var(--noto-text)]">
          {mainTitle}
        </span>
        {noteSuffix && (
          <span className="shrink-0 rounded bg-[var(--noto-hover)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--noto-text-secondary)]">
            {noteSuffix}
          </span>
        )}
      </button>
      <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover/bm:opacity-100">
        <button
          type="button"
          onClick={startEditing}
          aria-label="Edit link"
          title="Edit link"
          className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-[var(--noto-text-secondary)] transition-colors hover:bg-[var(--noto-hover)] hover:text-[var(--noto-text)]"
        >
          <EditPencil className="h-3 w-3" />
        </button>
        <button
          type="button"
          onClick={() => {
            if (!url) return;
            void navigator.clipboard.writeText(url).then(() => {
              setCopied(true);
              if (copyTimer.current) clearTimeout(copyTimer.current);
              copyTimer.current = setTimeout(() => setCopied(false), 1400);
            }).catch(() => {});
          }}
          aria-label={copied ? "Copied link" : "Copy link"}
          title={copied ? "Copied link" : "Copy link"}
          className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-[var(--noto-text-secondary)] transition-colors hover:bg-[var(--noto-hover)] hover:text-[var(--noto-text)]"
        >
          {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
        </button>
      </div>
    </div>
  );
}

export function UrlPreview({ url }: { url: string }) {
  const meta = useUnfurl(url);
  const title = meta?.title ? flipSiteTitle(meta.title, meta.site || domainOf(url), url) : domainOf(url);
  return (
    <button
      type="button"
      onClick={() => void openExternal(url)}
      title={url}
      data-link-url={url}
      data-link-text={title}
      className="mt-1 flex w-full items-center gap-2 rounded-lg border noto-border px-2.5 py-1.5 text-left text-[13px] transition-colors hover:bg-[var(--noto-hover)]"
    >
      <LetterTile url={url} icon={meta?.icon ?? undefined} className="h-4 w-4 rounded text-[9px]" />
      <span className="min-w-0 flex-1 truncate font-medium text-[var(--noto-text)]">{title}</span>
      <ArrowTopRightSm className="h-3.5 w-3.5 shrink-0 text-[var(--noto-text-secondary)]" />
    </button>
  );
}
