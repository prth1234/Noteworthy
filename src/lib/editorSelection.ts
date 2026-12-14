const TEXT_SURFACE = "[data-rich-block], [data-rich], [data-tbl-cell]";

export function readEditorSelection(editor: HTMLElement | null) {
  if (!editor) return null;
  const selection = editor.ownerDocument.getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount || !selection.toString().trim()) return null;

  const range = selection.getRangeAt(0);
  const start = range.startContainer;
  const element = start.nodeType === 1 ? start as Element : start.parentElement;
  const host = element?.closest<HTMLElement>(TEXT_SURFACE);
  if (!host || !editor.contains(host) || !host.contains(range.endContainer)) return null;
  return { host, range };
}

export function preserveEditorSelection(editor: HTMLElement | null): (() => void) | null {
  const current = readEditorSelection(editor);
  if (!current) return null;
  const { host } = current;
  const range = current.range.cloneRange();

  return () => {
    const selection = host.ownerDocument.getSelection();
    if (!selection || !host.isConnected || !host.isContentEditable ||
      !host.contains(range.startContainer) || !host.contains(range.endContainer)) return;
    // Focusing a newly editable block can reset its selection in WebKit.
    host.focus({ preventScroll: true });
    selection.removeAllRanges();
    selection.addRange(range);
  };
}
