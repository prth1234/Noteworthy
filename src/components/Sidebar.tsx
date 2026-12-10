import { useEffect, useMemo, useState } from "react";
import {
  ChevronsLeft, Heart, Plus, Search, Settings as SettingsIcon,
  Trash2, MoreHorizontal, RotateCcw, Check, Pin, PinOff, Tag as TagIcon,
} from "lucide-react";
import { toast } from "sonner";
import { NOTE_ICONS, NoteIcon, FavIcon, sidebarIconId } from "@/lib/noteIcons";
import { applyClusters } from "@/lib/tags";
import { RiAppsLine } from "react-icons/ri";
import { GoDot } from "react-icons/go";
import type { Note, Settings, Tag, FavPosition } from "@/lib/types";
import { cn } from "@/lib/utils";
import { Button } from "./ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuShortcut,
  DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
  DropdownMenuSub, DropdownMenuSubTrigger, DropdownMenuSubContent,
} from "./ui/dropdown-menu";
import { Separator } from "./ui/separator";
import { Tabs, TabsList, TabsTrigger } from "./ui/tabs";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "./ui/tooltip";
import {
  ContextMenu, ContextMenuContent, ContextMenuItem,
  ContextMenuSeparator, ContextMenuTrigger,
} from "./ui/context-menu";

interface Props {
  notes: Note[];
  activeId: string | null;
  collapsed: boolean;
  onToggle: () => void;
  onOpen: (id: string) => void;
  onNew: () => void;
  onDelete: (id: string) => void;
  onFavorite: (id: string) => void;
  onSearch: () => void;
  onSettings: () => void;
  width: number;
  onWidth: (w: number) => void;
  density: Settings["sidebarDensity"];
  noteIconDefault: string;
  iconPlacement: Settings["iconPlacement"];
  favIconId: string;
  onSetIcon: (id: string, icon: string | null) => void;
  onSetDefaultIcon: (icon: string) => void;
  tags: Tag[];
  pinPosition: "top" | "bottom";
  favPosition: FavPosition;
  onTogglePin: (id: string) => void;
  onAddTag: (name: string) => string | null;
  onToggleNoteTag: (noteId: string, tagId: string) => void;
}

const DENSITY_ROW: Record<Settings["sidebarDensity"], string> = {
  ultra: "px-2 py-0.5 text-xs",
  compact: "px-2 py-1 text-[12.5px]",
  comfortable: "px-2 py-[7px] text-[13px]",
  spacious: "px-2 py-2.5 text-sm",
};

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);

