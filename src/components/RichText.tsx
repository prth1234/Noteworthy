import { useLayoutEffect, useRef } from "react";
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

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (initializedFor.current !== p.blockId) {
      initializedFor.current = p.blockId;
      el.innerHTML = html;
      return;
    }
    if (document.activeElement === el) return;
    if (el.innerHTML !== html) el.innerHTML = html;
  }, [p.blockId, html]);

  return (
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
      data-ph={p.hint || undefined}
      onInput={p.onInput}
      onKeyDown={p.onKeyDown}
      onPaste={p.onPaste}
      onFocus={p.onFocus}
      onBlur={p.onBlur}
      onClick={p.onClickLink}
    />
  );
}
