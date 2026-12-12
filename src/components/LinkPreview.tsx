import { useEffect, useRef, useState } from "react";
import { ArrowTopRightSm, EditPencil, Link } from "@openai/apps-sdk-ui/components/Icon";
import { Button } from "@openai/apps-sdk-ui/components/Button";
import type { Block } from "@/lib/types";
import { openExternal, cn } from "@/lib/utils";
import { domainOf, flipSiteTitle, siteHue, unfurlUrl, type Unfurled } from "@/lib/urls";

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
        className={cn("h-5 w-5 shrink-0 rounded-md bg-[var(--noto-surface)] object-contain", className)}
      />
    );
  }
  return (
    <span
      aria-hidden
      className={cn(
        "flex h-5 w-5 shrink-0 select-none items-center justify-center rounded-md text-[11px] font-semibold text-white",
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
    if (!url) { setData(null); return; }
    let live = true;
    void unfurlUrl(url).then((r) => { if (live) setData(r); });
    return () => { live = false; };
  }, [url]);
  return data;
}

/** Clean ChatGPT-style resource link row with live page title. */
export function BookmarkPill({ block, onPatch }: { block: Block; onPatch: (p: Partial<Block>) => void }) {
  const [editing, setEditing] = useState(false);
  const url = block.url ?? "";
  const meta = useUnfurl(url);
  const savedFor = useRef("");

  useEffect(() => {
    if (!meta || !url || savedFor.current === url) return;
    const d = domainOf(url);
    if (block.text === "" || block.text === d || block.text === `www.${d}`) {
      savedFor.current = url;
      onPatch({ text: flipSiteTitle(meta.title, meta.site || d, url), icon: meta.icon ?? undefined });
    } else if (!block.icon && meta.icon) {
      savedFor.current = url;
      onPatch({ icon: meta.icon });
    }
  }, [meta, url, block.text, block.icon, onPatch]);

  const rawTitle = block.text || meta?.title || domainOf(url);
  const title = flipSiteTitle(rawTitle, domainOf(url), url);

  if (editing) {
    return (
      <div className="flex min-w-0 flex-1 items-center gap-2 rounded-lg border noto-border px-3 py-1.5">
        <Link className="h-4 w-4 shrink-0 text-[var(--noto-text-secondary)]" />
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
          className="min-w-0 flex-1 bg-transparent text-[13.5px] text-[var(--noto-text)] outline-none"
        />
      </div>
    );
  }

  return (
    <div className="group/bm flex items-center gap-2 py-1">
      <button
        type="button"
        onClick={() => url && void openExternal(url)}
        title={url}
        data-link-url={url}
        data-link-text={title}
        className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-[var(--noto-hover)]"
      >
        <LetterTile url={url} icon={block.icon} />
        <span className="min-w-0 flex-1 truncate text-[14px] font-medium text-[var(--noto-text)] underline decoration-[var(--noto-border-strong)] underline-offset-4">
          {title}
        </span>
        <ArrowTopRightSm className="h-4 w-4 shrink-0 text-[var(--noto-text-secondary)]" />
      </button>
      <div className="opacity-0 transition-opacity group-hover/bm:opacity-100">
        <Button color="secondary" variant="ghost" size="xs" pill={false} uniform onClick={() => setEditing(true)} aria-label="Edit link">
          <EditPencil className="h-3.5 w-3.5" />
        </Button>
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
