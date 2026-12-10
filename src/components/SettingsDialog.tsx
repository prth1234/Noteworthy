import { useEffect, useRef, useState } from "react";
import {
  ArrowUp, ArrowDown, Check, Database, Download, Info, Keyboard,
  Palette, PenLine, Plus, Search, Tags, Trash2, Upload, X,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";
import type { Settings, SmartUrlMode, Tag } from "@/lib/types";
import { THEMES } from "@/lib/themes";
import { FONTS, ensureFontLoaded } from "@/lib/fonts";
import { NOTE_ICONS, FAV_ICONS, NoteIcon, FavIcon } from "@/lib/noteIcons";
import { SHORTCUTS } from "@/lib/shortcuts";
import { cn } from "@/lib/utils";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Dialog, DialogContent, DialogTitle } from "./ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";

interface Props {
  open: boolean;
  settings: Settings;
  onClose: () => void;
  onChange: (s: Partial<Settings>) => void;
  onExportMd: () => void;
  onExportJson: () => void;
  onImportJson: (text: string) => void;
  onReset: () => void;
  emptyCount: number;
  onDeleteEmptyNotes: () => void;
  tags: Tag[];
  onAddTag: (name: string) => string | null;
  onRenameTag: (id: string, name: string) => boolean;
  onSetTagIcon: (id: string, icon: string) => void;
  onMoveTag: (id: string, dir: 1 | -1) => void;
  onDeleteTag: (id: string) => () => void;
}

type SectionId = "Appearance" | "Editor" | "Organize" | "Keyboard" | "Data" | "About";

const NAV_GROUPS: { id: SectionId; label: string; icon: LucideIcon; keywords: string }[][] = [
  [
    { id: "Appearance", label: "Appearance", icon: Palette, keywords: "theme dark light font size width density scale icon" },
    { id: "Editor", label: "Editor", icon: PenLine, keywords: "url link bookmark spellcheck code line numbers add block" },
    { id: "Organize", label: "Organize", icon: Tags, keywords: "favorite pin sidebar order tags custom" },
  ],
  [
    { id: "Keyboard", label: "Keyboard", icon: Keyboard, keywords: "shortcut hotkey quick open global markdown" },
    { id: "Data", label: "Data", icon: Database, keywords: "export import json markdown backup cleanup delete reset sqlite" },
  ],
  [
    { id: "About", label: "About", icon: Info, keywords: "version noteworthy local offline" },
  ],
];

const formatAccel = (acc: string) =>
  acc.replace(/Cmd/g, "⌘").replace(/Control/g, "⌃").replace(/Alt/g, "⌥").replace(/Shift/g, "⇧");

async function pushShortcutToShell(accelerator: string): Promise<boolean> {
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("set_global_shortcut", { accelerator });
    return true;
  } catch (err) {
    toast.error(`Could not register ${accelerator || "empty shortcut"}: ${String(err)}`);
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* Compact, hairline-divided row primitives (Claude / macOS style)    */
/* ------------------------------------------------------------------ */

function Row({ label, description, children, stack, danger }: {
  label: string;
  description?: string;
  children: React.ReactNode;
  stack?: boolean;
  danger?: boolean;
}) {
  return (
    <div className={cn(
      "py-3",
      stack ? "space-y-2.5" : "flex items-center justify-between gap-6",
    )}>
      <div className="min-w-0 flex-1">
        <div className={cn("text-[13px] font-medium leading-snug", danger ? "text-destructive" : "text-foreground")}>
          {label}
        </div>
        {description && (
          <p className="mt-0.5 text-[11.5px] leading-snug text-muted-foreground">{description}</p>
        )}
      </div>
      <div className={cn(!stack && "shrink-0")}>{children}</div>
    </div>
  );
}

function Toggle({ checked, onChange, label }: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative inline-flex h-[18px] w-8 shrink-0 cursor-pointer items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        checked ? "bg-primary" : "bg-muted-foreground/30",
      )}
    >
      <span
        className={cn(
          "pointer-events-none block h-3.5 w-3.5 rounded-full bg-background shadow-sm transition-transform",
          checked ? "translate-x-[15px]" : "translate-x-[2px]",
        )}
      />
    </button>
  );
}

