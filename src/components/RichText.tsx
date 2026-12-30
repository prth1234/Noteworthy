import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { NoteIcon } from "@/lib/noteIcons";
import { domainOf } from "@/lib/urls";
import { LetterTile } from "./LinkPreview";
import { stripNoteLinkIcons } from "@/lib/rich";
import { renderInline } from "@/lib/blocks";
import { cn } from "@/lib/utils";

interface Props {
  blockId: string;
  text: string;
  className?: string;
  hint?: string;
  spellcheck?: boolean;
  readOnly?: boolean;
  registerRef: (el: HTMLDivElement | null) => void;
  onInput: () => void;
  onKeyDown: (e: React.KeyboardEvent<HTMLDivElement>) => void;
  onPaste: (e: React.ClipboardEvent<HTMLDivElement>) => void;
  onFocus: () => void;
  onBlur: () => void;
  onClickLink: (e: React.MouseEvent<HTMLDivElement>) => void;
  resolveNoteLink?: (id: string) => { title: string; icon?: string | null } | null;
}

/**
 * Rich text surface: renders formatted HTML (no visible markers) while the
 * block model + storage stay Markdown. Genuinely uncontrolled — never uses
 * dangerouslySetInnerHTML so React re-renders (e.g. toggling data-ph hint or
 * className on the first keystroke / paste) never rewrite innerHTML and reset
 * the caret. DOM is populated on mount/blockId change and reconciled on
 * external updates only while blurred.
 */
export function RichText(p: Props) {
  const ref = useRef<HTMLDivElement | null>(null);
  const initializedFor = useRef<string | null>(null);
  const html = renderInline(p.text);
  const [icons, setIcons] = useState<{ mount: HTMLElement; icon?: string; url?: string; showDomain?: boolean }[]>([]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (initializedFor.current !== p.blockId) {
      initializedFor.current = p.blockId;
      el.innerHTML = html;
    } else if (document.activeElement !== el && stripNoteLinkIcons(el.innerHTML) !== html) {
      el.innerHTML = html;
    }
    const nextIcons: typeof icons = [];
    el.querySelectorAll<HTMLAnchorElement>("a[data-note-link]").forEach((link) => {
      const id = link.dataset.noteLink;
      const target = id ? p.resolveNoteLink?.(id) : null;
      let mount = link.querySelector<HTMLElement>("i[data-note-link-icon]");
      const label = (link.textContent ?? "").slice(mount?.textContent?.length ?? 0);
      if (document.activeElement !== el && target?.title.trim() && (label === "Untitled" || !label)) {
        link.textContent = target.title.trim();
        mount = null;
      }
      if (!target?.icon) {
        mount?.remove();
        return;
      }
      if (!mount) {
        mount = document.createElement("i");
        mount.setAttribute("data-note-link-icon", "");
        mount.setAttribute("contenteditable", "false");
        mount.setAttribute("aria-hidden", "true");
        link.prepend(mount);
      }
      nextIcons.push({ mount, icon: target.icon });
    });
    el.querySelectorAll<HTMLAnchorElement>('a[href^="http"]:not([data-note-link])').forEach((link) => {
      const href = link.getAttribute("href");
      if (!href) return;
      let mount = link.querySelector<HTMLElement>("i[data-ext-link-icon]");
      const rawLabel = Array.from(link.childNodes)
        .filter((n) => n !== mount)
        .map((n) => n.textContent ?? "")
        .join("")
        .trim();
      const isPlainUrl = !rawLabel || rawLabel === href || /^https?:\/\/\S+$/i.test(rawLabel);
      if (isPlainUrl) {
        mount?.remove();
        link.removeAttribute("contenteditable");
        link.style.cursor = "pointer";
        return;
      }
      link.setAttribute("contenteditable", "false");
      link.style.cursor = "pointer";
      const dom = domainOf(href);
      const showDomain = !!dom && rawLabel.toLowerCase() !== dom.toLowerCase() && rawLabel.toLowerCase() !== `www.${dom.toLowerCase()}`;
      if (!mount) {
        mount = document.createElement("i");
        mount.setAttribute("data-ext-link-icon", "");
        mount.setAttribute("contenteditable", "false");
        mount.setAttribute("aria-hidden", "true");
        mount.style.display = "inline-flex";
        mount.style.alignItems = "center";
        mount.style.gap = "6px";
        mount.style.verticalAlign = "-2px";
        mount.style.marginRight = "6px";
        mount.style.textDecoration = "none";
        link.prepend(mount);
      }
      // Guarantee a real text node after every atomic link so WKWebView can place a visible caret on the same line.
      if (!link.nextSibling || (link.nextSibling.nodeType !== Node.TEXT_NODE)) {
        link.after(document.createTextNode("\u00A0"));
      }
      nextIcons.push({ mount, url: href, showDomain });
    });
    setIcons(nextIcons);
  }, [p.blockId, html, p.resolveNoteLink]);

  return (
    <>
      <div
        ref={(el) => {
          ref.current = el;
          p.registerRef(el);
        }}
        data-rich-block={p.blockId}
        className={cn("min-h-[1.5em] w-full bg-transparent outline-none", p.className)}
        contentEditable={!p.readOnly}
        suppressContentEditableWarning
        spellCheck={p.spellcheck}
        autoCorrect="off"
        autoCapitalize="off"
        data-ph={p.hint || undefined}
        onInput={p.onInput}
        onKeyDown={p.onKeyDown}
        onPaste={p.onPaste}
        onFocus={p.onFocus}
        onBlur={p.onBlur}
        onClick={p.onClickLink}
      />
      {icons.map(({ mount, icon, url, showDomain }) => createPortal(
        url
          ? (
            <span className="inline-flex items-center gap-1.5 no-underline">
              <LetterTile url={url} className="size-4 shrink-0 rounded-sm" />
              {showDomain && (
                <span className="text-[13px] font-normal text-[var(--noto-text-secondary)] no-underline">
                  {domainOf(url)}
                </span>
              )}
            </span>
          )
          : <NoteIcon id={icon!} className="size-3.5 shrink-0 text-[var(--noto-text-secondary)]" />,
        mount,
      ))}
    </>
  );
}