export function Sidebar(p: Props) {
  const [section, setSection] = useState<string>("all");
  const [modHeld, setModHeld] = useState(false);
  const [customFor, setCustomFor] = useState<string | null>(null);
  const [customText, setCustomText] = useState("");
  const [newTagFor, setNewTagFor] = useState<string | null>(null);
  const [newTagName, setNewTagName] = useState("");
  const [quickTagName, setQuickTagName] = useState("");
  // Which row's ··· menu is open — its trigger stays visible while open.
  const [menuFor, setMenuFor] = useState<string | null>(null);

  const list = useMemo(() => {
    // Chronological: oldest first — brand-new notes land at the bottom.
    let ns = [...p.notes].sort((a, b) => a.updatedAt - b.updatedAt);
    if (section === "favs") ns = ns.filter((n) => n.favorite);
    else if (section === "recent") ns = [...ns].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 12);
    else if (section.startsWith("tag:")) {
      const id = section.slice(4);
      ns = ns.filter((n) => (n.tags ?? []).includes(id));
    } else {
      // Main + tag views: pinned cluster outside, fav clustering inside.
      ns = applyClusters(ns, p.pinPosition, p.favPosition);
    }
    return ns;
  }, [p.notes, section, p.pinPosition, p.favPosition]);

  // Hold Cmd (macOS) / Ctrl (Windows/Linux) to show 1–9 indices on the first
  // 9 visible notes and jump directly with Cmd/Ctrl+1..9.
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
    };
    const onKeyUp = (e: KeyboardEvent) => {
      const primaryHeld = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
      if (!primaryHeld || e.altKey || e.shiftKey) setModHeld(false);
    };
    const clear = () => setModHeld(false);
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
  }, [list, p.onOpen]);

  const createAndAssignTag = (noteId: string) => {
    const name = newTagName.trim();
    if (!name) return;
    const id = p.onAddTag(name);
    if (id) p.onToggleNoteTag(noteId, id);
    setNewTagName("");
  };

  if (p.collapsed) {
    return (
      <div className="app-sidebar flex h-full w-full flex-col items-center gap-1 overflow-hidden border-r border-border py-2 pop-fade">
        <TooltipProvider>
          <Tooltip><TooltipTrigger asChild>
            <Button variant="ghost" size="icon" className="h-8 w-8" onClick={p.onToggle}><RiAppsLine className="h-4 w-4" /></Button>
          </TooltipTrigger><TooltipContent side="right">Show sidebar (⌘ \)</TooltipContent></Tooltip>
          <Tooltip><TooltipTrigger asChild>
            <Button variant="ghost" size="icon" className="h-8 w-8" onClick={p.onNew}><Plus className="h-4 w-4" /></Button>
          </TooltipTrigger><TooltipContent side="right">New note (⌘ N)</TooltipContent></Tooltip>
          <Tooltip><TooltipTrigger asChild>
            <Button variant="ghost" size="icon" className="h-8 w-8" onClick={p.onSearch}><Search className="h-4 w-4" /></Button>
          </TooltipTrigger><TooltipContent side="right">Search (⌘ K)</TooltipContent></Tooltip>
          <Tooltip><TooltipTrigger asChild>
            <Button variant="ghost" size="icon" className="h-8 w-8 mt-auto" onClick={p.onSettings}><SettingsIcon className="h-4 w-4" /></Button>
          </TooltipTrigger><TooltipContent side="right">Settings</TooltipContent></Tooltip>
        </TooltipProvider>
      </div>
    );
  }

  return (
    <div className="app-sidebar relative flex h-full w-full shrink-0 flex-col overflow-hidden border-r border-border pop-fade">
      <div className="p-2 pb-1.5">
        <Button variant="outline" size="sm" className="h-7 w-full justify-start bg-transparent text-xs font-normal text-muted-foreground shadow-none" onClick={p.onSearch}>
          Search or ask… <kbd className="ml-auto rounded bg-muted px-1 font-mono text-[10px]">⌘K</kbd>
        </Button>
      </div>
      {/* Filter tabs (shadcn): All · Favorites · custom tags — tags filter like Fav */}
      <div className="flex items-center gap-1 px-2 pb-1.5">
        <Tabs value={section} className="min-w-0 flex-1">
          <TabsList className="no-scrollbar flex h-8 w-full items-center justify-start gap-1 overflow-x-auto bg-transparent p-0">
            {(() => {
              const tabCls = (active: boolean) => cn(
                "relative h-7 w-7 shrink-0 rounded-md p-0 text-muted-foreground transition-colors hover:text-foreground data-[state=active]:bg-transparent data-[state=active]:shadow-none",
                active && "text-foreground after:absolute after:bottom-0 after:left-1/2 after:h-[1px] after:w-4 after:-translate-x-1/2 after:rounded-full after:bg-foreground",
              );
              return (
                <>
                  <Tooltip><TooltipTrigger asChild>
                    <TabsTrigger value="all" onClick={() => setSection("all")} className={tabCls(section === "all")} aria-label="All notes">
                      <RiAppsLine className="h-4 w-4" />
                    </TabsTrigger>
                  </TooltipTrigger><TooltipContent side="bottom">All notes</TooltipContent></Tooltip>
                  <Tooltip><TooltipTrigger asChild>
                    <TabsTrigger value="favs" onClick={() => setSection(section === "favs" ? "all" : "favs")} className={tabCls(section === "favs")} aria-label="Favorites">
                      <FavIcon id={p.favIconId} className="h-4 w-4" />
                    </TabsTrigger>
                  </TooltipTrigger><TooltipContent side="bottom">Favorites</TooltipContent></Tooltip>
                  {(p.tags ?? []).map((t) => {
                    const key = `tag:${t.id}`;
                    const active = section === key;
                    return (
                      <Tooltip key={t.id}><TooltipTrigger asChild>
                        <TabsTrigger
                          value={key}
                          onClick={() => setSection(active ? "all" : key)}
                          className={tabCls(active)}
                          aria-label={t.name}
                        >
                          <NoteIcon id={t.icon} className="h-4 w-4" />
                        </TabsTrigger>
                      </TooltipTrigger><TooltipContent side="bottom">{t.name}</TooltipContent></Tooltip>
                    );
                  })}
                </>
              );
            })()}
          </TabsList>
        </Tabs>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="h-7 w-7 shrink-0" aria-label="Add">
              <Plus className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="right" align="start" collisionPadding={8} sideOffset={6} className="w-56 p-1">
            <DropdownMenuItem onSelect={() => p.onSearch()}>
              <Search className="h-4 w-4" /> New / open note <DropdownMenuShortcut>⌘K</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <TagIcon className="h-4 w-4" /> New tag
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="p-2" sideOffset={8}>
                <div className="flex items-center gap-1.5">
                  <input
                    value={quickTagName}
                    onChange={(e) => setQuickTagName(e.target.value)}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === "Enter" && quickTagName.trim()) {
                        const id = p.onAddTag(quickTagName.trim());
                        if (id) {
                          setQuickTagName("");
                          setSection(`tag:${id}`);
                        } else {
                          toast.error("A tag with that name already exists");
                        }
                      }
                    }}
                    placeholder="Tag name…"
                    maxLength={40}
                    aria-label="New tag name"
                    className="h-7 min-w-0 flex-1 rounded-md border border-input bg-transparent px-2 text-[13px] outline-none placeholder:text-muted-foreground/60"
                  />
                  <Button
                    size="sm"
                    className="h-7 shrink-0"
                    disabled={!quickTagName.trim()}
                    onClick={() => {
                      const id = p.onAddTag(quickTagName.trim());
                      if (id) {
                        setQuickTagName("");
                        setSection(`tag:${id}`);
                      } else {
                        toast.error("A tag with that name already exists");
                      }
                    }}
                  >
                    Add
                  </Button>
                </div>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          </DropdownMenuContent>
        </DropdownMenu>
        <Tooltip><TooltipTrigger asChild>
          <Button variant="ghost" size="icon" className="h-7 w-7 shrink-0" onClick={p.onToggle} aria-label="Hide sidebar">
            <ChevronsLeft className="h-4 w-4" />
          </Button>
        </TooltipTrigger><TooltipContent side="bottom">Hide sidebar (⌘ \)</TooltipContent></Tooltip>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
        {list.length === 0 ? (
          <div className="flex flex-col items-center px-3 py-10 text-center">
            <NoteIcon id={p.noteIconDefault} className="mb-3 h-7 w-7 text-muted-foreground/50" />
            <Button size="sm" onClick={p.onNew}><Plus className="h-3.5 w-3.5" /> New note</Button>
          </div>
        ) : (
          list.map((n, i) => (
            <ContextMenu key={n.id}>
              <ContextMenuTrigger asChild>
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => p.onOpen(n.id)}
                  onKeyDown={(e) => { if (e.key === "Enter") p.onOpen(n.id); }}
                  className={cn(
                    "group flex w-full cursor-pointer items-center gap-2 rounded-md text-left transition-colors",
                    DENSITY_ROW[p.density],
                    p.activeId === n.id ? "bg-accent font-medium text-accent-foreground" : "text-foreground/85 hover:bg-accent/50",
                  )}
                >
                  {modHeld && i < 9 ? (
                    <span className={cn(
                      "flex h-3.5 w-3.5 shrink-0 items-center justify-center font-mono text-[11px] font-medium leading-none tabular-nums",
                      p.activeId === n.id ? "text-foreground" : "text-muted-foreground",
                    )}>
                      {i + 1}
                    </span>
                  ) : (() => {
                    const iconId = sidebarIconId(n.icon, p.noteIconDefault, p.iconPlacement);
                    return iconId ? (
                      <NoteIcon id={iconId} className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    ) : (
                      <GoDot className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    );
                  })()}
                  <span className="min-w-0 flex-1 truncate">{n.title || "Untitled"}</span>
                  {/*
                   * Per-button visibility, shared reserved space (no height shift):
                   * fav star is always on for favorites; ··· is hover-only
                   * (or while its menu is open). Non-favs reveal both on hover.
                   */}
                  <span
                    className="ml-auto flex shrink-0 items-center gap-0.5"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      onClick={() => p.onFavorite(n.id)}
                      title={n.favorite ? "Remove from favorites" : "Add to favorites"}
                      className={cn(
                        "flex h-[22px] w-[22px] items-center justify-center rounded transition-colors hover:bg-accent",
                        !n.favorite && "invisible group-hover:visible",
                      )}
                    >
                      <FavIcon
                        id={p.favIconId}
                        className={cn("h-3.5 w-3.5", n.favorite ? "fill-amber-400 text-amber-400" : "text-muted-foreground")}
                      />
                    </button>
                    <button
                      onClick={() => p.onTogglePin(n.id)}
                      title={n.pinned ? "Unpin" : "Pin to top"}
                      className={cn(
                        "flex h-[22px] w-[22px] items-center justify-center rounded transition-colors hover:bg-accent",
                        !n.pinned && "invisible group-hover:visible",
                      )}
                    >
                      {n.pinned ? (
                        <PinOff className="h-3.5 w-3.5 fill-sky-400 text-sky-400" />
                      ) : (
                        <Pin className="h-3.5 w-3.5 text-muted-foreground" />
                      )}
                    </button>
                    <DropdownMenu open={menuFor === n.id} onOpenChange={(v) => setMenuFor(v ? n.id : null)}>
                      <DropdownMenuTrigger asChild>
                        <button
                          title="Note options"
                          className={cn(
                            "flex h-[22px] w-[22px] items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
                            menuFor !== n.id && "invisible group-hover:visible",
                          )}
                        >
                          <MoreHorizontal className="h-3.5 w-3.5" />
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent side="right" align="start" collisionPadding={8} sideOffset={6} className="w-56 p-1">
                        <DropdownMenuSub>
                          <DropdownMenuSubTrigger>
                            <NoteIcon id={n.icon ?? p.noteIconDefault} className="text-muted-foreground" />
                            Note icon
                          </DropdownMenuSubTrigger>
                          <DropdownMenuSubContent className="w-[248px] p-2" sideOffset={10}>
                        <div className="grid grid-cols-7 gap-1">
                          {NOTE_ICONS.map((o) => (
                            <button
                              key={o.id}
                              title={o.label}
                              onClick={() => p.onSetIcon(n.id, o.id)}
                              className={cn(
                                "flex h-8 w-8 items-center justify-center rounded-md border transition-colors",
                                n.icon === o.id ? "border-primary bg-accent" : "border-transparent hover:bg-accent",
                              )}
                            >
                              <NoteIcon id={o.id} className="h-4 w-4 text-foreground" />
                            </button>
                          ))}
                        </div>
                        <div
                          className="flex items-center gap-1.5 px-1.5 py-1.5"
                          onKeyDown={(e) => { if (e.key !== "Escape" && e.key !== "Tab") e.stopPropagation(); }}
                        >
                          <input
                            value={customFor === n.id ? customText : ""}
                            onChange={(e) => { setCustomFor(n.id); setCustomText(e.target.value); }}
                            onKeyDown={(e) => {
                              e.stopPropagation();
                              if (e.key === "Enter" && customText.trim()) {
                                p.onSetIcon(n.id, customText.trim());
                                setCustomText("");
                              }
                            }}
                            placeholder="Or paste any emoji…"
                            maxLength={8}
                            aria-label="Custom emoji"
                            className="h-7 min-w-0 flex-1 rounded-md border border-input bg-transparent px-2 text-[13px] outline-none placeholder:text-muted-foreground/60"
                          />
                          <Button
                            size="sm"
                            className="h-7 shrink-0"
                            disabled={!customText.trim()}
                            onClick={() => { p.onSetIcon(n.id, customText.trim()); setCustomText(""); }}
                          >
                            Use
                          </Button>
                        </div>
                          </DropdownMenuSubContent>
                        </DropdownMenuSub>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onSelect={() => p.onSetIcon(n.id, null)}>
                          <RotateCcw className="h-4 w-4" /> Use app default
                        </DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => n.icon && p.onSetDefaultIcon(n.icon)} disabled={!n.icon}>
                          <Check className="h-4 w-4" /> Set current as app default
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuLabel>Tags</DropdownMenuLabel>
                        {(() => {
                          const assigned = (p.tags ?? []).filter((t) => (n.tags ?? []).includes(t.id));
                          if (assigned.length === 0) return null;
                          return (
                            <div className="flex items-center px-2 pb-1.5" aria-label="Tags on this note">
                              <div className="flex -space-x-1.5">
                                {assigned.map((t) => (
                                  <button
                                    key={t.id}
                                    title={`${t.name} — click to remove`}
                                    onClick={() => p.onToggleNoteTag(n.id, t.id)}
                                    className="flex h-6 w-6 items-center justify-center rounded-full border border-border bg-muted hover:border-foreground"
                                  >
                                    <NoteIcon id={t.icon} className="h-3.5 w-3.5" />
                                  </button>
                                ))}
                              </div>
                            </div>
                          );
                        })()}
                        <DropdownMenuSub>
                          <DropdownMenuSubTrigger>
                            <Plus className="h-4 w-4" /> Assign Tag
                          </DropdownMenuSubTrigger>
                          <DropdownMenuSubContent className="w-56 p-1" sideOffset={8}>
                            {(p.tags ?? []).length === 0 && (
                              <p className="px-2 py-1.5 text-xs text-muted-foreground">No tags yet — create one below.</p>
                            )}
                            {(p.tags ?? []).map((t) => {
                              const has = (n.tags ?? []).includes(t.id);
                              return (
                                <DropdownMenuItem
                                  key={t.id}
                                  onSelect={(e) => { e.preventDefault(); p.onToggleNoteTag(n.id, t.id); }}
                                >
                                  {has ? (
                                    <Check className="h-4 w-4 text-primary" />
                                  ) : (
                                    <span className="w-4 shrink-0" aria-hidden />
                                  )}
                                  <NoteIcon id={t.icon} className="text-muted-foreground" />
                                  <span className="min-w-0 flex-1 truncate">{t.name}</span>
                                </DropdownMenuItem>
                              );
                            })}
                            <DropdownMenuSeparator />
                            <div
                              className="flex items-center gap-1.5 px-1.5 py-1.5"
                              onKeyDown={(e) => { if (e.key !== "Escape" && e.key !== "Tab") e.stopPropagation(); }}
                            >
                              <input
                                value={newTagFor === n.id ? newTagName : ""}
                                onChange={(e) => { setNewTagFor(n.id); setNewTagName(e.target.value); }}
                                onKeyDown={(e) => {
                                  e.stopPropagation();
                                  if (e.key === "Enter") createAndAssignTag(n.id);
                                }}
                                placeholder="New tag…"
                                maxLength={40}
                                aria-label="New tag name"
                                className="h-7 min-w-0 flex-1 rounded-md border border-input bg-transparent px-2 text-[13px] outline-none placeholder:text-muted-foreground/60"
                              />
                              <Button
                                size="sm"
                                className="h-7 shrink-0"
                                disabled={!newTagName.trim()}
                                onClick={() => createAndAssignTag(n.id)}
                              >
                                Add
                              </Button>
                            </div>
                          </DropdownMenuSubContent>
                        </DropdownMenuSub>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          className="text-destructive focus:bg-destructive/10 focus:text-destructive"
                          onSelect={() => p.onDelete(n.id)}
                        >
                          <Trash2 className="h-4 w-4" /> Delete note
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </span>
                </div>
              </ContextMenuTrigger>
              <ContextMenuContent className="w-48">
                <ContextMenuItem onSelect={() => p.onOpen(n.id)}>Open</ContextMenuItem>
                <ContextMenuItem onSelect={() => p.onFavorite(n.id)}>
                  {n.favorite ? "Remove from favorites" : "Add to favorites"}
                </ContextMenuItem>
                <ContextMenuItem onSelect={() => p.onTogglePin(n.id)}>
                  {n.pinned ? "Unpin" : "Pin to top"}
                </ContextMenuItem>
                <ContextMenuSeparator />
                <ContextMenuItem className="text-destructive focus:text-destructive" onSelect={() => p.onDelete(n.id)}>
                  <Trash2 className="mr-2 h-3.5 w-3.5" /> Delete
                </ContextMenuItem>
              </ContextMenuContent>
            </ContextMenu>
          )))}
      </div>
      <Separator />
      <div className="flex items-center gap-1 p-2">
        <Tooltip><TooltipTrigger asChild>
          <Button variant="ghost" size="icon" className="h-7 w-7 shrink-0" onClick={p.onSettings} aria-label="Settings">
            <SettingsIcon className="h-4 w-4" />
          </Button>
        </TooltipTrigger><TooltipContent side="top">Settings (⌘ ,)</TooltipContent></Tooltip>
        {p.width < 232 ? (
          <span
            title={`${p.notes.length} notes · local`}
            className="ml-auto shrink-0 rounded-md bg-muted px-1.5 py-1 font-mono text-[10px] text-muted-foreground"
          >
            {p.notes.length}
          </span>
        ) : (
          <span className="ml-auto whitespace-nowrap px-1 text-[10px] text-muted-foreground">{p.notes.length} notes · local</span>
        )}      </div>
      {/* Resize handle */}
      <div
        className="absolute right-0 top-0 h-full w-1.5 cursor-col-resize hover:bg-primary/30"
        onMouseDown={(e) => {
          e.preventDefault();
          const startX = e.clientX, startW = p.width;
          const move = (ev: MouseEvent) => p.onWidth(Math.min(360, Math.max(180, startW + ev.clientX - startX)));
          const up = () => { window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up); };
          window.addEventListener("mousemove", move);
          window.addEventListener("mouseup", up);
        }}
      />
    </div>
  );
}