function Segmented<T extends string>({ value, options, onChange }: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="inline-flex items-center rounded-md border border-border/80 bg-muted/40 p-0.5">
      {options.map((o) => {
        const active = value === o.value;
        return (
          <button
            key={o.value}
            type="button"
            onClick={() => onChange(o.value)}
            className={cn(
              "rounded-[4px] px-2 py-0.5 text-[11.5px] font-medium transition-colors",
              active
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

function SliderControl({ value, min, max, step = 1, format, onChange }: {
  value: number;
  min: number;
  max: number;
  step?: number;
  format: (v: number) => string;
  onChange: (v: number) => void;
}) {
  return (
    <div className="flex w-36 items-center gap-2.5">
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-1 flex-1 cursor-pointer accent-primary"
      />
      <span className="w-9 text-right font-mono text-[11.5px] tabular-nums text-muted-foreground">
        {format(value)}
      </span>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Compact Settings Modal (Claude Desktop style)                      */
/* ------------------------------------------------------------------ */

export function SettingsDialog(p: Props) {
  const [section, setSection] = useState<SectionId>("Appearance");
  const [query, setQuery] = useState("");
  const [themeFilter, setThemeFilter] = useState<"All" | "Dark" | "Light">("All");
  const [recording, setRecording] = useState(false);
  const [newTagName, setNewTagName] = useState("");
  const [expandedTag, setExpandedTag] = useState<string | null>(null);
  const [tagEmoji, setTagEmoji] = useState("");
  const [nameDrafts, setNameDrafts] = useState<Record<string, string>>({});
  const fileRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const s = p.settings;

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [section]);

  // Global-shortcut recorder: next non-modifier keypress becomes the accelerator.
  useEffect(() => {
    if (!recording) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") { setRecording(false); return; }
      if (["Meta", "Control", "Alt", "Shift"].includes(e.key)) return;
      const parts: string[] = [];
      if (e.metaKey) parts.push("Cmd");
      if (e.ctrlKey) parts.push("Control");
      if (e.altKey) parts.push("Alt");
      if (e.shiftKey) parts.push("Shift");
      let key = e.code;
      if (key.startsWith("Key")) key = key.slice(3);
      else if (key.startsWith("Digit")) key = key.slice(5);
      parts.push(key.length === 1 ? key.toUpperCase() : key);
      const acc = parts.join("+");
      p.onChange({ globalShortcut: acc, globalShortcutEnabled: true });
      setRecording(false);
      void pushShortcutToShell(acc).then((ok) => {
        if (ok) toast.success(`Global shortcut set to ${formatAccel(acc)}`);
      });
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [recording, p]);

  const createTag = () => {
    const id = p.onAddTag(newTagName);
    if (!id) {
      toast.error(newTagName.trim() ? "A tag with that name already exists" : "Tag name can't be empty");
      return;
    }
    setNewTagName("");
  };

  const commitTagName = (id: string, current: string) => {
    const draft = nameDrafts[id];
    if (draft === undefined || draft === current) return;
    if (!p.onRenameTag(id, draft)) toast.error("That name is taken or empty");
    setNameDrafts((d) => {
      const next = { ...d };
      delete next[id];
      return next;
    });
  };

  const set = (patch: Partial<Settings>) => {
    if (patch.font) ensureFontLoaded(patch.font);
    p.onChange(patch);
  };

  const pickTheme = (id: string) => {
    const kind = THEMES.find((t) => t.id === id)?.kind;
    if (kind === "Dark") p.onChange({ theme: id, darkTheme: id, appearance: "dark" });
    else p.onChange({ theme: id, lightTheme: id, appearance: "light" });
  };

  const filteredThemes = themeFilter === "All"
    ? THEMES
    : THEMES.filter((t) => t.kind === themeFilter);

  const groupedFonts = (["System", "Sans", "Serif", "Mono", "Writing"] as const).map((c) => ({
    cat: c, fonts: FONTS.filter((f) => f.category === c),
  }));

  const q = query.trim().toLowerCase();
  const visibleGroups = NAV_GROUPS.map((grp) =>
    grp.filter((item) => !q || item.label.toLowerCase().includes(q) || item.keywords.includes(q)),
  ).filter((grp) => grp.length > 0);

  // Auto-select first matching section while searching.
  useEffect(() => {
    if (!q) return;
    const flat = visibleGroups.flat();
    if (flat.length > 0 && !flat.some((x) => x.id === section)) {
      setSection(flat[0].id);
    }
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Dialog open={p.open} onOpenChange={(v) => { if (!v && !recording) p.onClose(); }}>
      <DialogContent
        className="flex h-[540px] max-h-[82vh] w-[760px] max-w-[92vw] flex-col gap-0 overflow-hidden rounded-xl border border-border bg-background p-0 shadow-2xl [&>button]:hidden"
        aria-label="Settings"
      >
        {/* Slim modal header */}
        <div className="flex h-11 shrink-0 items-center justify-between border-b border-border px-4">
          <DialogTitle className="text-[13.5px] font-medium tracking-tight text-foreground">
            Settings
          </DialogTitle>
          <button
            type="button"
            onClick={p.onClose}
            aria-label="Close settings"
            className="flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Two-column body */}
        <div className="flex min-h-0 flex-1">
          {/* Compact left nav rail */}
          <aside className="flex w-[184px] shrink-0 flex-col border-r border-border bg-muted/20 p-2.5 select-none">
            <div className="relative mb-2.5">
              <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground/70" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search"
                aria-label="Search settings"
                className="h-7 w-full rounded-md bg-muted/60 pl-7 pr-2 text-xs text-foreground outline-none placeholder:text-muted-foreground/70 focus:ring-1 focus:ring-ring"
              />
            </div>

            <nav className="flex-1 overflow-y-auto" aria-label="Settings sections">
              {visibleGroups.map((grp, gi) => (
                <div key={gi}>
                  {gi > 0 && <div className="my-2 border-t border-border/60" />}
                  <div className="space-y-0.5">
                    {grp.map((item) => {
                      const Icon = item.icon;
                      const active = section === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => setSection(item.id)}
                          className={cn(
                            "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-[12.5px] transition-colors",
                            active
                              ? "bg-accent font-medium text-foreground"
                              : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
                          )}
                        >
                          <Icon className="h-3.5 w-3.5 shrink-0 opacity-80" strokeWidth={1.75} />
                          <span className="truncate">{item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
              {visibleGroups.length === 0 && (
                <p className="px-2 py-4 text-center text-[11.5px] text-muted-foreground">No matches</p>
              )}
            </nav>

            <div className="mt-2 border-t border-border/60 px-2 pt-2 text-[11px] text-muted-foreground/80">
              Noteworthy 0.1.0
            </div>
          </aside>

          {/* Clean, hairline-divided right content pane */}
          <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
            <h2 className="mb-2 text-[14px] font-medium text-foreground">{section}</h2>

            {/* ================= APPEARANCE ================= */}
            {section === "Appearance" && (
              <div className="divide-y divide-border/50">
                <div className="py-3">
                  <div className="mb-2.5 flex items-center justify-between gap-2">
                    <div>
                      <div className="text-[13px] font-medium text-foreground">Theme</div>
                      <p className="text-[11.5px] text-muted-foreground">{THEMES.find((t) => t.id === s.theme)?.label}</p>
                    </div>
                    <Segmented
                      value={themeFilter}
                      onChange={setThemeFilter}
                      options={[
                        { value: "All", label: "All" },
                        { value: "Dark", label: "Dark" },
                        { value: "Light", label: "Light" },
                      ]}
                    />
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {filteredThemes.map((t) => {
                      const active = s.theme === t.id;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => pickTheme(t.id)}
                          className={cn(
                            "flex items-center gap-2 rounded-lg border px-2 py-1.5 text-left transition-colors",
                            active
                              ? "border-primary bg-accent/70"
                              : "border-border/60 hover:bg-accent/40",
                          )}
                        >
                          <span
                            className="flex h-5 w-7 shrink-0 overflow-hidden rounded border border-black/10 dark:border-white/10"
                            data-theme={t.id}
                          >
                            <span className="h-full w-1/3" style={{ background: "hsl(var(--sidebar))" }} />
                            <span className="h-full w-2/3" style={{ background: "hsl(var(--editor))" }} />
                          </span>
                          <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-foreground">
                            {t.label}
                          </span>
                          {active && <Check className="h-3 w-3 shrink-0 text-primary" />}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <Row label="Font family" description="System font (SF Pro) by default; web fonts load on demand.">
                  <Select value={s.font} onValueChange={(v) => set({ font: v })}>
                    <SelectTrigger className="h-7 w-40 text-xs"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {groupedFonts.map((g) => (
                        <div key={g.cat}>
                          <div className="px-2 py-1 text-[10.5px] font-semibold uppercase tracking-wide text-muted-foreground">{g.cat}</div>
                          {g.fonts.map((f) => <SelectItem key={f.name} value={f.name} className="text-xs">{f.name}</SelectItem>)}
                        </div>
                      ))}
                    </SelectContent>
                  </Select>
                </Row>

                <Row label="Font size" description="Base body text size in the editor.">
                  <SliderControl value={s.fontSize} min={12} max={20} format={(v) => `${v}px`} onChange={(v) => set({ fontSize: v })} />
                </Row>

                <Row label="Line height" description="Vertical spacing between lines.">
                  <SliderControl value={s.lineHeight} min={1.4} max={2} step={0.05} format={(v) => v.toFixed(2)} onChange={(v) => set({ lineHeight: v })} />
                </Row>

                <Row label="Code font size" description="Default font size inside code blocks.">
                  <SliderControl value={s.codeFontSize} min={10} max={16} format={(v) => `${v}px`} onChange={(v) => set({ codeFontSize: v })} />
                </Row>

                <Row label="Editor width" description="Maximum reading column width.">
                  <Segmented
                    value={s.editorWidth}
                    onChange={(v) => set({ editorWidth: v })}
                    options={[
                      { value: "narrow", label: "Narrow" },
                      { value: "comfortable", label: "Default" },
                      { value: "wide", label: "Wide" },
                    ]}
                  />
                </Row>

                <Row label="Sidebar density" description="Row height for notes in the sidebar.">
                  <Select value={s.sidebarDensity} onValueChange={(v) => set({ sidebarDensity: v as Settings["sidebarDensity"] })}>
                    <SelectTrigger className="h-7 w-36 text-xs"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ultra" className="text-xs">Ultra compact</SelectItem>
                      <SelectItem value="compact" className="text-xs">Compact</SelectItem>
                      <SelectItem value="comfortable" className="text-xs">Comfortable</SelectItem>
                      <SelectItem value="spacious" className="text-xs">Spacious</SelectItem>
                    </SelectContent>
                  </Select>
                </Row>

                <Row label="Interface scale" description="Overall UI text and chrome size.">
                  <SliderControl value={s.uiScale} min={13} max={18} format={(v) => `${v}px`} onChange={(v) => set({ uiScale: v })} />
                </Row>

                <Row label="Icon placement" description="Where note icons appear.">
                  <Segmented
                    value={s.iconPlacement}
                    onChange={(v) => set({ iconPlacement: v })}
                    options={[
                      { value: "tabs", label: "Tabs" },
                      { value: "sidebar", label: "Sidebar" },
                      { value: "both", label: "Both" },
                    ]}
                  />
                </Row>

                <Row label="Default note icon" description="Used across tabs and sidebar unless overridden per note." stack>
                  <div className="flex flex-wrap gap-1">
                    {NOTE_ICONS.map((o) => (
                      <button
                        key={o.id}
                        type="button"
                        title={o.label}
                        onClick={() => set({ noteIcon: o.id })}
                        className={cn(
                          "flex h-7 w-7 items-center justify-center rounded-md border transition-colors",
                          s.noteIcon === o.id ? "border-primary bg-accent text-foreground" : "border-transparent hover:bg-accent/60 text-muted-foreground hover:text-foreground",
                        )}
                      >
                        <NoteIcon id={o.id} className="h-3.5 w-3.5" />
                      </button>
                    ))}
                  </div>
                </Row>

                <Row label="Favorite icon" description="Badge shown on favorited notes." stack>
                  <div className="flex flex-wrap gap-1">
                    {FAV_ICONS.map((o) => (
                      <button
                        key={o.id}
                        type="button"
                        title={o.label}
                        onClick={() => set({ favIcon: o.id })}
                        className={cn(
                          "flex h-7 w-7 items-center justify-center rounded-md border transition-colors",
                          s.favIcon === o.id ? "border-primary bg-accent" : "border-transparent hover:bg-accent/60",
                        )}
                      >
                        <FavIcon id={o.id} className={cn("h-3.5 w-3.5", s.favIcon === o.id && "fill-amber-400 text-amber-400")} />
                      </button>
                    ))}
                  </div>
                </Row>
              </div>
            )}

            {/* ================= EDITOR ================= */}
            {section === "Editor" && (
              <div className="divide-y divide-border/50">
                <Row label="Smart URL handling" description="What happens when you paste a bare URL on its own line.">
                  <Select value={s.smartUrl} onValueChange={(v) => set({ smartUrl: v as SmartUrlMode })}>
                    <SelectTrigger className="h-7 w-44 text-xs"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ask" className="text-xs">Ask every time</SelectItem>
                      <SelectItem value="bookmark" className="text-xs">Convert to bookmark</SelectItem>
                      <SelectItem value="link" className="text-xs">Keep as link</SelectItem>
                      <SelectItem value="plain" className="text-xs">Keep as plain URL</SelectItem>
                      <SelectItem value="off" className="text-xs">Off</SelectItem>
                    </SelectContent>
                  </Select>
                </Row>

                <Row label="Show “Add block” button" description="Display the + Add block shortcut at the bottom of each note.">
                  <Toggle checked={s.showAddBlock} onChange={(v) => set({ showAddBlock: v })} label="Show Add block button" />
                </Row>

                <Row label="Spell checking" description="Highlight misspelled words using macOS spell check.">
                  <Toggle checked={s.spellcheck} onChange={(v) => set({ spellcheck: v })} label="Spell checking" />
                </Row>

                <Row label="Code line numbers" description="Show line numbers in the gutter of code blocks.">
                  <Toggle checked={s.showLineNumbers} onChange={(v) => set({ showLineNumbers: v })} label="Code line numbers" />
                </Row>
              </div>
            )}

            {/* ================= ORGANIZE ================= */}
            {section === "Organize" && (
              <div className="divide-y divide-border/50">
                <Row label="Favorite notes" description="Where favorited notes appear in the sidebar.">
                  <Segmented
                    value={s.favPosition}
                    onChange={(v) => set({ favPosition: v })}
                    options={[
                      { value: "keep", label: "In place" },
                      { value: "top", label: "Top" },
                      { value: "bottom", label: "Bottom" },
                    ]}
                  />
                </Row>

                <Row label="Pinned notes" description="Where pinned notes cluster in the sidebar.">
                  <Segmented
                    value={s.pinPosition}
                    onChange={(v) => set({ pinPosition: v })}
                    options={[
                      { value: "top", label: "Top" },
                      { value: "bottom", label: "Bottom" },
                    ]}
                  />
                </Row>

                <Row label="Custom tags" description="Each tag becomes a sidebar filter. Deleting a tag keeps its notes." stack>
                  <div className="flex items-center gap-1.5">
                    <Input
                      value={newTagName}
                      onChange={(e) => setNewTagName(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter") createTag(); }}
                      placeholder="New tag name…"
                      maxLength={40}
                      className="h-7 text-xs"
                    />
                    <Button size="sm" variant="secondary" className="h-7 shrink-0 text-xs" onClick={createTag}>
                      <Plus className="h-3.5 w-3.5" /> Add
                    </Button>
                  </div>
                  {p.tags.length === 0 ? (
                    <p className="py-3 text-center text-[11.5px] text-muted-foreground">
                      No custom tags yet — create one above.
                    </p>
                  ) : (
                    <div className="divide-y divide-border/50">
                      {p.tags.map((t, i) => (
                        <div key={t.id} className="py-1.5">
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              title="Change icon"
                              onClick={() => { setExpandedTag(expandedTag === t.id ? null : t.id); setTagEmoji(""); }}
                              className="flex h-6 w-6 shrink-0 items-center justify-center rounded hover:bg-accent"
                            >
                              <NoteIcon id={t.icon} className="h-3.5 w-3.5" />
                            </button>
                            <input
                              value={nameDrafts[t.id] ?? t.name}
                              onChange={(e) => setNameDrafts((d) => ({ ...d, [t.id]: e.target.value }))}
                              onBlur={() => commitTagName(t.id, t.name)}
                              onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
                              maxLength={40}
                              aria-label="Tag name"
                              className="h-6 min-w-0 flex-1 rounded bg-transparent px-1 text-[12.5px] outline-none focus:bg-accent/50"
                            />
                            <button
                              type="button"
                              title="Move up"
                              disabled={i === 0}
                              onClick={() => p.onMoveTag(t.id, -1)}
                              className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-30"
                            >
                              <ArrowUp className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              title="Move down"
                              disabled={i === p.tags.length - 1}
                              onClick={() => p.onMoveTag(t.id, 1)}
                              className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-30"
                            >
                              <ArrowDown className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              title="Delete tag (keeps notes)"
                              onClick={() => {
                                const undo = p.onDeleteTag(t.id);
                                toast("Deleted tag", { action: { label: "Undo", onClick: undo } });
                              }}
                              className="rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                          {expandedTag === t.id && (
                            <div className="mt-2 rounded-md border border-border/60 bg-muted/30 p-2">
                              <div className="flex flex-wrap gap-1">
                                {NOTE_ICONS.map((o) => (
                                  <button
                                    key={o.id}
                                    type="button"
                                    title={o.label}
                                    onClick={() => p.onSetTagIcon(t.id, o.id)}
                                    className={cn(
                                      "flex h-7 w-7 items-center justify-center rounded border transition-colors",
                                      t.icon === o.id ? "border-primary bg-accent" : "border-transparent hover:bg-accent",
                                    )}
                                  >
                                    <NoteIcon id={o.id} className="h-3.5 w-3.5 text-foreground" />
                                  </button>
                                ))}
                              </div>
                              <div className="mt-1.5 flex items-center gap-1.5">
                                <Input
                                  value={tagEmoji}
                                  onChange={(e) => setTagEmoji(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter" && tagEmoji.trim()) {
                                      p.onSetTagIcon(t.id, tagEmoji.trim());
                                      setTagEmoji("");
                                    }
                                  }}
                                  placeholder="Or paste any emoji…"
                                  className="h-6 text-xs"
                                />
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  className="h-6 shrink-0 text-xs"
                                  disabled={!tagEmoji.trim()}
                                  onClick={() => { p.onSetTagIcon(t.id, tagEmoji.trim()); setTagEmoji(""); }}
                                >
                                  Use
                                </Button>
                              </div>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </Row>
              </div>
            )}

            {/* ================= KEYBOARD ================= */}
            {section === "Keyboard" && (
              <div className="divide-y divide-border/50">
                <Row
                  label="Quick access shortcut"
                  description="Open search from anywhere on your desktop, even when Noteworthy is hidden."
                >
                  <Toggle
                    checked={s.globalShortcutEnabled}
                    onChange={(v) => {
                      p.onChange({ globalShortcutEnabled: v });
                      void pushShortcutToShell(v ? s.globalShortcut : "");
                    }}
                    label="Enable global quick open"
                  />
                </Row>

                <Row
                  label="Global hotkey"
                  description={recording ? "Press the new shortcut… (Esc to cancel)" : "System-wide key combination."}
                >
                  <div className="flex items-center gap-1.5">
                    <kbd className={cn(
                      "rounded border px-2 py-0.5 font-mono text-[11px]",
                      recording ? "animate-pulse border-primary bg-primary/10 text-primary" : "border-border bg-muted/60 text-foreground",
                    )}>
                      {recording ? "Listening…" : s.globalShortcutEnabled ? formatAccel(s.globalShortcut) : "Off"}
                    </kbd>
                    <Button size="sm" variant="secondary" className="h-7 text-xs" onClick={() => setRecording((r) => !r)}>
                      {recording ? "Cancel" : "Change"}
                    </Button>
                  </div>
                </Row>

                {SHORTCUTS.map((k) => (
                  <div key={k.id} className="flex items-center justify-between gap-4 py-2">
                    <div className="min-w-0">
                      <span className="text-[12.5px] font-medium text-foreground">{k.label}</span>
                      <span className="ml-2 text-[11.5px] text-muted-foreground">{k.action}</span>
                    </div>
                    <kbd className="shrink-0 rounded bg-muted/70 px-1.5 py-0.5 font-mono text-[11px] text-foreground">
                      {k.id === "quick-open" && !s.globalShortcutEnabled
                        ? "Off"
                        : k.id === "quick-open"
                          ? formatAccel(s.globalShortcut)
                          : k.keys}
                    </kbd>
                  </div>
                ))}

                <div className="pt-3 text-[11.5px] text-muted-foreground">
                  Inline Markdown:{" "}
                  {["#", "-", "1.", ">", "[]", "```", "---"].map((tok) => (
                    <kbd key={tok} className="mx-0.5 rounded bg-muted/70 px-1 py-0.5 font-mono text-[10.5px] text-foreground">
                      {tok}
                    </kbd>
                  ))}{" "}
                  + Space.
                </div>
              </div>
            )}

            {/* ================= DATA ================= */}
            {section === "Data" && (
              <div className="divide-y divide-border/50">
                <Row label="Export current note" description="Save the active note as a portable Markdown (.md) file.">
                  <Button size="sm" variant="secondary" className="h-7 text-xs" onClick={p.onExportMd}>
                    <Download className="h-3.5 w-3.5" /> Export .md
                  </Button>
                </Row>

                <Row label="Backup library" description="Export all notes, tags, and settings to a JSON file.">
                  <Button size="sm" variant="secondary" className="h-7 text-xs" onClick={p.onExportJson}>
                    <Download className="h-3.5 w-3.5" /> Backup JSON
                  </Button>
                </Row>

                <Row label="Import backup" description="Restore notes from a Noteworthy JSON backup.">
                  <Button size="sm" variant="secondary" className="h-7 text-xs" onClick={() => fileRef.current?.click()}>
                    <Upload className="h-3.5 w-3.5" /> Import
                  </Button>
                  <input
                    ref={fileRef}
                    type="file"
                    accept="application/json"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      const r = new FileReader();
                      r.onload = () => p.onImportJson(String(r.result ?? ""));
                      r.readAsText(f);
                      e.target.value = "";
                    }}
                  />
                </Row>

                <Row
                  label="Delete empty notes"
                  description={
                    p.emptyCount > 0
                      ? `${p.emptyCount} untitled empty ${p.emptyCount === 1 ? "note" : "notes"} found. Undoable right after.`
                      : "No empty notes to clean up."
                  }
                >
                  <Button size="sm" variant="secondary" className="h-7 text-xs" disabled={p.emptyCount === 0} onClick={p.onDeleteEmptyNotes}>
                    <Trash2 className="h-3.5 w-3.5" /> Clean{p.emptyCount > 0 ? ` (${p.emptyCount})` : ""}
                  </Button>
                </Row>

                <Row label="Reset all local data" description="Permanently delete local SQLite notes and restore defaults." danger>
                  <Button size="sm" variant="destructive" className="h-7 text-xs" onClick={p.onReset}>
                    Reset
                  </Button>
                </Row>
              </div>
            )}

            {/* ================= ABOUT ================= */}
            {section === "About" && (
              <div className="divide-y divide-border/50">
                <Row label="Desktop app version" description="Local-first Markdown notes for macOS.">
                  <span className="font-mono text-xs text-muted-foreground">0.1.0</span>
                </Row>
                <Row label="Storage" description="Notes persist locally in SQLite (FTS5). Nothing leaves this Mac.">
                  <span className="text-xs text-muted-foreground">Local SQLite</span>
                </Row>
                <Row label="Stack" description="Built for speed and offline reliability.">
                  <span className="text-xs text-muted-foreground">Tauri 2 · React</span>
                </Row>
              </div>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
