import { isTauri } from "./utils";

/** Canonical keyboard shortcuts (macOS conventions, ⌘-first). */
export interface Shortcut { id: string; label: string; keys: string; action: string }

export const SHORTCUTS: Shortcut[] = [
  { id: "new-note", label: "New note", keys: "⌘ N", action: "Create a new note" },
  { id: "new-tab", label: "New tab", keys: "⌘ T", action: "Create a new note in a new tab (unless ⌘T is assigned elsewhere)" },
  { id: "new-titled", label: "New page with title", keys: "⇧ ⌘ N", action: "In search: create a page titled with the query" },
  { id: "new-tag", label: "New tag", keys: "⌘ ⇧ T", action: "Create a new tag in the sidebar" },
  { id: "settings", label: "Settings", keys: "⌘ ,", action: "Open settings" },
  { id: "settings-keyboard", label: "Keyboard settings", keys: "⌘ /", action: "Open Keyboard shortcuts in Settings" },
  { id: "settings-appearance", label: "Appearance settings", keys: "⌘ ⇧ A", action: "Open Appearance in Settings" },
  { id: "settings-editor", label: "Editor settings", keys: "⌘ ⇧ E", action: "Open Editor in Settings" },
  { id: "settings-organize", label: "Organize settings", keys: "⌘ ⇧ O", action: "Open Organize in Settings" },
  { id: "settings-data", label: "Data settings", keys: "⌘ ⇧ D", action: "Open Data in Settings" },
  { id: "settings-about", label: "About settings", keys: "⌘ ⇧ I", action: "Open About in Settings" },
  { id: "search", label: "Search", keys: "⌘ K", action: "Open search / command palette" },
  { id: "lock-note", label: "Lock / unlock note", keys: "⌘ L", action: "Lock or unlock the active note" },
  { id: "lock-all", label: "Lock all notes", keys: "⌘ ⇧ L", action: "Lock all unlocked notes" },
  { id: "note-back", label: "Back", keys: "⌘ [", action: "Go back in note history" },
  { id: "note-forward", label: "Forward", keys: "⌘ ]", action: "Go forward in note history" },
  { id: "sidebar", label: "Toggle sidebar", keys: "⌘ \\", action: "Show / hide sidebar" },
  { id: "slash", label: "Slash menu", keys: "/", action: "Insert any block" },
  { id: "select-all", label: "Select all", keys: "⌘ A ×2", action: "First the block, then the whole page" },
  { id: "h1", label: "Heading 1", keys: "⌘ ⌥ 1", action: "Turn block into H1" },
  { id: "h2", label: "Heading 2", keys: "⌘ ⌥ 2", action: "Turn block into H2" },
  { id: "h3", label: "Heading 3", keys: "⌘ ⌥ 3", action: "Turn block into H3" },
  { id: "h4", label: "Heading 4", keys: "⌘ ⌥ 4", action: "Turn block into H4" },
  { id: "bold", label: "Bold", keys: "⌘ B", action: "Wrap selection in **bold**" },
  { id: "italic", label: "Italic", keys: "⌘ I", action: "Wrap selection in *italic*" },
  { id: "underline", label: "Underline", keys: "⌘ U", action: "Wrap selection in underline" },
  { id: "inline-code", label: "Inline code", keys: "⌘ E", action: "Wrap selection in `code`" },
  { id: "code-block", label: "Code block", keys: "⌘ ⌥ C", action: "Turn block into code" },
  { id: "bullet", label: "Bulleted list", keys: "⌘ ⇧ 7", action: "Turn block into bullet" },
  { id: "numbered", label: "Numbered list", keys: "⌘ ⇧ 8", action: "Turn block into numbered list" },
  { id: "todo", label: "Todo", keys: "⌘ ⌥ T", action: "Turn block into todo" },
  { id: "quote", label: "Quote", keys: "⌘ ⌥ Q", action: "Turn block into quote" },
  { id: "link", label: "Link", keys: "⌘ ⇧ K", action: "Wrap selection as [text](url)" },
  { id: "delete-note", label: "Delete note", keys: "⌘ ⌫", action: "Delete the current note (outside text fields)" },
  { id: "quick-open", label: "Quick open (global)", keys: "⌘ H", action: "Open quick search from anywhere — configurable below" },
  { id: "zoom-in", label: "Zoom in", keys: "⌘ =", action: "Enlarge the whole interface" },
  { id: "zoom-out", label: "Zoom out", keys: "⌘ −", action: "Shrink the whole interface" },
  { id: "zoom-reset", label: "Reset zoom", keys: "⌘ 0", action: "Back to default interface size" },
  { id: "next-tab", label: "Next tab", keys: "⌃ Tab", action: "Go to next open note" },
  { id: "prev-tab", label: "Previous tab", keys: "⌃ ⇧ Tab", action: "Go to previous open note" },
  { id: "close-tab", label: "Close tab", keys: "⌘ W", action: "Close current tab" },
];

const webKeys: Record<string, string> = {
  "new-note": "⌘ ⌥ N",
  "new-titled": "⌘ ⌥ ⇧ N",
  search: "⌘ K / ⌘ ⌥ K",
  "lock-note": "⌘ L / ⌘ ⌥ L",
  "close-tab": "⌘ ⌥ W",
  "next-tab": "⌘ ⌥ ↓",
  "prev-tab": "⌘ ⌥ ⇧ ↓",
};

export const desktopShortcutIds = new Set(["new-tab", "quick-open", "zoom-in", "zoom-out", "zoom-reset"]);

export function shortcutKeys(id: string): string {
  const native = SHORTCUTS.find((shortcut) => shortcut.id === id)?.keys ?? "";
  if (isTauri()) return native;
  const keys = webKeys[id] ?? native;
  return /Mac|iPhone|iPad|iPod/.test(navigator.platform) ? keys : keys.replace(/⌘/g, "Ctrl").replace(/⌥/g, "Alt");
}
