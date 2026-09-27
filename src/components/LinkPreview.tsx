import { useEffect, useRef, useState } from "react";
import { ExternalLink, Link2, Pencil } from "lucide-react";
import type { Block } from "@/lib/types";
import { openExternal, cn } from "@/lib/utils";
import { domainOf, flipSiteTitle, siteHue, unfurlUrl, type Unfurled } from "@/lib/urls";

/**
 * Notion-style link rendering. Favicons would need a third-party service
 * (privacy + offline cost), so mentions use deterministic offline letter
 * tiles; the page TITLE is fetched live and persisted onto bookmark blocks.
 */

export function siteLetter(url: string): string {
  const m = domainOf(url).match(/[a-z0-9]/i);
  return (m ? m[0] : "•").toUpperCase();
}

export function LetterTile({ url, icon, className }: { url: string; icon?: string; className?: string }) {
  const d = domainOf(url);
  const [failed, setFailed] = useState(false);
  if (icon && !failed) {
    return (
      <img
        src={icon}
        alt=""
        aria-hidden
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={cn("h-5 w-5 shrink-0 rounded-[6px] bg-muted object-contain", className)}
      />
    );
  }
  return (
    <span
      aria-hidden
      className={cn(
        "flex h-5 w-5 shrink-0 select-none items-center justify-center rounded-[6px] text-[11px] font-semibold text-white",
        className,
      )}
      style={{ background: `hsl(${siteHue(d)} 45% 42%)` }}
    >
      {siteLetter(url)}
    </span>
  );
}

export function useUnfurl(url: string | undefined): Unfurled | null {
  const [data, setData] = useState<Unfurled | null>(null);
  useEffect(() => {
    if (!url) {
      setData(null);
      return;
    }
    let live = true;
    void unfurlUrl(url).then((r) => {
      if (live) setData(r);
    });
    return () => {
      live = false;
    };
  }, [url]);
  return data;
}

/** Bookmark block: one-line mention pill with live page title. */
export function BookmarkPill({ block, onPatch }: { block: Block; onPatch: (p: Partial<Block>) => void }) {
  const [editing, setEditing] = useState(false);
  const url = block.url ?? "";
  const meta = useUnfurl(url);
  const savedFor = useRef("");

  // Persist the fetched title (and favicon) once — unless the user already named it.
  // A bare or www-prefixed domain counts as "not yet named" and refreshes.
  useEffect(() => {
    if (!meta || !url || savedFor.current === url) return;
    const d = domainOf(url);
    if (block.text === "" || block.text === d || block.text === `www.${d}`) {
      savedFor.current = url;
      onPatch({ text: flipSiteTitle(meta.title, meta.site || d, url), icon: meta.icon ?? undefined });
    } else if (!block.icon && meta.icon) {
      // Named by the user, but a favicon is still worth keeping.
      savedFor.current = url;
      onPatch({ icon: meta.icon });
    }
  }, [meta, url, block.text, block.icon, onPatch]);

  const rawTitle = block.text || meta?.title || domainOf(url);
  const title = flipSiteTitle(rawTitle, domainOf(url), url);

  if (editing) {
    return (
      <div className="flex min-w-0 flex-1 items-center gap-2 rounded-md border border-ring px-2.5 py-1">
        <Link2 className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        <input
          autoFocus
          value={url}
          onChange={(e) => onPatch({ url: e.target.value })}
          onBlur={() => setEditing(false)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter" || e.key === "Escape") (e.target as HTMLInputElement).blur();
          }}
          placeholder="https://…"
          className="min-w-0 flex-1 bg-transparent text-[13px] outline-none"
        />
      </div>
    );
  }

  return (
    <div className="group/bm flex items-center gap-1.5">
      <button
        onClick={() => url && void openExternal(url)}
        title={url}
        data-link-url={url}
        data-link-text={title}
        className="flex min-w-0 flex-1 items-center gap-2 rounded-md border bg-muted/30 px-2.5 py-[5px] text-left text-[13px] transition-colors hover:bg-accent/70"
      >
        <LetterTile url={url} icon={block.icon} />
        <span className="min-w-0 flex-1 truncate font-medium">{title}</span>
        <ExternalLink className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      </button>
      <button
        onClick={() => setEditing(true)}
        title="Edit link"
        className="rounded p-1.5 text-muted-foreground opacity-0 transition-opacity hover:bg-accent hover:text-foreground group-hover/bm:opacity-100"
      >
        <Pencil className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

/** Inline mention for a bare URL sitting in a text/list block. */
export function UrlPreview({ url }: { url: string }) {
  const meta = useUnfurl(url);
  const title = meta?.title ? flipSiteTitle(meta.title, meta.site || domainOf(url), url) : domainOf(url);
  return (
    <button
      onClick={() => void openExternal(url)}
      title={url}
      data-link-url={url}
      data-link-text={title}
      className="mt-1 flex w-full items-center gap-2 rounded-md border bg-muted/30 px-2.5 py-[5px] text-left text-[13px] transition-colors hover:bg-accent/70"
    >
      <LetterTile url={url} icon={meta?.icon ?? undefined} className="h-4 w-4 rounded text-[9px]" />
      <span className="min-w-0 flex-1 truncate font-medium">{title}</span>
      <ExternalLink className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
    </button>
  );
}
