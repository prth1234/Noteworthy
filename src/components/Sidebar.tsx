import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  AllProductsExplore, Check, ComposeEditSquare, ConnectApps, Copy, DotsHorizontal, ExpandLg, Heart, HeartFilled,
  Pin, PinFilled, Plus, Search, SettingsCog,
  Tag as TagIcon, Trash, XCircleCrossedClose,
} from "@openai/apps-sdk-ui/components/Icon";
import { Avatar, AvatarGroup } from "@openai/apps-sdk-ui/components/Avatar";
import { Button } from "@openai/apps-sdk-ui/components/Button";
import { Input } from "@openai/apps-sdk-ui/components/Input";
import { Menu } from "@openai/apps-sdk-ui/components/Menu";
import { Popover } from "@openai/apps-sdk-ui/components/Popover";
import { Tooltip } from "@openai/apps-sdk-ui/components/Tooltip";
import { ArrowDownAZ, LayoutList, ListFilter, Loader, Lock, Pencil, RotateCcw, Unlock, X } from "lucide-react";
import { NOTE_ICONS, NoteIcon, normalizeCustomIcon, resolveNoteIcon, sidebarIconId, type IconPlacement } from "@/lib/noteIcons";
import { applyClusters, TAG_COLORS } from "@/lib/tags";
import { shortcutKeys } from "@/lib/shortcuts";
import { TRASH_TTL_MS } from "@/lib/store";
import type { FavPosition, Note, NoteSort, Settings, Tag } from "@/lib/types";
import { cn } from "@/lib/utils";

interface TrashedItem extends Note {
  deletedAt: number;
}

interface Props {
  notes: Note[];
  trashedNotes: TrashedItem[];
  activeId: string | null;
  previewTrashedId?: string | null;
  onPreviewTrashed?: (id: string | null) => void;
  collapsed: boolean;
  onToggle: () => void;
  onOpen: (id: string) => void;
  onNew: () => void;
  onDelete: (id: string) => void;
  visibleNoteIdsRef: { current: string[] };
  onRestore: (id: string) => void;
  onPurge: (id: string) => void;
  onEmptyTrash: () => void;
  onFavorite: (id: string) => void;
  onSearch: () => void;
  onSettings: () => void;
  width: number;
  translucent?: boolean;
  onWidth: (w: number) => void;
  density: Settings["sidebarDensity"];
  selectionStyle?: Settings["sidebarSelectionStyle"];
  selectionColor?: string;
  noteIconDefault: string;
  iconPlacement: IconPlacement;
  favIconId: string;
  onSetIcon: (id: string, icon: string | null) => void;
  onSetDefaultIcon: (icon: string) => void;
  tags: Tag[];
  tagDisplay?: "list" | "avatars";
  onTagDisplay?: (mode: "list" | "avatars") => void;
  pinPosition: "top" | "bottom";
  favPosition: FavPosition;
  noteSort?: NoteSort;
  onNoteSort: (sort: NoteSort) => void;
  onTogglePin: (id: string) => void;
  onToggleLock: (id: string) => void;
  editorWidth: Settings["editorWidth"];
  onToggleWide: (id: string, wide: boolean) => void;
  onDuplicate: (id: string) => void;
  onCopyMarkdown: (n: Note) => void;
  onRefresh: () => void;
  onAddTag: (name: string) => string | null;
  newTagSeq?: number;
  onRenameTag?: (id: string, name: string) => boolean;
  onSetTagIcon?: (id: string, icon: string) => void;
  onSetTagColor?: (id: string, color: string) => void;
  onDeleteTag?: (id: string) => void;
  onToggleNoteTag: (noteId: string, tagId: string) => void;
  onCheckUpdates?: () => void;
  updateAvailable?: boolean;
  updatingNoteIds?: ReadonlySet<string>;
  autoSave?: boolean;
  syncStatus?: "idle" | "syncing" | "error";
  loadingDrive?: boolean;
}

const DENSITY_ROW: Record<Settings["sidebarDensity"], string> = {
  ultra: "h-[26px] px-2.5 text-[13px]",
  compact: "h-[29px] px-2.5 text-[13.5px]",
  comfortable: "h-[32px] px-2.5 text-[13.5px]",
  spacious: "h-[38px] px-2.5 text-[14px]",
};

const isMac =
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);

const tip = (label: string, shortcut?: string) => (
  <span className="inline-flex items-center gap-1.5">
    <span>{label}</span>
    {shortcut && (
      <kbd className="rounded-full bg-[var(--noto-active)] px-1.5 py-px font-sans text-[10px] font-medium text-[var(--noto-text-secondary)]">
        {shortcut}
      </kbd>
    )}
  </span>
);

