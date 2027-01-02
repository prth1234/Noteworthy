export type BlockType =
  | "paragraph"
  | "h1" | "h2" | "h3" | "h4" | "h5" | "h6"
  | "bullet" | "numbered" | "todo"
  | "quote" | "callout" | "divider"
  | "code" | "html" | "table" | "bookmark" | "image";

export interface TableCell { value: string }
export interface TableData {
  headers: string[];
  rows: string[][];
}

export interface Block {
  id: string;
  type: BlockType;
  text: string;
  language?: string;
  checked?: boolean;
  level?: number;
  /** Code blocks: soft-wrap long lines (default false = horizontal scroll). */
  wrap?: boolean;
  /** Code blocks: per-block font-size override (falls back to settings). */
  codeSize?: number;
  /** Code blocks: per-block height override in px (0 / unset = auto-fit or app default). */
  codeHeight?: number;
  /** Bookmark blocks: fetched favicon URL (offline letter tile fallback). Bookmark `text` = card title, `url` = target. */
  icon?: string;
  table?: TableData;
  url?: string;
}

export interface Note {
  id: string;
  title: string;
  blocks: Block[];
  tags: string[];
  favorite: boolean;
  /** Pinned notes always cluster top/bottom (see pinPosition). */
  pinned: boolean;
  /** Per-note icon override (registry id or emoji id); null = app default. */
  icon: string | null;
  /** Per-page display prefs (all optional; unset = app defaults). */
  font?: string | null;
  smallText?: boolean;
  fullWidth?: boolean;
  locked?: boolean;
  folderId: string | null;
  parentId?: string | null;
  createdAt: number;
  updatedAt: number;
  /** Timestamp when moved to Trash; purged permanently after 24h. */
  deletedAt?: number | null;
  /** True when index metadata came from Drive before the note body was cached locally. */
  pendingRemote?: boolean;
}

export interface Folder { id: string; name: string }

export type TagAvatarColor = "default" | "primary" | "secondary" | "success" | "info" | "discovery" | "danger";
export type TagAvatarVariant = "soft" | "solid";
export type TagAvatarStyle = "icon" | "initial" | "color";
export type TagAvatarShape = "circle" | "rounded";

/** User-created organization tag (icon or emoji + name). Order = array order. */
export interface Tag {
  id: string;
  name: string;
  /** Registry icon id or raw custom emoji. */
  icon: string;
  /** OpenAI SDK UI Avatar semantic color ("default" = quiet monochrome outline; legacy hex strings also supported). */
  color?: TagAvatarColor | string;
  /** OpenAI SDK UI Avatar variant ("soft" or "solid"). */
  variant?: TagAvatarVariant;
  /** Avatar content mode: icon (default), initial monogram, or pure color fill. */
  avatarStyle?: TagAvatarStyle;
  /** Avatar shape: "circle" (default) or "rounded" squircle. */
  avatarShape?: TagAvatarShape;
  /** Optional custom hex accent color override (e.g. "#0000FF"). */
  customColor?: string;
}

export type FavPosition = "top" | "bottom" | "keep";
export type NoteSort = "created-desc" | "created-asc" | "updated-desc" | "title-asc";

/**
 * What happens when a bare URL is pasted:
 * - "mention":  inline chip (favicon + page title) that sits in the text line
 * - "bookmark": full-width card block (image, title, description, URL)
 * - "ask":      paste as a link, then offer Mention / Bookmark / Keep link
 * - "link":     keep as a plain clickable link
 * - "plain":    keep as raw URL text
 * - "off":      never convert or suggest
 */
export type SmartUrlMode = "ask" | "mention" | "bookmark" | "link" | "plain" | "off";
export type GrainTexture = "sand" | "fine" | "paper" | "canvas";
export type GrainTarget = "sidebar" | "main" | "both";
export type BulletStyle = "dot" | "ring" | "dash" | "star" | "diamond" | "arrow" | "square" | "heart";

export const BULLET_GLYPHS: Record<BulletStyle, [string, string, string]> = {
  dot: ["•", "◦", "▪"],
  ring: ["○", "◦", "·"],
  dash: ["–", "—", "·"],
  star: ["✦", "✧", "·"],
  diamond: ["◆", "◇", "·"],
  arrow: ["▸", "▹", "·"],
  square: ["▪", "▫", "·"],
  heart: ["♥", "♡", "·"],
};

