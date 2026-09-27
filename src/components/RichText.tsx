import { useEffect, useRef } from "react";
import { renderInline } from "@/lib/blocks";
import { cn } from "@/lib/utils";

interface Props {
  blockId: string;
  text: string;
  className?: string;
  hint?: string;
  spellcheck?: boolean;
  registerRef: (el: HTMLDivElement | null) => void;
  onInput: () => void;
  onKeyDown: (e: React.KeyboardEvent<HTMLDivElement>) => void;
  onPaste: (e: React.ClipboardEvent<HTMLDivElement>) => void;
  onFocus: () => void;
  onBlur: () => void;
  onClickLink: (e: React.MouseEvent<HTMLDivElement>) => void;
}

/**
 * Rich text surface: renders formatted HTML (no visible markers) while the
 * block model + storage stay Markdown. Uncontrolled — React only reconciles
 * the DOM for external changes (morphs, reloads); own keystrokes never
 * re-render, so the caret is never disturbed. Selection tracking lives in a
 * document-level selectionchange listener in the Editor (catches every
 * collapse/move, so the format menu can never go stale).
 */
export function RichText(p: Props) {
  const ref = useRef<HTMLDivElement | null>(null);
  const html = renderInline(p.text);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Own edits: skip (focused). External change while blurred: reconcile.
    if (document.activeElement === el) return;
    if (el.innerHTML !== html) el.innerHTML = html;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [html]);

  return (
    <div
      ref={(el) => {
        ref.current = el;
        p.registerRef(el);
      }}
      data-rich-block={p.blockId}
      className={cn("w-full bg-transparent outline-none", p.className)}
      contentEditable
      suppressContentEditableWarning
      spellCheck={p.spellcheck}
      data-ph={p.hint || undefined}
      dangerouslySetInnerHTML={{ __html: html }}
      onInput={p.onInput}
      onKeyDown={p.onKeyDown}
      onPaste={p.onPaste}
      onFocus={p.onFocus}
      onBlur={p.onBlur}
      onClick={p.onClickLink}
    />
  );
}
