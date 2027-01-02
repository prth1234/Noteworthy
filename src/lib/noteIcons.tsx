import type { ComponentType } from "react";
import {
  FileText, StickyNote, NotebookPen, BookOpen, Layers, Hash,
  Sparkles, Zap, Rocket, Ghost, Crown, Gem, Coffee, Palette, Leaf,
  Star, Heart, Bookmark, Flame, ThumbsUp, Folder, Code2, Terminal,
  Compass, Lightbulb, Moon, Award, Flag, Pin,
} from "lucide-react";
import { RiAppsLine } from "react-icons/ri";
import { GoDot } from "react-icons/go";
import { HiOutlineSquares2X2 } from "react-icons/hi2";
import { cn } from "./utils";

export interface IconOption {
  id: string;
  label: string;
  Icon?: ComponentType<{ className?: string; style?: React.CSSProperties }>;
  emoji?: string;
}

/** Page/note mark, user-swappable in Settings → Appearance. */
export const NOTE_ICONS: IconOption[] = [
  { id: "apps", label: "Grid", Icon: RiAppsLine },
  { id: "squares", label: "Squares", Icon: HiOutlineSquares2X2 },
  { id: "dot", label: "Dot", Icon: GoDot },
  { id: "file", label: "Document", Icon: FileText },
  { id: "sticky", label: "Sticky", Icon: StickyNote },
  { id: "pen", label: "Pen", Icon: NotebookPen },
  { id: "book", label: "Book", Icon: BookOpen },
  { id: "layers", label: "Layers", Icon: Layers },
  { id: "folder", label: "Folder", Icon: Folder },
  { id: "hash", label: "Hash", Icon: Hash },
  { id: "code", label: "Code", Icon: Code2 },
  { id: "terminal", label: "Terminal", Icon: Terminal },
  { id: "sparkles", label: "Sparkles", Icon: Sparkles },
  { id: "zap", label: "Zap", Icon: Zap },
  { id: "fire", label: "Flame", Icon: Flame },
  { id: "bulb", label: "Idea", Icon: Lightbulb },
  { id: "rocket", label: "Rocket", Icon: Rocket },
  { id: "compass", label: "Compass", Icon: Compass },
  { id: "ghost", label: "Ghost", Icon: Ghost },
  { id: "crown", label: "Crown", Icon: Crown },
  { id: "gem", label: "Gem", Icon: Gem },
  { id: "coffee", label: "Coffee", Icon: Coffee },
  { id: "palette", label: "Palette", Icon: Palette },
  { id: "leaf", label: "Leaf", Icon: Leaf },
  { id: "moon", label: "Moon", Icon: Moon },
];

/** Favorite mark, user-swappable in Settings → Appearance. */
export const FAV_ICONS: IconOption[] = [
  { id: "heart", label: "Heart", Icon: Heart },
  { id: "star", label: "Star", Icon: Star },
  { id: "bookmark", label: "Bookmark", Icon: Bookmark },
  { id: "pin", label: "Pin", Icon: Pin },
  { id: "flame", label: "Flame", Icon: Flame },
  { id: "thumbs", label: "Thumbs up", Icon: ThumbsUp },
  { id: "sparkles", label: "Sparkles", Icon: Sparkles },
  { id: "award", label: "Award", Icon: Award },
  { id: "flag", label: "Flag", Icon: Flag },
];

function isKnown(id: string): boolean {
  return NOTE_ICONS.some((o) => o.id === id);
}

const EMOJI_RE = /\p{Extended_Pictographic}/u;

/** Custom user-supplied emoji, image URL/data-URI, or explicit `custom:<glyph>`. */
export function isCustomImage(id: string): boolean {
  return /^https?:\/\/|^data:image\//i.test(id);
}

export function isCustomEmoji(id: string): boolean {
  return !isKnown(id) && (EMOJI_RE.test(id) || id.startsWith("custom:") || isCustomImage(id));
}

/** Normalize a user-entered icon: keep emoji/URLs as-is, otherwise store a short custom glyph. */
export function normalizeCustomIcon(raw: string): string {
  const value = raw.trim();
  return isCustomImage(value) || EMOJI_RE.test(value) ? value : `custom:${value.slice(0, 3)}`;
}

function Glyph({ opt, className, style }: { opt: IconOption; className?: string; style?: React.CSSProperties }) {
  if (opt.emoji) {
    return (
      <span style={style} className={cn("inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center text-[13px] leading-none", className)}>
        {opt.emoji}
      </span>
    );
  }
  const C = opt.Icon!;
  return <C className={className} style={style} />;
}

export function NoteIcon({ id, className, style }: { id?: string | null; className?: string; style?: React.CSSProperties }) {
  if (id && isCustomImage(id)) {
    return (
      <img
        src={id}
        alt=""
        aria-hidden
        style={style}
        className={cn("h-3.5 w-3.5 shrink-0 rounded-[3px] object-contain", className)}
      />
    );
  }
  if (id && isCustomEmoji(id)) {
    const glyph = id.startsWith("custom:") ? id.slice(7) : id;
    return (
      <span style={style} className={cn("inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center text-[13px] leading-none", className)}>
        {glyph}
      </span>
    );
  }
  const opt = NOTE_ICONS.find((o) => o.id === id) ?? NOTE_ICONS[0];
  return <Glyph opt={opt} className={className} style={style} />;
}

export function FavIcon({ id, className }: { id?: string; className?: string }) {
  const opt = FAV_ICONS.find((o) => o.id === id) ?? FAV_ICONS[0];
  return <Glyph opt={opt} className={className} />;
}

/** Where custom note icons appear. Default: tabs only, dots in the sidebar. */
export type IconPlacement = "tabs" | "sidebar" | "both";

/** Effective icon for a note: per-note override, else the app default. */
export function resolveNoteIcon(noteIcon: string | null | undefined, appDefault: string): string {
  if (noteIcon && (NOTE_ICONS.some((o) => o.id === noteIcon) || isCustomEmoji(noteIcon))) return noteIcon;
  if (NOTE_ICONS.some((o) => o.id === appDefault) || (appDefault && isCustomEmoji(appDefault))) return appDefault;
  return "apps";
}

function validDefault(appDefault: string): string {
  if (NOTE_ICONS.some((o) => o.id === appDefault) || (appDefault && isCustomEmoji(appDefault))) return appDefault;
  return "apps";
}

/** Icon id for a tab: the custom icon when placement includes tabs. */
export function tabIconId(noteIcon: string | null | undefined, appDefault: string, placement: IconPlacement): string {
  if (placement === "tabs" || placement === "both") return resolveNoteIcon(noteIcon, appDefault);
  return validDefault(appDefault);
}

/** Icon id for a sidebar row, or null for the classic dot. */
export function sidebarIconId(noteIcon: string | null | undefined, appDefault: string, placement: IconPlacement): string | null {
  if (placement === "sidebar" || placement === "both") return resolveNoteIcon(noteIcon, appDefault);
  return null;
}