export function resolveBulletGlyphs(style?: string): [string, string, string] {
  if (!style) return BULLET_GLYPHS.dot;
  if (style in BULLET_GLYPHS) return BULLET_GLYPHS[style as BulletStyle];
  return [style, style, style];
}

export interface Settings {
  theme: string;
  font: string;
  fontSize: number;
  titleFontSize: number;
  lineHeight: number;
  editorWidth: "narrow" | "comfortable" | "wide";
  smartUrl: SmartUrlMode;
  bulletStyle?: string;
  /** Gap in px between bullet marker and text (default 12). */
  bulletGap?: number;
  autoSave: boolean;
  spellcheck: boolean;
  showLineNumbers: boolean;
  codeFontSize: number;
  /** Default code block height in px (0 = auto-fit content). */
  codeBlockHeight: number;
  /** Root font-size px: scales the whole interface (rem-based). */
  uiScale: number;
  sidebarDensity: "ultra" | "compact" | "comfortable" | "spacious";
  sidebarSelectionStyle: "highlight" | "squiggle";
  sidebarSelectionColor: string;
  showTabs: boolean;
  translucentSearch: boolean;
  translucentSidebar: boolean;
  grainTexture?: GrainTexture;
  grainAmount?: number;
  grainTarget?: GrainTarget;
  showAddBlock: boolean;
  noteIcon: string;
  favIcon: string;
  linkIcon: string;
  iconPlacement: "tabs" | "sidebar" | "both";
  favPosition: FavPosition;
  pinPosition: "top" | "bottom";
  noteSort?: NoteSort;
  /** Light / Dark / follow macOS. */
  appearance: "system" | "light" | "dark";
  lightTheme: string;
  darkTheme: string;
  globalShortcut: string;
  globalShortcutEnabled: boolean;
  globalShortcutToggle?: boolean;
  /** Selection / multi-block highlight customization. */
  selectionColor: string;
  selectionOpacity: number;
  selectionRadius: "none" | "md" | "lg";
  /** Optional sidebar heading customization (defaults to "Noteworthy", no icon, theme text color). */
  appTitle?: string;
  appTitleIcon?: string;
  appTitleColor?: string;
  /** Optional note ID shown as the top action in Search panel ("" = empty New note). */
  searchPrimaryNoteId?: string;
  /** How custom tags are displayed in the sidebar: vertical list or overlapping avatars. */
  tagDisplay?: "list" | "avatars";
}

export const DEFAULT_SETTINGS: Settings = {
  theme: "light-graphite",
  font: "System (SF Pro)",
  fontSize: 15,
  titleFontSize: 32,
  lineHeight: 1.65,
  editorWidth: "comfortable",
  smartUrl: "mention",
  bulletStyle: "dot",
  bulletGap: 12,
  autoSave: true,
  spellcheck: true,
  showLineNumbers: false,
  codeFontSize: 12,
  codeBlockHeight: 0,
  uiScale: 16,
  sidebarDensity: "compact",
  sidebarSelectionStyle: "squiggle",
  sidebarSelectionColor: "#ffe32e",
  showTabs: true,
  translucentSearch: true,
  translucentSidebar: false,
  grainTexture: "sand",
  grainAmount: 0,
  grainTarget: "sidebar",
  showAddBlock: true,
  noteIcon: "apps",
  favIcon: "heart",
  linkIcon: "star-four",
  iconPlacement: "tabs",
  favPosition: "keep",
  pinPosition: "top",
  noteSort: "created-desc",
  appearance: "system",
  lightTheme: "light-graphite",
  darkTheme: "dark-graphite",
  globalShortcut: "Cmd+H",
  globalShortcutEnabled: true,
  globalShortcutToggle: true,
  selectionColor: "default",
  selectionOpacity: 14,
  selectionRadius: "md",
  appTitle: "",
  appTitleIcon: "",
  appTitleColor: "",
  searchPrimaryNoteId: "",
  tagDisplay: "avatars",
};