export function Sidebar(p: Props) {
  const [section, setSection] = useState<string>("all");
  const [recentsFilter, setRecentsFilter] = useState<"top" | "child" | "all">("top");
  const [tagFilter, setTagFilter] = useState<"top" | "child" | "all">("all");
  const [modHeld, setModHeld] = useState(false);
  const [ctrlHeld, setCtrlHeld] = useState(false);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [noteIconInput, setNoteIconInput] = useState("");
  const [openTagPickerId, setOpenTagPickerId] = useState<string | null>(null);
  const [avatarColorMenu, setAvatarColorMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [tagIconInput, setTagIconInput] = useState("");
  const [tagNoteQuery, setTagNoteQuery] = useState("");
  const [editingTagId, setEditingTagId] = useState<string | null>(null);
  const [editingTagName, setEditingTagName] = useState("");
  const [newTagOpen, setNewTagOpen] = useState(false);
  const [newTagName, setNewTagName] = useState("");
  const newTagInputRef = useRef<HTMLInputElement>(null);
  const listScrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!p.newTagSeq) return;
    setNewTagOpen(true);
    setNewTagName("");
    requestAnimationFrame(() => newTagInputRef.current?.focus());
  }, [p.newTagSeq]);

  const commitNewTag = () => {
    const clean = newTagName.trim();
    setNewTagOpen(false);
    setNewTagName("");
    if (clean) p.onAddTag(clean);
  };

  useEffect(() => {
    if (!avatarColorMenu) return;
    const onDown = () => setAvatarColorMenu(null);
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setAvatarColorMenu(null); };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [avatarColorMenu]);

  useEffect(() => {
    if (!openTagPickerId || !p.onDeleteTag) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && (e.key === "Backspace" || e.key === "Delete")) {
        const active = document.activeElement;
        if (active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA")) return;
        e.preventDefault();
        e.stopPropagation();
        const tagId = openTagPickerId;
        setOpenTagPickerId(null);
        if (section === `tag:${tagId}`) setSection("all");
        p.onDeleteTag?.(tagId);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [openTagPickerId, p.onDeleteTag, section]);

  useEffect(() => {
    if (!openMenuId) return;
    const menuNote = p.notes.find((n) => n.id === openMenuId);
    if (!menuNote) return;
    const onMenuKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.altKey) return;
      const mod = e.metaKey || e.ctrlKey;
      const k = e.key.toLowerCase();
      if (!mod && !e.shiftKey) {
        if (k === "f") {
          e.preventDefault(); e.stopPropagation();
          p.onFavorite(menuNote.id);
          setOpenMenuId(null);
        } else if (k === "p") {
          e.preventDefault(); e.stopPropagation();
          p.onTogglePin(menuNote.id);
          setOpenMenuId(null);
        } else if (k === "w") {
          e.preventDefault(); e.stopPropagation();
          const curWide = menuNote.fullWidth !== undefined ? menuNote.fullWidth : p.editorWidth === "wide";
          p.onToggleWide(menuNote.id, !curWide);
          setOpenMenuId(null);
        } else if (k === "d") {
          e.preventDefault(); e.stopPropagation();
          p.onDuplicate(menuNote.id);
          setOpenMenuId(null);
        } else if (k === "c") {
          e.preventDefault(); e.stopPropagation();
          p.onCopyMarkdown(menuNote);
          setOpenMenuId(null);
        } else if (k === "r") {
          e.preventDefault(); e.stopPropagation();
          setOpenMenuId(null);
          p.onRefresh();
        }
        return;
      }
      if (mod && !e.shiftKey && k === "l") {
        e.preventDefault(); e.stopPropagation();
        p.onToggleLock(menuNote.id);
        setOpenMenuId(null);
      } else if (mod && !e.shiftKey && (e.key === "Backspace" || e.key === "Delete")) {
        e.preventDefault(); e.stopPropagation();
        p.onDelete(menuNote.id);
        setOpenMenuId(null);
      }
    };
    window.addEventListener("keydown", onMenuKey, true);
    return () => window.removeEventListener("keydown", onMenuKey, true);
  }, [openMenuId, p]);

  const list = useMemo(() => {
    const mode = p.noteSort ?? "created-desc";
    let ns = [...p.notes].sort((a, b) => {
      if (mode === "created-asc") return a.createdAt - b.createdAt;
      if (mode === "updated-desc") return b.updatedAt - a.updatedAt;
      if (mode === "title-asc") return (a.title.trim() || "Untitled").localeCompare(b.title.trim() || "Untitled");
      return b.createdAt - a.createdAt;
    });
    if (section === "favs") {
      ns = ns.filter((n) => n.favorite);
      if (tagFilter === "top") ns = ns.filter((n) => !n.parentId);
      else if (tagFilter === "child") ns = ns.filter((n) => !!n.parentId);
    } else if (section.startsWith("tag:")) {
      const id = section.slice(4);
      ns = ns.filter((n) => (n.tags ?? []).includes(id));
      if (tagFilter === "top") ns = ns.filter((n) => !n.parentId);
      else if (tagFilter === "child") ns = ns.filter((n) => !!n.parentId);
    } else {
      if (recentsFilter === "top") ns = ns.filter((n) => !n.parentId);
      else if (recentsFilter === "child") ns = ns.filter((n) => !!n.parentId);
      ns = applyClusters(ns, p.pinPosition, p.favPosition);
    }
    return ns;
  }, [p.notes, section, recentsFilter, tagFilter, p.pinPosition, p.favPosition, p.noteSort]);

  useEffect(() => {
    if (!p.activeId || p.collapsed) return;
    const raf = requestAnimationFrame(() => {
      const container = listScrollRef.current;
      if (!container) return;
      const el = container.querySelector<HTMLElement>(`[data-sidebar-note="${CSS.escape(p.activeId!)}"]`);
      if (!el) return;
      const cRect = container.getBoundingClientRect();
      const eRect = el.getBoundingClientRect();
      if (cRect.height === 0) return;
      if (eRect.top >= cRect.top && eRect.bottom <= cRect.bottom) return;
      container.scrollTop = Math.max(0, container.scrollTop + (eRect.top - cRect.top) - (cRect.height - eRect.height) / 2);
    });
    return () => cancelAnimationFrame(raf);
  }, [p.activeId, p.collapsed, list.length]);

  const { visibleNoteIdsRef } = p;
  useLayoutEffect(() => {
    visibleNoteIdsRef.current = section === "trash" ? [] : list.map((note) => note.id);
  }, [list, section, visibleNoteIdsRef]);

  // Hold Cmd (macOS) / Ctrl (Win/Linux) to show 1–9 indices & jump with Cmd+1..9.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const primaryHeld = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
      if (primaryHeld && !e.altKey && !e.shiftKey) {
        setModHeld(true);
        if (e.key >= "1" && e.key <= "9") {
          const target = list[Number(e.key) - 1];
          if (target) {
            e.preventDefault();
            p.onOpen(target.id);
          }
        }
      } else {
        setModHeld(false);
      }
      const tagModBase = isMac
        ? e.ctrlKey && !e.metaKey && !e.altKey
        : e.altKey && !e.ctrlKey && !e.metaKey;
      if (tagModBase && (e.key === "~" || (e.shiftKey && e.code === "Backquote"))) {
        e.preventDefault();
        setSection((cur) => (cur.startsWith("tag:") ? "all" : cur));
      }
      const tagModHeld = tagModBase && !e.shiftKey;
      if (tagModHeld) {
        setCtrlHeld(true);
        if (e.key === "0" || e.key === "`" || e.code === "Backquote") {
          e.preventDefault();
          setSection((cur) => (cur.startsWith("tag:") ? "all" : cur));
        } else if (e.key >= "1" && e.key <= "9") {
          const targetTag = p.tags[Number(e.key) - 1];
          if (targetTag) {
            e.preventDefault();
            const key = `tag:${targetTag.id}`;
            setSection((cur) => (cur === key ? "all" : key));
          }
        }
      } else {
        setCtrlHeld(false);
      }
      if (!e.metaKey && !e.ctrlKey && !e.altKey && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
        const focusedNote = (e.target as HTMLElement | null)?.closest?.<HTMLElement>("[data-sidebar-note]");
        if (focusedNote) {
          const curId = focusedNote.getAttribute("data-sidebar-note");
          const curIdx = list.findIndex((n) => n.id === curId);
          if (curIdx >= 0) {
            const next = list[curIdx + (e.key === "ArrowDown" ? 1 : -1)];
            if (next) {
              e.preventDefault();
              p.onOpen(next.id);
              requestAnimationFrame(() => {
                document.querySelector<HTMLElement>(`[data-sidebar-note="${CSS.escape(next.id)}"]`)?.focus();
              });
            }
          }
        }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      const primaryHeld = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
      if (!primaryHeld || e.altKey || e.shiftKey) setModHeld(false);
      const tagModHeld = isMac
        ? e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey
        : e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey;
      if (!tagModHeld) setCtrlHeld(false);
    };
    const clear = () => { setModHeld(false); setCtrlHeld(false); };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", clear);
    document.addEventListener("visibilitychange", clear);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", clear);
      document.removeEventListener("visibilitychange", clear);
    };
  }, [list, p.onOpen, p.tags]);

  if (p.collapsed) return null;

  const navBtn = (active: boolean) =>
    cn(
      "flex h-[27px] w-full items-center gap-2 rounded-lg px-2.5 text-[13.5px] leading-none transition-colors",
      active
        ? "bg-[var(--noto-active)] font-medium text-[var(--noto-text)]"
        : "text-[var(--noto-text)]/85 hover:bg-[var(--noto-hover)] hover:text-[var(--noto-text)]",
    );

  const linkNavBtn = (active: boolean) =>
    cn(
      "group flex h-[27px] w-full cursor-pointer items-center gap-2 px-2.5 text-[13.5px] leading-none transition-colors",
      active
        ? "font-medium text-[var(--noto-text)]"
        : "text-[var(--noto-text)]/85 hover:text-[var(--noto-text)]",
    );

  const linkLabelClass = "underline-offset-[3px] decoration-[var(--noto-border-strong)] group-hover:underline group-hover:decoration-[var(--noto-text)]";
  const sidebarIconBtn =
    "flex h-5 w-5 cursor-pointer items-center justify-center rounded-full text-[var(--noto-text-tertiary)] transition-colors hover:bg-[var(--noto-active)] hover:text-[var(--noto-text)]";
  const sidebarPillBtn =
    "cursor-pointer rounded-full px-1.5 py-0.5 text-[11px] transition-colors hover:bg-[var(--noto-active)]";

  return (
    <div className={cn("relative flex h-full w-full flex-col overflow-hidden select-none", p.translucent ? "bg-transparent" : "noto-sidebar")}>
      {/* Top quick actions */}
      <div className="space-y-px px-2.5 pt-0.5 pb-1.5">
        <button type="button" onClick={p.onNew} className={linkNavBtn(false)}>
          <ComposeEditSquare className="h-3.5 w-3.5 shrink-0 text-[var(--noto-text-secondary)] transition-colors group-hover:text-[var(--noto-text)]" />
          <span className="flex-1 text-left"><span className={linkLabelClass}>New note</span></span>
          <span className="font-mono text-[10.5px] text-[var(--noto-text-tertiary)]">{shortcutKeys("new-note").replace(/([⌘⌥⇧⌃])\s+/g, "$1")}</span>
        </button>
        <button type="button" onClick={p.onSearch} className={linkNavBtn(false)}>
          <Search className="h-3.5 w-3.5 shrink-0 text-[var(--noto-text-secondary)] transition-colors group-hover:text-[var(--noto-text)]" />
          <span className="flex-1 text-left"><span className={linkLabelClass}>Search</span></span>
          <span className="font-mono text-[10.5px] text-[var(--noto-text-tertiary)]">⌘K</span>
        </button>
        <button
          type="button"
          onClick={() => setSection(section === "favs" ? "all" : "favs")}
          className={linkNavBtn(section === "favs")}
        >
          {section === "favs" ? (
            <HeartFilled className="h-3.5 w-3.5 shrink-0 text-amber-400" />
          ) : (
            <Heart className="h-3.5 w-3.5 shrink-0 text-[var(--noto-text-secondary)] transition-colors group-hover:text-[var(--noto-text)]" />
          )}
          <span className="flex-1 text-left"><span className={linkLabelClass}>Favorites</span></span>
        </button>
        {p.trashedNotes.length > 0 && (
          <button
            type="button"
            onClick={() => {
              const next = section === "trash" ? "all" : "trash";
              setSection(next);
              if (next !== "trash") p.onPreviewTrashed?.(null);
            }}
            className={navBtn(section === "trash")}
          >
            <Trash className="h-3.5 w-3.5 shrink-0 text-[var(--noto-text-secondary)]" />
            <span className="flex-1 text-left">Trash</span>
            <span className="font-mono text-[10.5px] text-[var(--noto-text-tertiary)]">{p.trashedNotes.length}</span>
          </button>
        )}
      </div>

      {/* Custom tags (only shown when user created tags or creating one) */}
      {(p.tags.length > 0 || newTagOpen) && (
        <div className="px-2.5 pb-2">
          <div className="flex items-center justify-between px-2.5 pb-2 pt-3">
            <span className="text-[11.5px] font-medium text-[var(--noto-text-tertiary)]">
              Tags
            </span>
            <div className="flex items-center gap-0.5">
              <Tooltip content={tip("New tag", shortcutKeys("new-tag").replace(/([⌘⌥⇧⌃])\s+/g, "$1"))} side="top" compact>
                <button
                  type="button"
                  onClick={() => {
                    setNewTagOpen(true);
                    setNewTagName("");
                    requestAnimationFrame(() => newTagInputRef.current?.focus());
                  }}
                  aria-label="New tag"
                  className={sidebarIconBtn}
                >
                  <Plus className="h-3 w-3" />
                </button>
              </Tooltip>
              {p.onTagDisplay && p.tags.length > 0 && (
                <Tooltip
                  content={(p.tagDisplay ?? "avatars") === "avatars" ? "Show as list" : "Show as avatars"}
                  side="top"
                  compact
                >
                  <button
                    type="button"
                    onClick={() => p.onTagDisplay?.((p.tagDisplay ?? "avatars") === "avatars" ? "list" : "avatars")}
                    aria-label={(p.tagDisplay ?? "avatars") === "avatars" ? "Show tags as list" : "Show tags as avatars"}
                    className={sidebarIconBtn}
                  >
                    {(p.tagDisplay ?? "avatars") === "avatars"
                      ? <LayoutList className="h-3.5 w-3.5" />
                      : <AllProductsExplore className="h-3.5 w-3.5" />}
                  </button>
                </Tooltip>
              )}
            </div>
          </div>
          {newTagOpen && (
            <div className="px-2 pb-2">
              <input
                ref={newTagInputRef}
                autoFocus
                value={newTagName}
                onChange={(e) => setNewTagName(e.target.value)}
                onBlur={commitNewTag}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Enter") { e.preventDefault(); commitNewTag(); }
                  if (e.key === "Escape") { e.preventDefault(); setNewTagOpen(false); setNewTagName(""); }
                }}
                maxLength={40}
                placeholder="New tag name…"
                aria-label="New tag name"
                className="w-full rounded-md bg-[var(--noto-active)] px-2 py-1 text-[12.5px] text-[var(--noto-text)] outline-none ring-1 ring-[var(--noto-border-strong)] placeholder:text-[var(--noto-text-tertiary)]"
              />
            </div>
          )}
          {(p.tagDisplay ?? "avatars") === "avatars" ? (
            <div className="flex items-center gap-1.5 px-2.5 pb-1">
              <AvatarGroup
                stack="end"
                size={24}
                className="flex-wrap items-center gap-y-1 [--avatar-group-cutout-color:var(--noto-sidebar)] [--avatar-group-cutout-width:1.5px] [--avatar-group-spacing:-5px]"
              >
                {p.tags.map((t, idx) => {
                  const key = `tag:${t.id}`;
                  const active = section === key;
                  const assignedCount = p.notes.reduce((acc, n) => acc + ((n.tags ?? []).includes(t.id) ? 1 : 0), 0);
                  const shortcut = idx < 9 ? `${isMac ? "⌃" : "Alt+"}${idx + 1}` : undefined;
                  const label = assignedCount > 0 ? `${t.name} · ${assignedCount}` : t.name;
                  const TagGlyph = (props: { className?: string }) => (
                    <NoteIcon id={t.icon} className={cn("h-3.5 w-3.5", props.className)} />
                  );
                  return (
                    <Tooltip
                      key={t.id}
                      content={tip(label, shortcut)}
                      side="top"
                      compact
                    >
                      <span
                        className="inline-flex"
                        style={t.color ? ({ "--tag-color": t.color, "--tag-bg": active ? `color-mix(in srgb, ${t.color} 18%, var(--noto-sidebar))` : "var(--noto-sidebar)" } as React.CSSProperties) : undefined}
                        onContextMenu={(e) => {
                          if (!p.onSetTagColor) return;
                          e.preventDefault();
                          e.stopPropagation();
                          setAvatarColorMenu({ id: t.id, x: e.clientX, y: e.clientY });
                        }}
                      >
                        <Avatar
                          size={24}
                          color="secondary"
                          variant="soft"
                          Icon={TagGlyph}
                          onClick={() => setSection(active ? "all" : key)}
                          className={cn(
                            "cursor-pointer",
                            t.color
                              ? cn(
                                  "!text-[var(--tag-color)] !border-[var(--tag-color)] !bg-[var(--tag-bg)]",
                                  active ? "!border-[1.5px]" : "!border opacity-90 hover:opacity-100",
                                )
                              : cn(
                                  "!bg-[var(--noto-sidebar)] !border-current",
                                  active
                                    ? "!border-[1.5px] !text-[var(--noto-text)]"
                                    : "!border !text-[var(--noto-text)]/55 hover:!text-[var(--noto-text)]/85",
                                ),
                          )}
                        />
                      </span>
                    </Tooltip>
                  );
                })}
              </AvatarGroup>
              {avatarColorMenu && p.onSetTagColor && (() => {
                const target = p.tags.find((t) => t.id === avatarColorMenu.id);
                if (!target) return null;
                return (
                  <div
                    role="menu"
                    aria-label={`${target.name} color`}
                    onPointerDown={(e) => e.stopPropagation()}
                    style={{ left: avatarColorMenu.x, top: avatarColorMenu.y }}
                    className="fixed z-50 flex flex-col gap-1.5 rounded-xl border border-[var(--noto-border-strong)] bg-[var(--noto-elevated)] p-2 shadow-lg"
                  >
                    <span className="px-0.5 text-[11px] font-medium text-[var(--noto-text-secondary)] truncate max-w-[160px]">
                      {target.name} color
                    </span>
                    <div className="flex items-center gap-1.5">
                      {TAG_COLORS.map((c) => {
                        const isSelected = (target.color ?? "") === c.value;
                        return (
                          <button
                            key={c.label}
                            type="button"
                            title={c.label}
                            aria-label={`Tag color: ${c.label}`}
                            aria-pressed={isSelected}
                            onClick={() => {
                              p.onSetTagColor?.(target.id, c.value);
                              setAvatarColorMenu(null);
                            }}
                            className="flex h-5 w-5 cursor-pointer items-center justify-center rounded-full transition-transform hover:scale-110"
                            style={{ backgroundColor: c.value || "var(--noto-text)" }}
                          >
                            {isSelected && <Check className={cn("h-3 w-3", c.checkClass)} />}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}
              {section.startsWith("tag:") && (
                <Tooltip content={tip("Clear tag filter", isMac ? "⌃~" : "Alt+~")} side="top" compact>
                  <button
                    type="button"
                    onClick={() => setSection("all")}
                    aria-label="Clear tag filter"
                    className="flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-full text-[var(--noto-text-tertiary)] transition-colors hover:bg-[var(--noto-hover)] hover:text-[var(--noto-text)]"
                  >
                    <XCircleCrossedClose className="h-3.5 w-3.5" />
                  </button>
                </Tooltip>
              )}
            </div>
          ) : (
          <div className="space-y-0.5">
            {p.tags.map((t, idx) => {
              const key = `tag:${t.id}`;
              const active = section === key;
              const pickerOpen = openTagPickerId === t.id;
              const tagShortcut = idx < 9 ? `${isMac ? "⌃" : "Alt+"}${idx + 1}` : undefined;
              const assignedCount = p.notes.reduce((acc, n) => acc + ((n.tags ?? []).includes(t.id) ? 1 : 0), 0);
              const q = tagNoteQuery.trim().toLowerCase();
              const filteredNotes = pickerOpen
                ? [...p.notes]
                    .sort((a, b) => b.updatedAt - a.updatedAt)
                    .filter((n) => !q || (n.title.trim() || "Untitled").toLowerCase().includes(q))
                : [];
              const isEditingTag = editingTagId === t.id;
              const commitTagRename = () => {
                const nextName = editingTagName.trim();
                setEditingTagId(null);
                if (!nextName || nextName === t.name || !p.onRenameTag) return;
                p.onRenameTag(t.id, nextName);
              };
              return (
                <div
                  key={t.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => { if (!isEditingTag) setSection(active ? "all" : key); }}
                  onKeyDown={(e) => {
                    if (isEditingTag) return;
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setSection(active ? "all" : key);
                    }
                  }}
                  className={cn(navBtn(active), "group cursor-pointer pr-1.5")}
                >
                  <NoteIcon id={t.icon} className="h-3.5 w-3.5 shrink-0 text-[var(--noto-text-secondary)]" />
                  {isEditingTag ? (
                    <input
                      autoFocus
                      value={editingTagName}
                      onChange={(e) => setEditingTagName(e.target.value)}
                      onClick={(e) => e.stopPropagation()}
                      onBlur={commitTagRename}
                      onKeyDown={(e) => {
                        e.stopPropagation();
                        if (e.key === "Enter") { e.preventDefault(); commitTagRename(); }
                        if (e.key === "Escape") { e.preventDefault(); setEditingTagId(null); }
                      }}
                      aria-label="Rename tag"
                      className="min-w-0 flex-1 rounded bg-[var(--noto-active)] px-1.5 py-0.5 text-[13px] text-[var(--noto-text)] outline-none ring-1 ring-[var(--noto-border-strong)]"
                    />
                  ) : (
                    <span className="min-w-0 flex-1 truncate text-left">{t.name}</span>
                  )}
                  {!isEditingTag && ctrlHeld && tagShortcut ? (
                    <kbd className="rounded-full bg-[var(--noto-active)] px-1.5 py-px font-sans text-[10px] font-medium text-[var(--noto-text-secondary)]">
                      {tagShortcut}
                    </kbd>
                  ) : !isEditingTag && assignedCount > 0 && (
                    <span
                      className={cn(
                        "font-mono text-[10.5px] text-[var(--noto-text-tertiary)] group-hover:hidden",
                        pickerOpen && "hidden",
                      )}
                    >
                      {assignedCount}
                    </span>
                  )}
                  {!isEditingTag && (
                  <span
                    className={cn(
                      "ml-auto shrink-0 items-center",
                      pickerOpen ? "flex" : "hidden group-hover:flex",
                    )}
                    onClick={(e) => e.stopPropagation()}
                    onKeyDown={(e) => e.stopPropagation()}
                  >
                    <Menu
                      forceOpen={pickerOpen}
                      onOpen={() => {
                        setOpenTagPickerId(t.id);
                        setTagIconInput("");
                      }}
                      onClose={() => {
                        setOpenTagPickerId((cur) => (cur === t.id ? null : cur));
                        setTagNoteQuery("");
                        setTagIconInput("");
                      }}
                    >
                      <Menu.Trigger>
                        <button
                          type="button"
                          aria-label={`Manage tag ${t.name}`}
                          className="flex h-5 w-5 items-center justify-center text-[var(--noto-text-tertiary)] outline-none transition-colors hover:text-[var(--noto-text)]"
                        >
                          <DotsHorizontal className="h-3.5 w-3.5" />
                        </button>
                      </Menu.Trigger>
                      <Menu.Content side="right" align="start" sideOffset={8} minWidth={176}>
                        <Menu.Sub>
                          <Menu.SubTrigger>
                            <span className="flex w-full items-center gap-2 text-[11.5px]">
                              <Plus className="h-3 w-3 shrink-0 text-[var(--noto-text)]/80" />
                              <span className="flex-1">Add / edit notes</span>
                            </span>
                          </Menu.SubTrigger>
                          <Menu.SubContent minWidth={248}>
                            <div
                              className="flex w-[240px] flex-col gap-1.5 p-1"
                              onKeyDown={(e) => e.stopPropagation()}
                            >
                              <div className="flex h-7 items-center gap-1.5 rounded-lg bg-[var(--noto-hover)] px-2.5">
                                <Search className="h-3.5 w-3.5 shrink-0 text-[var(--noto-text-tertiary)]" />
                                <input
                                  autoFocus
                                  value={tagNoteQuery}
                                  onChange={(e) => setTagNoteQuery(e.target.value)}
                                  onKeyDown={(e) => e.stopPropagation()}
                                  onPointerDown={(e) => e.stopPropagation()}
                                  placeholder="Search"
                                  aria-label="Search notes"
                                  autoComplete="off"
                                  autoCorrect="off"
                                  autoCapitalize="off"
                                  spellCheck={false}
                                  className="min-w-0 flex-1 bg-transparent text-[12px] text-[var(--noto-text)] outline-none placeholder:text-[var(--noto-text-tertiary)]"
                                />
                                {tagNoteQuery && (
                                  <button
                                    type="button"
                                    aria-label="Clear search"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setTagNoteQuery("");
                                    }}
                                    className="flex shrink-0 cursor-pointer items-center justify-center text-[var(--noto-text-tertiary)] transition-colors hover:text-[var(--noto-text)]"
                                  >
                                    <XCircleCrossedClose className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </div>
                              <div className="flex items-center justify-between px-2 pt-0.5 text-[11px] font-medium text-[var(--noto-text-tertiary)]">
                                <span className="truncate">{t.name}</span>
                                <span className="shrink-0 font-mono text-[10.5px] tabular-nums">
                                  {assignedCount}
                                </span>
                              </div>
                              <div className="max-h-[260px] space-y-px overflow-y-auto">
                                {filteredNotes.length === 0 ? (
                                  <div className="px-2 py-4 text-center text-[12px] text-[var(--noto-text-tertiary)]">
                                    No matching notes
                                  </div>
                                ) : (
                                  filteredNotes.map((n) => {
                                    const has = (n.tags ?? []).includes(t.id);
                                    return (
                                      <button
                                        key={n.id}
                                        type="button"
                                        role="checkbox"
                                        aria-checked={has}
                                        onClick={() => p.onToggleNoteTag(n.id, t.id)}
                                        className={cn(
                                          "flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left text-[12.5px] transition-colors hover:bg-[var(--noto-hover)]",
                                          has
                                            ? "font-medium text-[var(--noto-text)]"
                                            : "font-normal text-[var(--noto-text)]/80 hover:text-[var(--noto-text)]",
                                        )}
                                      >
                                        <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center">
                                          {has && <Check className="h-3.5 w-3.5 text-[var(--noto-text)]" />}
                                        </span>
                                        <span className="min-w-0 flex-1 truncate">
                                          {n.title.trim() || "Untitled"}
                                        </span>
                                      </button>
                                    );
                                  })
                                )}
                              </div>
                            </div>
                          </Menu.SubContent>
                        </Menu.Sub>
                        {p.onRenameTag && (
                          <Menu.Item
                            onSelect={() => {
                              setOpenTagPickerId(null);
                              setEditingTagName(t.name);
                              setEditingTagId(t.id);
                            }}
                          >
                            <span className="flex w-full items-center gap-2 text-[11.5px]">
                              <Pencil className="h-3 w-3 shrink-0 text-[var(--noto-text)]/80" />
                              <span className="flex-1">Rename</span>
                            </span>
                          </Menu.Item>
                        )}
                        {p.onSetTagIcon && (
                          <Menu.Sub>
                            <Menu.SubTrigger>
                              <span className="flex w-full items-center gap-2 text-[11.5px]">
                                <NoteIcon id={t.icon} className="h-3 w-3 shrink-0 text-[var(--noto-text)]/80" />
                                <span className="flex-1">Icon</span>
                              </span>
                            </Menu.SubTrigger>
                            <Menu.SubContent minWidth={232}>
                              <div
                                className="flex w-[224px] flex-col gap-1.5 p-1.5"
                                onKeyDown={(e) => e.stopPropagation()}
                              >
                                <div className="grid grid-cols-5 gap-0.5">
                                  {NOTE_ICONS.map((opt) => {
                                    const selected = t.icon === opt.id;
                                    return (
                                      <button
                                        key={opt.id}
                                        type="button"
                                        title={opt.label}
                                        aria-label={opt.label}
                                        onClick={() => {
                                          p.onSetTagIcon?.(t.id, opt.id);
                                          setOpenTagPickerId(null);
                                          setTagIconInput("");
                                        }}
                                        className={cn(
                                          "flex h-6 w-6 cursor-pointer items-center justify-center rounded-full transition-colors",
                                          selected
                                            ? "bg-[var(--noto-active)] text-[var(--noto-text)] ring-1 ring-[var(--noto-border-strong)]"
                                            : "text-[var(--noto-text-secondary)] hover:bg-[var(--noto-hover)] hover:text-[var(--noto-text)]",
                                        )}
                                      >
                                        <NoteIcon id={opt.id} className="h-3.5 w-3.5" />
                                      </button>
                                    );
                                  })}
                                </div>
                                <div className="flex items-center gap-1.5">
                                  <input
                                    value={tagIconInput}
                                    onChange={(e) => setTagIconInput(e.target.value)}
                                    onPointerDown={(e) => e.stopPropagation()}
                                    onKeyDown={(e) => {
                                      e.stopPropagation();
                                      if (e.key === "Enter" && tagIconInput.trim()) {
                                        p.onSetTagIcon?.(t.id, normalizeCustomIcon(tagIconInput));
                                        setOpenTagPickerId(null);
                                        setTagIconInput("");
                                      }
                                    }}
                                    placeholder="Emoji, symbol, or URL…"
                                    aria-label="Custom tag icon"
                                    className="h-7 min-w-0 flex-1 rounded-md bg-[var(--noto-hover)] px-2 text-[11px] text-[var(--noto-text)] outline-none ring-1 ring-transparent transition-colors placeholder:text-[11px] placeholder:text-[var(--noto-text-tertiary)] focus:ring-[var(--noto-border-strong)]"
                                  />
                                  <Button
                                    color="secondary"
                                    variant="soft"
                                    size="xs"
                                    pill={false}
                                    disabled={!tagIconInput.trim()}
                                    onClick={() => {
                                      if (!tagIconInput.trim()) return;
                                      p.onSetTagIcon?.(t.id, normalizeCustomIcon(tagIconInput));
                                      setOpenTagPickerId(null);
                                      setTagIconInput("");
                                    }}
                                  >
                                    Apply
                                  </Button>
                                </div>
                                {p.onSetTagColor && (
                                  <div className="flex items-center gap-1.5 border-t border-[var(--noto-border)] pt-1.5">
                                    {TAG_COLORS.map((c) => {
                                      const active = (t.color ?? "") === c.value;
                                      return (
                                        <button
                                          key={c.label}
                                          type="button"
                                          title={c.label}
                                          aria-label={`Tag color: ${c.label}`}
                                          aria-pressed={active}
                                          onClick={() => p.onSetTagColor?.(t.id, c.value)}
                                          className="flex h-4.5 w-4.5 cursor-pointer items-center justify-center rounded-full transition-transform hover:scale-110"
                                          style={{ backgroundColor: c.value || "var(--noto-text)" }}
                                        >
                                          {active && <Check className={cn("h-2.5 w-2.5", c.checkClass)} />}
                                        </button>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                            </Menu.SubContent>
                          </Menu.Sub>
                        )}
                        {p.onDeleteTag && (
                          <>
                            <Menu.Separator />
                            <Menu.Item
                              className="text-[#ef6461]"
                              onSelect={() => {
                                setOpenTagPickerId(null);
                                if (section === key) setSection("all");
                                p.onDeleteTag?.(t.id);
                              }}
                            >
                              <span className="flex w-full items-center gap-2 text-[11.5px] text-[#ef6461]">
                                <Trash className="h-3 w-3 shrink-0" />
                                <span className="flex-1">Delete tag</span>
                                <kbd className="font-sans text-[10px] opacity-70">⌘⌫</kbd>
                              </span>
                            </Menu.Item>
                          </>
                        )}
                      </Menu.Content>
                    </Menu>
                  </span>
                  )}
                </div>
              );
            })}
          </div>
          )}
        </div>
      )}

      {/* Notes list — ChatGPT "Recents" style */}
      <div className="flex items-center justify-between px-5 pb-2.5 pt-3.5">
        <span className="text-[11.5px] font-medium text-[var(--noto-text-tertiary)]">
          {section === "trash"
            ? "Trash · 24h"
            : section === "favs"
              ? "Favorites"
              : section.startsWith("tag:")
                ? p.tags.find((t) => `tag:${t.id}` === section)?.name ?? "Tag"
                : "Recents"}
        </span>
        {section === "trash" ? (
          <div className="flex items-center gap-1">
            {p.trashedNotes.length > 0 && (
              <button
                type="button"
                onClick={() => { p.onEmptyTrash(); p.onPreviewTrashed?.(null); setSection("all"); }}
                className={cn(sidebarPillBtn, "text-red-400 hover:text-red-300")}
              >
                Empty
              </button>
            )}
            <button
              type="button"
              onClick={() => { p.onPreviewTrashed?.(null); setSection("all"); }}
              className={cn(sidebarPillBtn, "text-[var(--noto-text-secondary)] hover:text-[var(--noto-text)]")}
            >
              Done
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-1">
            <div className="flex items-center gap-0.5">
              <Menu>
                <Tooltip
                  content={`Filter: ${(section === "all" ? recentsFilter : tagFilter) === "top" ? "Top-level notes" : (section === "all" ? recentsFilter : tagFilter) === "child" ? "Child notes" : "All notes"}`}
                  side="top"
                  compact
                >
                  <Menu.Trigger>
                    <button
                      type="button"
                      aria-label={section === "all" ? "Filter Recents" : "Filter notes"}
                      className={cn(
                        sidebarIconBtn,
                        (section === "all" ? recentsFilter !== "top" : tagFilter !== "all") && "text-[var(--noto-text)]",
                      )}
                    >
                      <ListFilter className="h-3 w-3" />
                    </button>
                  </Menu.Trigger>
                </Tooltip>
                <Menu.Content align="end" minWidth={168}>
                  {(
                    [
                      { id: "top", label: "Top-level notes" },
                      { id: "child", label: "Child notes" },
                      { id: "all", label: "All notes" },
                    ] as const
                  ).map((opt) => {
                    const current = section === "all" ? recentsFilter : tagFilter;
                    return (
                      <Menu.Item
                        key={opt.id}
                        onSelect={() => (section === "all" ? setRecentsFilter(opt.id) : setTagFilter(opt.id))}
                      >
                        <span className="flex w-full items-center justify-between gap-2">
                          <span>{opt.label}</span>
                          {current === opt.id && <Check className="h-3.5 w-3.5 text-[var(--noto-text)]" />}
                        </span>
                      </Menu.Item>
                    );
                  })}
                </Menu.Content>
              </Menu>
              <Menu>
                <Tooltip content={section === "all" ? "Sort Recents" : "Sort notes"} side="top" compact>
                  <Menu.Trigger>
                    <button
                      type="button"
                      aria-label={section === "all" ? "Sort Recents" : "Sort notes"}
                      className={sidebarIconBtn}
                    >
                      <ArrowDownAZ className="h-3 w-3" />
                    </button>
                  </Menu.Trigger>
                </Tooltip>
                <Menu.Content align="end" minWidth={184}>
                  {(
                    [
                      { id: "created-desc", label: "Date added (newest)" },
                      { id: "created-asc", label: "Date added (oldest)" },
                      { id: "updated-desc", label: "Date modified" },
                      { id: "title-asc", label: "Name (A–Z)" },
                    ] as const
                  ).map((opt) => (
                    <Menu.Item key={opt.id} onSelect={() => p.onNoteSort(opt.id)}>
                      <span className="flex w-full items-center justify-between gap-2">
                        <span>{opt.label}</span>
                        {(p.noteSort ?? "created-desc") === opt.id && <Check className="h-3.5 w-3.5 text-[var(--noto-text)]" />}
                      </span>
                    </Menu.Item>
                  ))}
                </Menu.Content>
              </Menu>
            </div>
            {section !== "all" && (
              <Tooltip content="Show all notes" side="top" compact>
                <button
                  type="button"
                  onClick={() => setSection("all")}
                  className={cn(sidebarPillBtn, "text-[var(--noto-text-secondary)] hover:text-[var(--noto-text)]")}
                >
                  All
                </button>
              </Tooltip>
            )}
          </div>
        )}
      </div>

      <div ref={listScrollRef} className="min-h-0 flex-1 overflow-y-auto px-2.5 pb-2">
        {section === "trash" ? (
          p.trashedNotes.length === 0 ? (
            <div className="px-3 py-8 text-center text-xs text-[var(--noto-text-tertiary)]">
              Trash is empty
            </div>
          ) : (
            <div className="space-y-0.5">
              {p.trashedNotes.map((t) => {
                const hrs = Math.max(1, Math.ceil((t.deletedAt + TRASH_TTL_MS - Date.now()) / 3_600_000));
                const selected = p.previewTrashedId === t.id;
                return (
                  <div
                    key={t.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => p.onPreviewTrashed?.(t.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        p.onPreviewTrashed?.(t.id);
                      }
                    }}
                    className={cn(
                      "group flex w-full cursor-pointer items-center gap-1.5 rounded-lg text-left transition-colors",
                      selected
                        ? "bg-[var(--noto-active)] text-[var(--noto-text)]"
                        : "text-[var(--noto-text)]/80 hover:bg-[var(--noto-hover)]",
                      DENSITY_ROW[p.density],
                    )}
                  >
                    <span className="min-w-0 flex-1 truncate">{t.title.trim() || "Untitled"}</span>
                    <span className="shrink-0 font-mono text-[10px] text-[var(--noto-text-tertiary)] group-hover:hidden">{hrs}h</span>
                    <span className="hidden shrink-0 items-center gap-0.5 group-hover:flex">
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); p.onRestore(t.id); }}
                        title="Restore"
                        aria-label="Restore"
                        className="flex h-5 w-5 cursor-pointer items-center justify-center rounded-full text-[var(--noto-text-secondary)] hover:bg-[var(--noto-active)] hover:text-[var(--noto-text)]"
                      >
                        <RotateCcw className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); p.onPurge(t.id); }}
                        title="Delete forever"
                        aria-label="Delete forever"
                        className="flex h-5 w-5 cursor-pointer items-center justify-center rounded-full text-[var(--noto-text-secondary)] hover:bg-[var(--noto-active)] hover:text-red-400"
                      >
                        <Trash className="h-3 w-3" />
                      </button>
                    </span>
                  </div>
                );
              })}
            </div>
          )
        ) : list.length === 0 ? (
          p.loadingDrive ? (
            <div className="flex flex-col items-center gap-2 px-3 py-10 text-center">
              <Loader className="h-4 w-4 animate-spin text-[var(--noto-text-tertiary)]" />
              <p className="text-xs text-[var(--noto-text-tertiary)]">Loading notes…</p>
            </div>
          ) : (
            <div className="flex flex-col items-center px-3 py-10 text-center">
              <p className="mb-3 text-xs text-[var(--noto-text-tertiary)]">No notes yet</p>
              <Button color="secondary" variant="soft" size="sm" onClick={p.onNew}>
                <Plus className="h-3.5 w-3.5" /> New note
              </Button>
            </div>
          )
        ) : (
          <div className="space-y-0.5">
            {list.map((n, i) => {
              const active = p.activeId === n.id;
              const menuOpen = openMenuId === n.id;
              const iconId = n.icon
                ? resolveNoteIcon(n.icon, p.noteIconDefault)
                : sidebarIconId(n.icon, p.noteIconDefault, p.iconPlacement);
              const saving = p.syncStatus === "syncing" && !!p.updatingNoteIds?.has(n.id);
              const selStyle = p.selectionStyle ?? "squiggle";
              const rawSelColor = p.selectionColor ?? "#ffe32e";
              const useCustomColor = rawSelColor !== "default" && /^#[0-9a-f]{6}$/i.test(rawSelColor);
              const squiggleStroke = useCustomColor ? rawSelColor : "#ffe32e";
              const squiggleBg = `url("data:image/svg+xml,${encodeURIComponent(
                `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 20 6'><path d='M0 3 Q 5 0, 10 3 T 20 3' fill='none' stroke='${squiggleStroke}' stroke-width='2.2' stroke-linecap='round'/></svg>`,
              )}")`;
              const rowHighlightStyle =
                selStyle === "highlight" && active && useCustomColor
                  ? { backgroundColor: `color-mix(in srgb, ${rawSelColor} 20%, transparent)` }
                  : undefined;
              return (
                <div
                  key={n.id}
                  data-sidebar-note={n.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => p.onOpen(n.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") { p.onOpen(n.id); return; }
                    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                      e.preventDefault();
                      const nextIdx = Math.max(0, Math.min(list.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)));
                      const next = list[nextIdx];
                      if (!next) return;
                      p.onOpen(next.id);
                      requestAnimationFrame(() => {
                        (document.querySelector(`[data-sidebar-note="${CSS.escape(next.id)}"]`) as HTMLElement | null)?.focus();
                      });
                    }
                  }}
                  style={rowHighlightStyle}
                  className={cn(
                    "group flex w-full cursor-pointer items-center gap-2 rounded-lg text-left outline-none transition-colors",
                    selStyle !== "squiggle" && "focus-visible:shadow-[inset_0_0_0_1.5px_rgba(255,255,255,0.88)]",
                    DENSITY_ROW[p.density],
                    active
                      ? selStyle === "highlight"
                        ? cn("font-medium text-[var(--noto-text)]", !useCustomColor && "bg-[var(--noto-active)]")
                        : "font-medium text-[var(--noto-text)]"
                      : menuOpen
                        ? "bg-[var(--noto-hover)] text-[var(--noto-text)]"
                        : "text-[var(--noto-text)]/85 hover:bg-[var(--noto-hover)] hover:text-[var(--noto-text)]",
                  )}
                >
                  {iconId ? (
                    <NoteIcon id={iconId} className="h-3.5 w-3.5 shrink-0 text-[var(--noto-text-secondary)]" />
                  ) : null}

                  <span className="min-w-0 flex-1 truncate">
                    <span
                      className={cn(selStyle === "squiggle" && active && "relative inline-block pb-[4px]")}
                    >
                      {n.title.trim() || "Untitled"}
                      {selStyle === "squiggle" && active && (
                        <span
                          aria-hidden="true"
                          className="noto-squiggle-draw pointer-events-none absolute right-0 bottom-0 left-0 h-[5px]"
                          style={{
                            backgroundImage: squiggleBg,
                            backgroundRepeat: "repeat-x",
                            backgroundPosition: "left bottom",
                            backgroundSize: "16px 5px",
                          }}
                        />
                      )}
                    </span>
                  </span>

                  {modHeld && i < 9 ? (
                    <span className="ml-auto flex h-4 min-w-4 shrink-0 items-center justify-center rounded bg-[var(--noto-hover)] px-1 font-mono text-[10.5px] font-medium text-[var(--noto-text-secondary)] tabular-nums">
                      {i + 1}
                    </span>
                  ) : (
                    <>
                      {p.updatingNoteIds?.has(n.id) && (!(p.autoSave ?? true) || saving || p.syncStatus === "error") && (
                        <span
                          title={saving ? "Saving to Drive…" : p.syncStatus === "error" ? "Save failed" : "Unsaved"}
                          aria-label={saving ? "Saving to Drive…" : p.syncStatus === "error" ? "Save failed" : "Unsaved"}
                          className={cn("inline-flex shrink-0 items-center group-hover:hidden", menuOpen && "hidden")}
                        >
                          {saving ? (
                            <Loader className="h-3 w-3 animate-spin text-[var(--noto-text-secondary)]" />
                          ) : (
                            <svg viewBox="0 0 16 16" style={{ width: 12, height: 12 }} aria-hidden="true">
                              <circle cx="8" cy="8" r="4.5" fill={p.syncStatus === "error" ? "#ef6461" : "#facc15"} />
                            </svg>
                          )}
                        </span>
                      )}
                      {n.favorite && (
                        <HeartFilled className={cn("h-3 w-3 shrink-0 text-amber-400/80 group-hover:hidden", menuOpen && "hidden")} />
                      )}
                      {n.pinned && (
                        <PinFilled className={cn("h-3 w-3 shrink-0 text-[var(--noto-text-tertiary)] group-hover:hidden", menuOpen && "hidden")} />
                      )}
                    </>
                  )}

                  <span
                    className={cn(
                      "ml-auto shrink-0 items-center",
                      menuOpen ? "flex" : "hidden group-hover:flex",
                    )}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <Menu
                      forceOpen={openMenuId === n.id}
                      onOpen={() => {
                        setOpenMenuId(n.id);
                        setNoteIconInput("");
                      }}
                      onClose={() => {
                        setOpenMenuId((cur) => (cur === n.id ? null : cur));
                        setNoteIconInput("");
                      }}
                    >
                      <Menu.Trigger>
                        <button
                          type="button"
                          aria-label="Note options"
                          className="flex h-5 w-5 items-center justify-center text-[var(--noto-text-tertiary)] outline-none transition-colors hover:text-[var(--noto-text)]"
                        >
                          <DotsHorizontal className="h-3.5 w-3.5" />
                        </button>
                      </Menu.Trigger>
                      <Menu.Content side="bottom" align="start" sideOffset={4} minWidth={162}>
                        <Menu.Item onSelect={() => p.onFavorite(n.id)}>
                          <span className="flex w-full items-center gap-2 text-[11.5px]">
                            {n.favorite ? <HeartFilled className="h-3 w-3 shrink-0 text-amber-400" /> : <Heart className="h-3 w-3 shrink-0 text-[var(--noto-text)]/80" />}
                            <span className="flex-1">{n.favorite ? "Unfavorite" : "Favorite"}</span>
                            <span className="text-[10px] text-[var(--noto-text-tertiary)]">F</span>
                          </span>
                        </Menu.Item>
                        <Menu.Item onSelect={() => p.onTogglePin(n.id)}>
                          <span className="flex w-full items-center gap-2 text-[11.5px]">
                            {n.pinned ? <PinFilled className="h-3 w-3 shrink-0 text-[var(--noto-text)]/85" /> : <Pin className="h-3 w-3 shrink-0 text-[var(--noto-text)]/80" />}
                            <span className="flex-1">{n.pinned ? "Unpin" : "Pin"}</span>
                            <span className="text-[10px] text-[var(--noto-text-tertiary)]">P</span>
                          </span>
                        </Menu.Item>
                        <Menu.Item onSelect={() => {
                          const curWide = n.fullWidth !== undefined ? n.fullWidth : p.editorWidth === "wide";
                          p.onToggleWide(n.id, !curWide);
                        }}>
                          <span className="flex w-full items-center gap-2 text-[11.5px]">
                            <ExpandLg className="h-3 w-3 shrink-0 text-[var(--noto-text)]/80" />
                            <span className="flex-1">Wide page</span>
                            {(n.fullWidth !== undefined ? n.fullWidth : p.editorWidth === "wide")
                              ? <Check className="h-3 w-3 text-[var(--noto-text-secondary)]" />
                              : <span className="text-[10px] text-[var(--noto-text-tertiary)]">W</span>}
                          </span>
                        </Menu.Item>
                        <Menu.Item onSelect={() => p.onToggleLock(n.id)}>
                          <span className="flex w-full items-center gap-2 text-[11.5px]">
                            {n.locked ? <Lock className="h-3 w-3 shrink-0 text-[var(--noto-text)]/85" /> : <Unlock className="h-3 w-3 shrink-0 text-[var(--noto-text)]/80" />}
                            <span className="flex-1">{n.locked ? "Unlock" : "Lock"}</span>
                            <span className="text-[10px] text-[var(--noto-text-tertiary)]">⌘L</span>
                          </span>
                        </Menu.Item>
                        <Menu.Item onSelect={() => p.onDuplicate(n.id)}>
                          <span className="flex w-full items-center gap-2 text-[11.5px]">
                            <ComposeEditSquare className="h-3 w-3 shrink-0 text-[var(--noto-text)]/80" />
                            <span className="flex-1">Duplicate</span>
                            <span className="text-[10px] text-[var(--noto-text-tertiary)]">D</span>
                          </span>
                        </Menu.Item>
                        <Menu.Item onSelect={() => p.onCopyMarkdown(n)}>
                          <span className="flex w-full items-center gap-2 text-[11.5px]">
                            <Copy className="h-3 w-3 shrink-0 text-[var(--noto-text)]/80" />
                            <span className="flex-1">Copy Markdown</span>
                            <span className="text-[10px] text-[var(--noto-text-tertiary)]">C</span>
                          </span>
                        </Menu.Item>
                        <Menu.Sub>
                          <Menu.SubTrigger>
                            <span className="flex items-center gap-2 text-[11.5px]">
                              <NoteIcon id={n.icon ?? p.noteIconDefault} className="h-3 w-3 shrink-0 text-[var(--noto-text)]/80" />
                              <span>Icon</span>
                            </span>
                          </Menu.SubTrigger>
                          <Menu.SubContent minWidth={232}>
                            <div
                              className="flex w-[224px] flex-col gap-1.5 p-1.5"
                              onKeyDown={(e) => e.stopPropagation()}
                            >
                              <div className="grid grid-cols-5 gap-0.5">
                                {NOTE_ICONS.map((opt) => {
                                  const selected = (n.icon ?? p.noteIconDefault) === opt.id;
                                  return (
                                    <button
                                      key={opt.id}
                                      type="button"
                                      title={opt.label}
                                      aria-label={opt.label}
                                      onClick={() => {
                                        p.onSetIcon(n.id, opt.id);
                                        setOpenMenuId(null);
                                        setNoteIconInput("");
                                      }}
                                      className={cn(
                                        "flex h-6 w-6 cursor-pointer items-center justify-center rounded-full transition-colors",
                                        selected
                                          ? "bg-[var(--noto-active)] text-[var(--noto-text)] ring-1 ring-[var(--noto-border-strong)]"
                                          : "text-[var(--noto-text-secondary)] hover:bg-[var(--noto-hover)] hover:text-[var(--noto-text)]",
                                      )}
                                    >
                                      <NoteIcon id={opt.id} className="h-3.5 w-3.5" />
                                    </button>
                                  );
                                })}
                              </div>
                              <div className="flex items-center gap-1.5">
                                <input
                                  value={noteIconInput}
                                  onChange={(e) => setNoteIconInput(e.target.value)}
                                  onPointerDown={(e) => e.stopPropagation()}
                                  onKeyDown={(e) => {
                                    e.stopPropagation();
                                    if (e.key === "Enter" && noteIconInput.trim()) {
                                      p.onSetIcon(n.id, normalizeCustomIcon(noteIconInput));
                                      setOpenMenuId(null);
                                      setNoteIconInput("");
                                    }
                                  }}
                                  placeholder="Emoji, symbol, or URL…"
                                  aria-label="Custom note icon"
                                  className="h-7 min-w-0 flex-1 rounded-md bg-[var(--noto-hover)] px-2 text-[11px] text-[var(--noto-text)] outline-none ring-1 ring-transparent transition-colors placeholder:text-[11px] placeholder:text-[var(--noto-text-tertiary)] focus:ring-[var(--noto-border-strong)]"
                                />
                                <Button
                                  color="secondary"
                                  variant="soft"
                                  size="xs"
                                  pill={false}
                                  disabled={!noteIconInput.trim()}
                                  onClick={() => {
                                    if (!noteIconInput.trim()) return;
                                    p.onSetIcon(n.id, normalizeCustomIcon(noteIconInput));
                                    setOpenMenuId(null);
                                    setNoteIconInput("");
                                  }}
                                >
                                  Apply
                                </Button>
                              </div>
                              {n.icon && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    p.onSetIcon(n.id, null);
                                    setOpenMenuId(null);
                                    setNoteIconInput("");
                                  }}
                                  className="flex w-full cursor-pointer items-center justify-center rounded border border-[var(--noto-border)] py-0.5 text-[10.5px] text-[var(--noto-text-secondary)] transition-colors hover:bg-[var(--noto-hover)] hover:text-[var(--noto-text)]"
                                >
                                  Reset to default
                                </button>
                              )}
                            </div>
                          </Menu.SubContent>
                        </Menu.Sub>
                        {p.tags.length > 0 && (
                          <Menu.Sub>
                            <Menu.SubTrigger>
                              <span className="flex items-center gap-2 text-[11.5px]">
                                <TagIcon className="h-3 w-3 shrink-0 text-[var(--noto-text)]/80" />
                                <span>Tags</span>
                              </span>
                            </Menu.SubTrigger>
                            <Menu.SubContent minWidth={128}>
                              {p.tags.map((t) => {
                                const has = (n.tags ?? []).includes(t.id);
                                return (
                                  <Menu.Item key={t.id} onSelect={() => p.onToggleNoteTag(n.id, t.id)}>
                                    <span className="flex w-full items-center gap-2 text-[11.5px]">
                                      <span className="flex-1 truncate">{t.name}</span>
                                      {has && <Check className="h-3 w-3" />}
                                    </span>
                                  </Menu.Item>
                                );
                              })}
                            </Menu.SubContent>
                          </Menu.Sub>
                        )}
                        <Menu.Separator />
                        <Menu.Item onSelect={p.onRefresh}>
                          <span className="flex w-full items-center gap-2 text-[11.5px]">
                            <RotateCcw className="h-3 w-3 shrink-0 text-[var(--noto-text)]/80" />
                            <span className="flex-1">Refresh</span>
                            <span className="text-[10px] text-[var(--noto-text-tertiary)]">R</span>
                          </span>
                        </Menu.Item>
                        <Menu.Separator />
                        <Menu.Item
                          onSelect={() => p.onDelete(n.id)}
                          className="text-[#ef6461]"
                        >
                          <span className="flex w-full items-center gap-2 text-[11.5px] text-[#ef6461]">
                            <Trash className="h-3 w-3 shrink-0" />
                            <span className="flex-1">Delete</span>
                            <span className="text-[10px] opacity-70">⌘⌫</span>
                          </span>
                        </Menu.Item>
                      </Menu.Content>
                    </Menu>
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Quiet ChatGPT-style footer */}
      <div className="flex items-center justify-between border-t noto-border px-2.5 py-2">
        <div className="flex items-center gap-0.5">
          <Tooltip content={tip("Settings", "⌘,")} side="top" compact>
            <Button color="secondary" variant="ghost" size="sm" uniform onClick={p.onSettings} aria-label="Settings">
              <SettingsCog className="h-4 w-4" />
            </Button>
          </Tooltip>
          {p.onCheckUpdates && p.updateAvailable && (
            <Tooltip content="Update available" side="top" compact>
              <Button color="secondary" variant="ghost" size="sm" uniform onClick={p.onCheckUpdates} aria-label="Update available" className="relative">
                <ConnectApps className="h-4 w-4" />
                <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-emerald-400" />
              </Button>
            </Tooltip>
          )}
        </div>
        <span className="pr-1.5 text-[11px] text-[var(--noto-text-tertiary)]">
          {p.notes.length} {p.notes.length === 1 ? "note" : "notes"}
        </span>
      </div>

      {/* Right-edge resize handle */}
      <div
        role="separator"
        aria-orientation="vertical"
        onMouseDown={(e) => {
          e.preventDefault();
          const startX = e.clientX;
          const startW = p.width;
          const onMove = (ev: MouseEvent) => {
            p.onWidth(Math.min(360, Math.max(200, startW + (ev.clientX - startX))));
          };
          const onUp = () => {
            window.removeEventListener("mousemove", onMove);
            window.removeEventListener("mouseup", onUp);
          };
          window.addEventListener("mousemove", onMove);
          window.addEventListener("mouseup", onUp);
        }}
        className="absolute right-0 top-0 h-full w-1 cursor-col-resize hover:bg-[var(--noto-border-strong)]"
      />
    </div>
  );
}
