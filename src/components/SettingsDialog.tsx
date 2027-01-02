import { createContext, useContext, useEffect, useRef, useState, type ComponentProps } from "react";
import {
  ArrowUp, ArrowDown, Check, CloseBold, DotsHorizontal, DownloadSimple, InfoCircle, Keyboard,
  ColorTheme, EditPencil, Plus, Search, Storage, Tag as TagIcon, Trash,
  UploadDocuments, XCircleCrossedClose,
} from "@openai/apps-sdk-ui/components/Icon";
import { Button } from "@openai/apps-sdk-ui/components/Button";
import { Input } from "@openai/apps-sdk-ui/components/Input";
import { Menu } from "@openai/apps-sdk-ui/components/Menu";
import { Select } from "@openai/apps-sdk-ui/components/Select";
import { Switch } from "@openai/apps-sdk-ui/components/Switch";
import { SegmentedControl } from "@openai/apps-sdk-ui/components/SegmentedControl";
import { Slider } from "@openai/apps-sdk-ui/components/Slider";
import { Loader } from "lucide-react";
import { toast } from "sonner";
import type { GoogleAuthState } from "@/lib/driveSync";
import type { UpdaterState } from "@/lib/updater";
import { BULLET_GLYPHS, type BulletStyle, type GrainTarget, type GrainTexture, type Note, type Settings, type SmartUrlMode, type Tag } from "@/lib/types";
import { THEMES } from "@/lib/themes";
import { FONTS, ensureFontLoaded } from "@/lib/fonts";
import { NOTE_ICONS, NoteIcon, normalizeCustomIcon } from "@/lib/noteIcons";
import { TagAvatar, TagAvatarCustomizer } from "@/components/TagAvatar";
import { LINK_ICONS, LinkFallbackIcon } from "./LinkPreview";
import { desktopShortcutIds, SHORTCUTS, shortcutKeys } from "@/lib/shortcuts";
import { useAppVersion } from "@/lib/appVersion";
import { cn, isTauri } from "@/lib/utils";

interface Props {
  open: boolean;
  settings: Settings;
  onClose: () => void;
  onChange: (s: Partial<Settings>) => void;
  effectiveShortcut: string | null;
  onApplyShortcut: (accelerator: string) => Promise<string>;
  onExportMd: () => void;
  onExportJson: () => void;
  onImportJson: (text: string) => void;
  onReset: () => void;
  emptyCount: number;
  onDeleteEmptyNotes: () => void;
  notes?: Pick<Note, "id" | "title" | "tags" | "updatedAt">[];
  tags: Tag[];
  onAddTag: (name: string) => string | null;
  onRenameTag: (id: string, name: string) => boolean;
  onSetTagIcon: (id: string, icon: string) => void;
  onSetTagColor?: (id: string, color: string) => void;
  onUpdateTag?: (id: string, changes: Partial<Omit<Tag, "id">>) => void;
  onMoveTag: (id: string, dir: 1 | -1) => void;
  onDeleteTag: (id: string) => () => void;
  onToggleNoteTag?: (noteId: string, tagId: string) => void;
  googleAuth?: GoogleAuthState | null;
  syncStatus?: "idle" | "syncing" | "error";
  syncError?: string | null;
  lastSyncedAt?: number | null;
  dataDir?: string | null;
  onLockAllNotes: () => void;
  canLockAllNotes: boolean;
  onSyncNow?: () => void;
  onSignOutGoogle?: () => void;
  onSignInGoogle?: () => Promise<void>;
  googleReconnect?: boolean;
  googleConfigured?: boolean;
  online?: boolean;
  onChooseDataDir?: () => void;
  onResetDataDir?: () => void;
  updater?: UpdaterState;
  initialSection?: SectionId;
}

type SectionId = "Appearance" | "Editor" | "Organize" | "Keyboard" | "Data" | "About";
type IconCmp = (props: ComponentProps<"svg">) => React.ReactNode;

const NAV_GROUPS: { label: string; items: { id: SectionId; label: string; shortcut: string; icon: IconCmp; keywords: string }[] }[] = [
  {
    label: "App",
    items: [
      { id: "Appearance", label: "Appearance", shortcut: "A", icon: ColorTheme as IconCmp, keywords: "theme dark light system font size heading tabs code block height width density scale app title icon color search translucent" },
      { id: "Editor", label: "Editor", shortcut: "E", icon: EditPencil as IconCmp, keywords: "autosave auto-save save drive url link bookmark spellcheck code line numbers add block icon" },
      { id: "Organize", label: "Organize", shortcut: "O", icon: TagIcon as IconCmp, keywords: "favorite pin sidebar order sort tags custom search panel quick default note" },
      { id: "Keyboard", label: "Keyboard", shortcut: "⌘/", icon: Keyboard as IconCmp, keywords: "shortcut hotkey quick open global markdown" },
    ],
  },
  {
    label: "Data & Privacy",
    items: [
      { id: "Data", label: "Data", shortcut: "D", icon: Storage as IconCmp, keywords: "google drive sync push export import json markdown backup cleanup delete reset local" },
      { id: "About", label: "About", shortcut: "I", icon: InfoCircle as IconCmp, keywords: "version noteworthy storage drive cache design system" },
    ],
  },
];

const formatAccel = (acc: string) =>
  acc.replace(/Cmd/g, "⌘").replace(/Control/g, "⌃").replace(/Alt/g, "⌥").replace(/Shift/g, "⇧");

const SettingsSearchCtx = createContext("");

function Row({ label, description, children, stack, danger }: {
  label: string;
  description?: string;
  children: React.ReactNode;
  stack?: boolean;
  danger?: boolean;
}) {
  const search = useContext(SettingsSearchCtx);
  if (search && !label.toLowerCase().includes(search) && !(description ?? "").toLowerCase().includes(search)) {
    return null;
  }
  return (
    <div className={cn("py-3.5", stack ? "space-y-2.5" : "flex items-center justify-between gap-8")}>
      <div className="min-w-0 flex-1">
        <div className={cn("text-[13px] font-medium", danger ? "text-red-500" : "text-[var(--noto-text)]")}>
          {label}
        </div>
        {description && (
          <p className="mt-1 break-words text-[11.5px] leading-snug text-[var(--noto-text-secondary)]">
            {description}
          </p>
        )}
      </div>
      <div className={cn(!stack && "shrink-0")}>{children}</div>
    </div>
  );
}

const formatLastSynced = (ts: number): string => {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return new Date(ts).toLocaleDateString(undefined, { month: "short", day: "numeric" });
};

function GreenProgressBar({
  label,
  progress = null,
  showPercent = false,
  compact = false,
}: {
  label: string;
  progress?: number | null;
  showPercent?: boolean;
  compact?: boolean;
}) {
  const determinate = progress !== null && progress > 0;
  return (
    <div
      className="noto-update-stage noto-update-progress"
      role="progressbar"
      aria-label={label}
      aria-valuemin={determinate ? 0 : undefined}
      aria-valuemax={determinate ? 100 : undefined}
      aria-valuenow={determinate ? progress : undefined}
    >
      <div className={cn("noto-update-track", compact && "noto-update-track-compact")}>
        {determinate || showPercent ? (
          <div
            className="noto-update-fill"
            style={{ width: `${Math.max(6, Math.min(100, progress ?? 0))}%` }}
          />
        ) : (
          <div className="noto-update-fill noto-update-fill-indeterminate" />
        )}
      </div>
      {showPercent && (
        <span className="min-w-[30px] text-right font-mono text-[11.5px] tabular-nums text-[var(--noto-text-secondary)]">
          {progress ?? 0}%
        </span>
      )}
    </div>
  );
}

export function SettingsDialog(p: Props) {
  const appVersion = useAppVersion();
  const [section, setSection] = useState<SectionId>("Appearance");
  const [query, setQuery] = useState("");
  const [themeFilter, setThemeFilter] = useState<"All" | "Dark" | "Light">("All");
  const [recording, setRecording] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [lockingAll, setLockingAll] = useState(false);
  const lockTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (lockTimerRef.current) clearTimeout(lockTimerRef.current); }, []);
  const desktop = isTauri();
  const [newTagName, setNewTagName] = useState("");
  const [customIconInput, setCustomIconInput] = useState("");
  const [customBulletInput, setCustomBulletInput] = useState("");
  const [tagIconPickerId, setTagIconPickerId] = useState<string | null>(null);
  const [tagIconInput, setTagIconInput] = useState("");
  const [tagNoteQuery, setTagNoteQuery] = useState("");
  const [nameDrafts, setNameDrafts] = useState<Record<string, string>>({});
  const fileRef = useRef<HTMLInputElement>(null);
  const iconFileRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const s = p.settings;

  useEffect(() => {
    if (!p.open) return;
    if (p.initialSection) setSection(p.initialSection);
    const id = requestAnimationFrame(() => searchRef.current?.focus());
    return () => cancelAnimationFrame(id);
  }, [p.open, p.initialSection]);

  useEffect(() => {
    if (!p.open || recording) return;
    const sectionKeys: Record<string, SectionId> = {
      a: "Appearance",
      e: "Editor",
      o: "Organize",
      d: "Data",
      i: "About",
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (e.defaultPrevented || document.querySelector('[data-option-id], [role="listbox"], [data-radix-popper-content-wrapper], [data-state="open"][role="dialog"]')) return;
        e.preventDefault();
        p.onClose();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable)) return;
      const next = sectionKeys[e.key.toLowerCase()];
      if (next) {
        e.preventDefault();
        setSection(next);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [p.open, recording, p.onClose]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [section]);

  useEffect(() => {
    if (!recording) return;
    if (!p.open) {
      setRecording(false);
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") { setRecording(false); return; }
      if (["Meta", "Control", "Alt", "Shift"].includes(e.key)) return;
      if (e.repeat) return;
      if (!e.metaKey && !e.ctrlKey && !e.altKey) {
        toast.error("Include Command, Control, or Option in the shortcut");
        return;
      }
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
      setRecording(false);
      void p.onApplyShortcut(acc).then(() => {
        p.onChange({ globalShortcut: acc, globalShortcutEnabled: true });
        toast.success(`Global shortcut set to ${formatAccel(acc)}`);
      }).catch((err) => {
        toast.error(`Could not register ${formatAccel(acc)}: ${String(err)}`);
      });
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [recording, p]);

  const displayedShortcut = s.globalShortcutEnabled
    ? p.effectiveShortcut === "" ? "Unavailable" : formatAccel(p.effectiveShortcut ?? s.globalShortcut)
    : "Off";
  const q = query.trim().toLowerCase();
  const visibleGroups = NAV_GROUPS.map((grp) => ({
    ...grp,
    items: grp.items.filter((item) => !q || item.label.toLowerCase().includes(q) || item.keywords.includes(q)),
  })).filter((grp) => grp.items.length > 0);

  useEffect(() => {
    if (!q) return;
    const flat = visibleGroups.flatMap((g) => g.items);
    if (flat.length > 0 && !flat.some((x) => x.id === section)) {
      setSection(flat[0].id);
    }
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!p.open) return null;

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

  const createTag = () => {
    const id = p.onAddTag(newTagName);
    if (!id) {
      toast.error(newTagName.trim() ? "Tag already exists" : "Tag name can't be empty");
      return;
    }
    setNewTagName("");
  };

  const commitTagName = (id: string, current: string) => {
    const draft = nameDrafts[id];
    if (draft === undefined || draft === current) return;
    if (!p.onRenameTag(id, draft)) toast.error("That name is taken or empty");
    setNameDrafts((d) => { const n = { ...d }; delete n[id]; return n; });
  };

  const fontOptions = FONTS.map((f) => ({ value: f.name, label: f.name }));

  return (
    <div
      className="fixed inset-0 z-30 flex items-center justify-center bg-black/55 p-4 fade-enter"
      onMouseDown={(e) => { if (e.target === e.currentTarget && !recording) p.onClose(); }}
    >
      <div
        className="noto-sidebar flex h-[560px] max-h-[84vh] w-[760px] max-w-[92vw] overflow-hidden rounded-2xl shadow-[0_24px_64px_rgba(0,0,0,0.65)]"
        role="dialog"
        aria-modal="true"
        aria-label="Settings"
      >
        {/* Unified left sidebar — H1 Settings heading + Search + nav in one clean panel */}
        <aside className="noto-sidebar flex w-[204px] shrink-0 flex-col px-3 pb-3 pt-4 select-none">
          <h1 className="px-2 pb-3 text-[22px] font-bold tracking-tight text-[var(--noto-text)]">
            Settings
          </h1>

          <div className="mb-3 flex h-7 items-center gap-1.5 rounded-lg bg-[var(--noto-hover)] px-2.5">
            <Search className="h-3.5 w-3.5 shrink-0 text-[var(--noto-text-tertiary)]" />
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              className="min-w-0 flex-1 bg-transparent text-[12px] text-[var(--noto-text)] outline-none placeholder:text-[var(--noto-text-tertiary)]"
            />
            {query && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => {
                  setQuery("");
                  searchRef.current?.focus();
                }}
                className="flex shrink-0 items-center justify-center text-[var(--noto-text-tertiary)] transition-colors hover:text-[var(--noto-text)]"
              >
                <XCircleCrossedClose className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <nav className="flex-1 space-y-3 overflow-y-auto">
            {visibleGroups.map((grp) => (
              <div key={grp.label}>
                <div className="px-2.5 pb-1 text-[11px] font-medium text-[var(--noto-text-tertiary)]">
                  {grp.label}
                </div>
                <div className="space-y-px">
                  {grp.items.map((item) => {
                    const Icon = item.icon;
                    const active = section === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setSection(item.id)}
                        className={cn(
                          "flex w-full items-center gap-2 rounded-md px-2.5 py-[5px] text-[12px] leading-snug transition-colors",
                          active
                            ? "bg-[var(--noto-active)] font-medium text-[var(--noto-text)]"
                            : "text-[var(--noto-text-secondary)] hover:bg-[var(--noto-hover)] hover:text-[var(--noto-text)]",
                        )}
                      >
                        <Icon className="h-3.5 w-3.5 shrink-0 opacity-85" />
                        <span className="truncate">{item.label}</span>
                        <span className="ml-auto shrink-0 text-[10px] tracking-[0.04em] text-[var(--noto-text-tertiary)]">
                          {item.shortcut}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </nav>

          <div className="mt-2 px-2.5 pt-2 text-[11px] text-[var(--noto-text-tertiary)]">
            Noteworthy{appVersion ? ` ${appVersion}` : ""}
          </div>
        </aside>

        {/* Content pane with quiet top-right close button */}
        <SettingsSearchCtx.Provider value={section.toLowerCase().includes(q) ? "" : q}>
        <div
          ref={scrollRef}
          onScroll={() => {
            const openPopup = document.querySelector<HTMLElement>('[data-option-id], [role="listbox"], [data-radix-popper-content-wrapper]');
            if (openPopup) {
              openPopup.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
              document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true }));
            }
          }}
          className="noto-canvas relative min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto rounded-l-[14px] px-7 py-5"
        >
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-[18px] font-semibold tracking-tight text-[var(--noto-text)]">{section}</h2>
            <Button color="secondary" variant="ghost" size="xs" pill uniform onClick={p.onClose} aria-label="Close settings">
              <CloseBold className="h-4 w-4" />
            </Button>
          </div>

            {section === "Appearance" && (
              <div>
                <Row
                  label="Show tabs"
                  description="Display open notes as tabs in the top bar. Turn off to open one note at a time."
                >
                  <Switch checked={s.showTabs} onCheckedChange={(v) => set({ showTabs: v })} />
                </Row>
                <Row label="Translucent search palette">
                  <Switch
                    label="Translucent search palette"
                    className="[&_label]:sr-only"
                    checked={s.translucentSearch}
                    onCheckedChange={(v) => set({ translucentSearch: v })}
                  />
                </Row>
                <Row label="Translucent sidebar">
                  <Switch
                    label="Translucent sidebar"
                    className="[&_label]:sr-only"
                    checked={s.translucentSidebar}
                    onCheckedChange={(v) => set({ translucentSidebar: v })}
                  />
                </Row>
                <Row
                  label="Texture & grain"
                  description="Add subtle film grain to the sidebar, main editor, or both."
                  stack
                >
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <SegmentedControl
                        aria-label="Grain area"
                        size="xs"
                        value={s.grainTarget ?? "sidebar"}
                        onChange={(v) => set({ grainTarget: v as GrainTarget })}
                      >
                        <SegmentedControl.Option value="sidebar">Sidebar</SegmentedControl.Option>
                        <SegmentedControl.Option value="main">Main</SegmentedControl.Option>
                        <SegmentedControl.Option value="both">Both</SegmentedControl.Option>
                      </SegmentedControl>
                      <div className="w-36">
                        <Select
                          size="sm"
                          value={s.grainTexture ?? "sand"}
                          onChange={(opt) => set({ grainTexture: opt.value as GrainTexture })}
                          options={[
                            { value: "sand", label: "Sand" },
                            { value: "fine", label: "Fine" },
                            { value: "paper", label: "Paper" },
                            { value: "canvas", label: "Canvas" },
                          ]}
                        />
                      </div>
                    </div>
                    <Slider
                      value={s.grainAmount ?? 0}
                      min={0}
                      max={60}
                      step={1}
                      unit="%"
                      onChange={(v) => set({ grainAmount: v })}
                    />
                  </div>
                </Row>
                <Row
                  label="Sidebar selection"
                  description="Choose whole-row highlight or wavy underline, and its accent color."
                  stack
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <SegmentedControl
                      aria-label="Sidebar selection style"
                      size="xs"
                      value={s.sidebarSelectionStyle ?? "squiggle"}
                      onChange={(v) => set({ sidebarSelectionStyle: v as "highlight" | "squiggle" })}
                    >
                      <SegmentedControl.Option value="highlight">Highlight</SegmentedControl.Option>
                      <SegmentedControl.Option value="squiggle">Squiggle</SegmentedControl.Option>
                    </SegmentedControl>
                    <div className="flex items-center gap-1.5">
                      {(() => {
                        const presets = [
                          { value: "default", label: "Theme default", swatch: "var(--noto-active)", checkClass: "text-[var(--noto-text)]" },
                          { value: "#ffe32e", label: "Yellow", swatch: "#ffe32e", checkClass: "text-[#111111]" },
                          { value: "#60a5fa", label: "Blue", swatch: "#60a5fa", checkClass: "text-white" },
                          { value: "#34d399", label: "Emerald", swatch: "#34d399", checkClass: "text-[#111111]" },
                          { value: "#f472b6", label: "Pink", swatch: "#f472b6", checkClass: "text-white" },
                          { value: "#c084fc", label: "Violet", swatch: "#c084fc", checkClass: "text-white" },
                          { value: "#f87171", label: "Coral", swatch: "#f87171", checkClass: "text-white" },
                          { value: "#ffffff", label: "White", swatch: "#ffffff", checkClass: "text-[#111111]" },
                        ];
                        const cur = s.sidebarSelectionColor ?? "#ffe32e";
                        const isCustom = /^#[0-9a-f]{6}$/i.test(cur) && !presets.some((x) => x.value.toLowerCase() === cur.toLowerCase());
                        return (
                          <>
                            {presets.map((c) => {
                              const active = cur.toLowerCase() === c.value.toLowerCase();
                              return (
                                <button
                                  key={c.label}
                                  type="button"
                                  title={c.label}
                                  aria-label={`Sidebar selection color: ${c.label}`}
                                  aria-pressed={active}
                                  onClick={() => set({ sidebarSelectionColor: c.value })}
                                  className="flex h-5 w-5 cursor-pointer items-center justify-center rounded-full transition-transform hover:scale-110"
                                  style={{ background: c.swatch }}
                                >
                                  {active && <Check className={cn("h-3 w-3", c.checkClass)} />}
                                </button>
                              );
                            })}
                            <label
                              title="Custom color"
                              className={cn(
                                "relative flex h-5 w-5 cursor-pointer items-center justify-center overflow-hidden rounded-full border border-[var(--noto-border-strong)] bg-[conic-gradient(#ef4444,#f59e0b,#10b981,#3b82f6,#8b5cf6,#ef4444)] transition-transform hover:scale-110",
                                isCustom && "ring-2 ring-[var(--noto-text)] ring-offset-1 ring-offset-[var(--noto-canvas)]",
                              )}
                            >
                              <input
                                type="color"
                                aria-label="Pick custom sidebar selection color"
                                value={/^#[0-9a-f]{6}$/i.test(cur) ? cur : "#ffe32e"}
                                onChange={(e) => set({ sidebarSelectionColor: e.target.value })}
                                className="absolute inset-0 cursor-pointer opacity-0"
                              />
                            </label>
                          </>
                        );
                      })()}
                    </div>
                  </div>
                </Row>
                <Row
                  label="App heading"
                  description="Customize the sidebar title, optional icon, and color."
                  stack
                >
                  <div className="space-y-2.5">
                    <div className="flex items-center gap-2">
                      <div className="w-56">
                        <Input
                          size="sm"
                          value={s.appTitle ?? ""}
                          placeholder="Noteworthy"
                          onChange={(e) => set({ appTitle: e.target.value })}
                        />
                      </div>
                      <div className="flex items-center gap-1.5">
                        {(() => {
                          const presets = [
                            { value: "", label: "Default", checkClass: "text-[var(--noto-canvas)]" },
                            { value: "#ffffff", label: "White", checkClass: "text-[#111111]" },
                            { value: "#94a3b8", label: "Slate", checkClass: "text-white" },
                            { value: "#60a5fa", label: "Blue", checkClass: "text-white" },
                            { value: "#34d399", label: "Emerald", checkClass: "text-[#111111]" },
                            { value: "#fbbf24", label: "Amber", checkClass: "text-[#111111]" },
                            { value: "#f87171", label: "Coral", checkClass: "text-white" },
                            { value: "#c084fc", label: "Violet", checkClass: "text-white" },
                          ];
                          const cur = s.appTitleColor ?? "";
                          const isCustom = /^#[0-9a-f]{6}$/i.test(cur) && !presets.some((x) => x.value.toLowerCase() === cur.toLowerCase());
                          return (
                            <>
                              {presets.map((c) => {
                                const active = cur.toLowerCase() === c.value.toLowerCase();
                                return (
                                  <button
                                    key={c.label}
                                    type="button"
                                    title={c.label}
                                    aria-label={`Heading color: ${c.label}`}
                                    aria-pressed={active}
                                    onClick={() => set({ appTitleColor: c.value })}
                                    className="flex h-5 w-5 cursor-pointer items-center justify-center rounded-full transition-transform hover:scale-110"
                                    style={{ backgroundColor: c.value || "var(--noto-text)" }}
                                  >
                                    {active && <Check className={cn("h-3 w-3", c.checkClass)} />}
                                  </button>
                                );
                              })}
                              <label
                                title="Custom color"
                                className={cn(
                                  "relative flex h-5 w-5 cursor-pointer items-center justify-center overflow-hidden rounded-full border border-[var(--noto-border-strong)] bg-[conic-gradient(#ef4444,#f59e0b,#10b981,#3b82f6,#8b5cf6,#ef4444)] transition-transform hover:scale-110",
                                  isCustom && "ring-2 ring-[var(--noto-text)] ring-offset-1 ring-offset-[var(--noto-canvas)]",
                                )}
                              >
                                <input
                                  type="color"
                                  aria-label="Pick custom heading color"
                                  value={/^#[0-9a-f]{6}$/i.test(cur) ? cur : "#60a5fa"}
                                  onChange={(e) => set({ appTitleColor: e.target.value })}
                                  className="absolute inset-0 cursor-pointer opacity-0"
                                />
                              </label>
                            </>
                          );
                        })()}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1">
                      <button
                        type="button"
                        onClick={() => set({ appTitleIcon: "" })}
                        className={cn(
                          "rounded-md border px-2 py-1 text-[11px] transition-colors",
                          !(s.appTitleIcon ?? "")
                            ? "border-[var(--noto-border-strong)] bg-[var(--noto-active)] text-[var(--noto-text)]"
                            : "border-[var(--noto-border)] text-[var(--noto-text-secondary)] hover:bg-[var(--noto-hover)]",
                        )}
                      >
                        No icon
                      </button>
                      {NOTE_ICONS.map((ic) => {
                        const active = (s.appTitleIcon ?? "") === ic.id;
                        return (
                          <button
                            key={ic.id}
                            type="button"
                            title={ic.label}
                            aria-label={`Heading icon: ${ic.label}`}
                            onClick={() => set({ appTitleIcon: ic.id })}
                            className={cn(
                              "flex h-7 w-7 items-center justify-center rounded-md border transition-colors",
                              active
                                ? "border-[var(--noto-border-strong)] bg-[var(--noto-active)] text-[var(--noto-text)]"
                                : "border-[var(--noto-border)] text-[var(--noto-text-secondary)] hover:bg-[var(--noto-hover)]",
                            )}
                          >
                            <NoteIcon id={ic.id} className="h-3.5 w-3.5" />
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </Row>
                <div className="py-3.5">
                  <div className="mb-2.5 flex items-center justify-between gap-4">
                    <div>
                      <div className="text-[13px] font-medium text-[var(--noto-text)]">Theme</div>
                      <p className="mt-0.5 text-[11.5px] text-[var(--noto-text-secondary)]">
                        {THEMES.find((t) => t.id === s.theme)?.label ?? s.theme} · {THEMES.length} themes
                      </p>
                    </div>
                    <SegmentedControl
                      aria-label="Filter themes"
                      size="xs"
                      value={themeFilter}
                      onChange={(v) => setThemeFilter(v as "All" | "Dark" | "Light")}
                    >
                      <SegmentedControl.Option value="All">All</SegmentedControl.Option>
                      <SegmentedControl.Option value="Dark">Dark</SegmentedControl.Option>
                      <SegmentedControl.Option value="Light">Light</SegmentedControl.Option>
                    </SegmentedControl>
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
                            "flex min-w-0 items-center gap-2 overflow-hidden rounded-lg border px-2 py-1.5 text-left transition-colors",
                            active
                              ? "border-[var(--noto-border-strong)] bg-[var(--noto-active)]"
                              : "border-[var(--noto-border)] hover:bg-[var(--noto-hover)]",
                          )}
                        >
                          <span
                            className="flex h-5 w-7 shrink-0 overflow-hidden rounded border border-black/15 dark:border-white/15"
                            data-theme={t.kind === "Dark" ? "dark" : "light"}
                            data-noto-theme={t.id}
                          >
                            <span className="h-full w-1/3" style={{ background: "var(--noto-sidebar)" }} />
                            <span className="h-full w-2/3" style={{ background: "var(--noto-canvas)" }} />
                          </span>
                          <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-[var(--noto-text)]">
                            {t.label}
                          </span>
                          {active && <Check className="h-3 w-3 shrink-0 text-[var(--noto-text)]" />}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <Row label="Font" description="System SF Pro by default; web fonts load on demand.">
                  <div className="w-52">
                    <Select
                      size="sm"
                      value={s.font}
                      options={fontOptions}
                      onChange={(opt) => set({ font: opt.value })}
                    />
                  </div>
                </Row>

                <Row label="Font size" description="Base body text size in the editor.">
                  <div className="w-44">
                    <Slider value={s.fontSize} min={12} max={20} step={1} unit="px" onChange={(v) => set({ fontSize: v })} />
                  </div>
                </Row>

                <Row label="Heading size" description="Font size of the note title.">
                  <div className="w-44">
                    <Slider value={s.titleFontSize ?? 32} min={20} max={48} step={1} unit="px" onChange={(v) => set({ titleFontSize: v })} />
                  </div>
                </Row>

                <Row label="Line height" description="Vertical spacing between lines.">
                  <div className="w-44">
                    <Slider value={s.lineHeight} min={1.4} max={2} step={0.05} onChange={(v) => set({ lineHeight: v })} />
                  </div>
                </Row>

                <Row label="Code font size" description="Default font size inside code blocks.">
                  <div className="w-44">
                    <Slider value={s.codeFontSize} min={10} max={16} step={1} unit="px" onChange={(v) => set({ codeFontSize: v })} />
                  </div>
                </Row>

                <Row label="Code block height" description="Default height for code blocks (Auto fits content).">
                  <div className="w-44">
                    <Select
                      size="sm"
                      value={String(s.codeBlockHeight ?? 0)}
                      options={[
                        { value: "0", label: "Auto (fit)" },
                        { value: "120", label: "Compact (120px)" },
                        { value: "180", label: "Small (180px)" },
                        { value: "260", label: "Medium (260px)" },
                        { value: "380", label: "Tall (380px)" },
                        { value: "520", label: "Extra tall (520px)" },
                      ]}
                      onChange={(opt) => set({ codeBlockHeight: Number(opt.value) })}
                    />
                  </div>
                </Row>

                <Row label="Editor width" description="Maximum reading column width.">
                  <SegmentedControl
                    aria-label="Editor width"
                    size="xs"
                    value={s.editorWidth}
                    onChange={(v) => set({ editorWidth: v as Settings["editorWidth"] })}
                  >
                    <SegmentedControl.Option value="narrow">Narrow</SegmentedControl.Option>
                    <SegmentedControl.Option value="comfortable">Default</SegmentedControl.Option>
                    <SegmentedControl.Option value="wide">Wide</SegmentedControl.Option>
                  </SegmentedControl>
                </Row>

                <Row label="Sidebar density" description="Row spacing in the notes list.">
                  <div className="w-40">
                    <Select
                      size="sm"
                      value={s.sidebarDensity}
                      options={[
                        { value: "ultra", label: "Ultra compact" },
                        { value: "compact", label: "Compact" },
                        { value: "comfortable", label: "Comfortable" },
                        { value: "spacious", label: "Spacious" },
                      ]}
                      onChange={(opt) => set({ sidebarDensity: opt.value as Settings["sidebarDensity"] })}
                    />
                  </div>
                </Row>

                <Row label="Sort notes by" description="Order of pages in the sidebar list.">
                  <div className="w-44">
                    <Select
                      size="sm"
                      value={s.noteSort ?? "created-desc"}
                      options={[
                        { value: "created-desc", label: "Date added (newest)" },
                        { value: "created-asc", label: "Date added (oldest)" },
                        { value: "updated-desc", label: "Date modified" },
                        { value: "title-asc", label: "Name (A–Z)" },
                      ]}
                      onChange={(opt) => set({ noteSort: opt.value as Settings["noteSort"] })}
                    />
                  </div>
                </Row>

                <Row label="Interface scale" description="Overall UI text size.">
                  <div className="w-44">
                    <Slider value={s.uiScale} min={13} max={18} step={1} unit="px" onChange={(v) => set({ uiScale: v })} />
                  </div>
                </Row>

                <Row label="Highlight color" description="Color used for text selection and multi-block highlights." stack>
                  <div className="flex flex-wrap items-center gap-2">
                    {[
                      { id: "default", label: "Default", swatch: "var(--noto-text)", checkClass: "text-[var(--noto-text)]" },
                      { id: "#3b82f6", label: "Blue", swatch: "#3b82f6", checkClass: "text-white" },
                      { id: "#8b5cf6", label: "Purple", swatch: "#8b5cf6", checkClass: "text-white" },
                      { id: "#ec4899", label: "Pink", swatch: "#ec4899", checkClass: "text-white" },
                      { id: "#f97316", label: "Orange", swatch: "#f97316", checkClass: "text-white" },
                      { id: "#eab308", label: "Amber", swatch: "#eab308", checkClass: "text-[#111111]" },
                      { id: "#22c55e", label: "Green", swatch: "#22c55e", checkClass: "text-white" },
                      { id: "#14b8a6", label: "Teal", swatch: "#14b8a6", checkClass: "text-white" },
                      { id: "#ef4444", label: "Red", swatch: "#ef4444", checkClass: "text-white" },
                    ].map((c) => {
                      const active = (s.selectionColor ?? "default") === c.id;
                      return (
                        <button
                          key={c.id}
                          type="button"
                          title={c.label}
                          aria-pressed={active}
                          onClick={() => set({ selectionColor: c.id })}
                          className="flex h-6 w-6 items-center justify-center rounded-full"
                          style={{ background: c.id === "default" ? "var(--noto-active)" : c.swatch }}
                        >
                          {active && <Check className={cn("h-3 w-3", c.checkClass)} />}
                        </button>
                      );
                    })}
                    <label
                      title="Custom color"
                      className={cn(
                        "relative flex h-6 w-6 cursor-pointer items-center justify-center overflow-hidden rounded-full border border-[var(--noto-border-strong)] bg-[conic-gradient(#ef4444,#f59e0b,#10b981,#3b82f6,#8b5cf6,#ef4444)] transition-transform hover:scale-110",
                        /^#[0-9a-f]{6}$/i.test(s.selectionColor ?? "") &&
                          !["#3b82f6", "#8b5cf6", "#ec4899", "#f97316", "#eab308", "#22c55e", "#14b8a6", "#ef4444"].includes((s.selectionColor ?? "").toLowerCase()) &&
                          "ring-2 ring-[var(--noto-text)] ring-offset-1 ring-offset-[var(--noto-canvas)]",
                      )}
                    >
                      <input
                        type="color"
                        aria-label="Pick custom highlight color"
                        value={/^#[0-9a-f]{6}$/i.test(s.selectionColor ?? "") ? s.selectionColor : "#3b82f6"}
                        onChange={(e) => set({ selectionColor: e.target.value })}
                        className="absolute inset-0 cursor-pointer opacity-0"
                      />
                    </label>
                    <span
                      className="ml-auto px-2.5 py-0.5 text-[12px] text-[var(--noto-text)]"
                      style={{
                        background: "var(--noto-selection)",
                        borderRadius: "var(--noto-selection-radius, 8px)",
                      }}
                    >
                      Preview
                    </span>
                  </div>
                </Row>

                <Row label="Highlight opacity" description="Intensity of the selection highlight.">
                  <div className="w-44">
                    <Slider value={s.selectionOpacity ?? 14} min={8} max={45} step={1} unit="%" onChange={(v) => set({ selectionOpacity: v })} />
                  </div>
                </Row>

                <Row label="Highlight corners" description="Corner rounding for multi-block selections.">
                  <SegmentedControl
                    aria-label="Highlight corner radius"
                    size="xs"
                    value={s.selectionRadius ?? "md"}
                    onChange={(v) => set({ selectionRadius: v as Settings["selectionRadius"] })}
                  >
                    <SegmentedControl.Option value="none">Sharp</SegmentedControl.Option>
                    <SegmentedControl.Option value="md">Soft</SegmentedControl.Option>
                    <SegmentedControl.Option value="lg">Round</SegmentedControl.Option>
                  </SegmentedControl>
                </Row>

                <Row label="Default note icon" description="Pick a preset or enter any emoji, symbol, or image URL." stack>
                  <div className="flex flex-wrap gap-1">
                    {NOTE_ICONS.map((o) => (
                      <button
                        key={o.id}
                        type="button"
                        title={o.label}
                        onClick={() => set({ noteIcon: o.id })}
                        className={cn(
                          "flex h-7 w-7 items-center justify-center rounded-md border transition-colors",
                          s.noteIcon === o.id
                            ? "border-[var(--noto-border-strong)] bg-[var(--noto-active)] text-[var(--noto-text)]"
                            : "border-transparent text-[var(--noto-text-secondary)] hover:bg-[var(--noto-hover)]",
                        )}
                      >
                        <NoteIcon id={o.id} className="h-3.5 w-3.5" />
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-2 pt-1">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border noto-border bg-[var(--noto-hover)] text-[var(--noto-text)]">
                      <NoteIcon id={s.noteIcon} className="h-3.5 w-3.5" />
                    </span>
                    <div className="flex-1">
                      <input
                        value={customIconInput}
                        onChange={(e) => setCustomIconInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && customIconInput.trim()) {
                            const raw = customIconInput.trim();
                            const val = normalizeCustomIcon(raw);
                            set({ noteIcon: val });
                            setCustomIconInput("");
                          }
                        }}
                        placeholder="Custom emoji, symbol (✦, ⌘), or image URL…"
                        aria-label="Custom default note icon"
                        className="h-7 w-full min-w-0 rounded-md bg-[var(--noto-hover)] px-2.5 text-[11.5px] text-[var(--noto-text)] outline-none ring-1 ring-transparent transition-colors placeholder:text-[11.5px] placeholder:text-[var(--noto-text-tertiary)] focus:ring-[var(--noto-border-strong)]"
                      />
                    </div>
                    <Button
                      color="secondary"
                      variant="soft"
                      size="sm"
                      pill={false}
                      disabled={!customIconInput.trim()}
                      onClick={() => {
                        const raw = customIconInput.trim();
                        if (!raw) return;
                        const val = normalizeCustomIcon(raw);
                        set({ noteIcon: val });
                        setCustomIconInput("");
                      }}
                    >
                      Apply
                    </Button>
                    <Button
                      color="secondary"
                      variant="ghost"
                      size="sm"
                      pill={false}
                      onClick={() => iconFileRef.current?.click()}
                    >
                      <UploadDocuments className="h-3.5 w-3.5" /> Image
                    </Button>
                    <input
                      ref={iconFileRef}
                      type="file"
                      accept="image/png,image/jpeg,image/svg+xml,image/webp,image/gif"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (!f) return;
                        const r = new FileReader();
                        r.onload = () => {
                          if (typeof r.result === "string") set({ noteIcon: r.result });
                        };
                        r.readAsDataURL(f);
                        e.target.value = "";
                      }}
                    />
                  </div>
                </Row>

                <Row
                  label="Show note icons in sidebar"
                  description="Display each note’s icon next to its title in the sidebar, just like in tabs."
                >
                  <Switch
                    checked={s.iconPlacement === "sidebar" || s.iconPlacement === "both"}
                    onCheckedChange={(on) =>
                      set({
                        iconPlacement: on
                          ? s.iconPlacement === "sidebar" ? "sidebar" : "both"
                          : "tabs",
                      })
                    }
                  />
                </Row>

                <Row label="Fallback link icon" description="Shown when a website favicon can't be loaded." stack>
                  <div className="flex flex-wrap gap-1">
                    {LINK_ICONS.map((o) => (
                      <button
                        key={o.id}
                        type="button"
                        title={o.label}
                        onClick={() => set({ linkIcon: o.id })}
                        className={cn(
                          "flex h-7 w-7 items-center justify-center rounded-md border transition-colors",
                          (s.linkIcon || "star-four") === o.id
                            ? "border-[var(--noto-border-strong)] bg-[var(--noto-active)] text-[var(--noto-text)]"
                            : "border-transparent text-[var(--noto-text-secondary)] hover:bg-[var(--noto-hover)]",
                        )}
                      >
                        <LinkFallbackIcon id={o.id} className="h-3.5 w-3.5" />
                      </button>
                    ))}
                  </div>
                </Row>
              </div>
            )}

            {section === "Editor" && (
              <div>
                <Row label="Auto-save" description="Automatically save changes to Google Drive as you write. Turn off to save manually with the toolbar bookmark or ⌘S.">
                  <Switch checked={s.autoSave ?? true} onCheckedChange={(v) => set({ autoSave: v })} />
                </Row>

                <Row label="Smart URL handling" description="What happens when you paste a bare URL.">
                  <div className="w-52">
                    <Select
                      size="sm"
                      value={s.smartUrl}
                      options={[
                        { value: "ask", label: "Ask every time" },
                        { value: "mention", label: "Convert to mention" },
                        { value: "bookmark", label: "Convert to bookmark" },
                        { value: "link", label: "Keep as link" },
                        { value: "plain", label: "Keep as plain URL" },
                        { value: "off", label: "Off" },
                      ]}
                      onChange={(opt) => set({ smartUrl: opt.value as SmartUrlMode })}
                    />
                  </div>
                </Row>

                <Row label="Bullet point icon" description="Marker used for bulleted lists across your notes." stack>
                  <div className="flex flex-wrap items-center gap-1">
                    {(Object.keys(BULLET_GLYPHS) as BulletStyle[]).map((style) => {
                      const active = (s.bulletStyle ?? "dot") === style;
                      const isCompact = style === "heart" || style === "diamond" || style === "ring";
                      return (
                        <button
                          key={style}
                          type="button"
                          title={style[0].toUpperCase() + style.slice(1)}
                          aria-label={`Bullet style: ${style}`}
                          aria-pressed={active}
                          onClick={() => set({ bulletStyle: style })}
                          className={cn(
                            "flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border transition-colors",
                            isCompact ? (style === "ring" ? "text-[10px]" : "text-[10.5px]") : "text-[13px]",
                            active
                              ? "border-[var(--noto-border-strong)] bg-[var(--noto-active)] text-[var(--noto-text)]"
                              : "border-transparent text-[var(--noto-text-secondary)] hover:bg-[var(--noto-hover)] hover:text-[var(--noto-text)]",
                          )}
                        >
                          {BULLET_GLYPHS[style][0]}
                        </button>
                      );
                    })}
                    <input
                      value={customBulletInput}
                      onChange={(e) => setCustomBulletInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && customBulletInput.trim()) {
                          set({ bulletStyle: Array.from(customBulletInput.trim())[0] });
                          setCustomBulletInput("");
                        }
                      }}
                      placeholder="Emoji…"
                      aria-label="Custom bullet emoji"
                      className="ml-1 h-7 w-20 rounded-full bg-[var(--noto-hover)] px-2.5 text-center text-[11px] text-[var(--noto-text)] outline-none placeholder:text-[11px] placeholder:text-[var(--noto-text-tertiary)]"
                    />
                    {customBulletInput.trim() && (
                      <Button
                        color="secondary"
                        variant="soft"
                        size="xs"
                        pill
                        onClick={() => {
                          set({ bulletStyle: Array.from(customBulletInput.trim())[0] });
                          setCustomBulletInput("");
                        }}
                      >
                        Set
                      </Button>
                    )}
                  </div>
                </Row>

                <Row label="Bullet spacing" description="Gap between the bullet marker and list text.">
                  <div className="flex items-center gap-2.5">
                    <span className="w-8 text-right font-mono text-[11.5px] tabular-nums text-[var(--noto-text-secondary)]">
                      {s.bulletGap ?? 12}px
                    </span>
                    <div className="w-[140px]">
                      <Slider
                        min={4}
                        max={24}
                        step={2}
                        value={s.bulletGap ?? 12}
                        onChange={(v) => set({ bulletGap: v })}
                        aria-label="Bullet spacing"
                      />
                    </div>
                  </div>
                </Row>

                <Row label="Show “Add block” button" description="Display + Add block at the bottom of each note.">
                  <Switch checked={s.showAddBlock} onCheckedChange={(v) => set({ showAddBlock: v })} />
                </Row>

                <Row label="Spell checking" description="Highlight misspelled words using macOS spell check.">
                  <Switch checked={s.spellcheck} onCheckedChange={(v) => set({ spellcheck: v })} />
                </Row>

                <Row label="Code line numbers" description="Show line numbers in the gutter of code blocks.">
                  <Switch checked={s.showLineNumbers} onCheckedChange={(v) => set({ showLineNumbers: v })} />
                </Row>
              </div>
            )}

            {section === "Organize" && (
              <div>
                <Row label="Favorite notes" description="Where favorited notes appear in the sidebar.">
                  <SegmentedControl
                    aria-label="Favorite notes position"
                    size="xs"
                    value={s.favPosition}
                    onChange={(v) => set({ favPosition: v as Settings["favPosition"] })}
                  >
                    <SegmentedControl.Option value="keep">In place</SegmentedControl.Option>
                    <SegmentedControl.Option value="top">Top</SegmentedControl.Option>
                    <SegmentedControl.Option value="bottom">Bottom</SegmentedControl.Option>
                  </SegmentedControl>
                </Row>

                <Row label="Pinned notes" description="Where pinned notes cluster in the sidebar.">
                  <SegmentedControl
                    aria-label="Pinned notes position"
                    size="xs"
                    value={s.pinPosition}
                    onChange={(v) => set({ pinPosition: v as Settings["pinPosition"] })}
                  >
                    <SegmentedControl.Option value="top">Top</SegmentedControl.Option>
                    <SegmentedControl.Option value="bottom">Bottom</SegmentedControl.Option>
                  </SegmentedControl>
                </Row>

                <Row label="Search top option" description="Choose what appears first in the Search panel (⌘K) when empty.">
                  <div className="w-[210px] shrink-0">
                    <Select
                      size="sm"
                      value={s.searchPrimaryNoteId || "__empty__"}
                      onChange={(opt) => set({ searchPrimaryNoteId: opt.value === "__empty__" ? "" : opt.value })}
                      options={[
                        { value: "__empty__", label: "Empty note (New note)" },
                        ...(p.notes ?? []).map((n) => ({
                          value: n.id,
                          label: n.title.trim() || "Untitled",
                        })),
                      ]}
                    />
                  </div>
                </Row>

                <Row label="Tag display" description="Show custom tags as a vertical list or overlapping avatars in the sidebar.">
                  <div className="w-[150px]">
                    <Select
                      size="sm"
                      value={s.tagDisplay ?? "avatars"}
                      onChange={(opt) => p.onChange({ tagDisplay: opt.value as "list" | "avatars" })}
                      options={[
                        { value: "list", label: "List" },
                        { value: "avatars", label: "Avatars" },
                      ]}
                    />
                  </div>
                </Row>

                <Row label="Custom tags" description="Each tag becomes a sidebar filter. Deleting a tag keeps its notes." stack>
                  <div className="flex items-center gap-2">
                    <div className="flex-1">
                      <Input
                        value={newTagName}
                        onChange={(e) => setNewTagName(e.target.value)}
                        onKeyDown={(e) => { if (e.key === "Enter") createTag(); }}
                        placeholder={`New tag name… (${shortcutKeys("new-tag").replace(/([⌘⌥⇧⌃])\s+/g, "$1")})`}
                        maxLength={40}
                        size="sm"
                      />
                    </div>
                    <Button color="secondary" variant="soft" size="sm" pill={false} onClick={createTag}>
                      <Plus className="h-3.5 w-3.5" /> Add
                    </Button>
                  </div>
                  {p.tags.length > 0 && (
                    <div className="divide-y divide-[var(--noto-border)]">
                      {p.tags.map((t, i) => (
                        <div key={t.id} className="flex items-center gap-2 py-1.5">
                          <TagAvatar tag={t} size={22} />
                          <input
                            value={nameDrafts[t.id] ?? t.name}
                            onChange={(e) => setNameDrafts((d) => ({ ...d, [t.id]: e.target.value }))}
                            onBlur={() => commitTagName(t.id, t.name)}
                            onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
                            maxLength={40}
                            className="min-w-0 flex-1 bg-transparent text-[13px] text-[var(--noto-text)] outline-none"
                          />
                          <div className="flex shrink-0 items-center gap-0.5">
                          <Button color="secondary" variant="ghost" size="2xs" pill={false} uniform disabled={i === 0} onClick={() => p.onMoveTag(t.id, -1)} aria-label="Move up">
                            <ArrowUp className="h-3 w-3" />
                          </Button>
                          <Button color="secondary" variant="ghost" size="2xs" pill={false} uniform disabled={i === p.tags.length - 1} onClick={() => p.onMoveTag(t.id, 1)} aria-label="Move down">
                            <ArrowDown className="h-3 w-3" />
                          </Button>
                          <Menu
                            forceOpen={tagIconPickerId === t.id}
                            onOpen={() => setTagIconPickerId(t.id)}
                            onClose={() => {
                              setTagIconPickerId((cur) => (cur === t.id ? null : cur));
                              setTagIconInput("");
                              setTagNoteQuery("");
                            }}
                          >
                            <Menu.Trigger>
                              <Button
                                color="secondary"
                                variant="ghost"
                                size="2xs"
                                pill={false}
                                uniform
                                title={`Manage tag ${t.name}`}
                                aria-label={`Manage tag ${t.name}`}
                              >
                                <DotsHorizontal className="h-3.5 w-3.5" />
                              </Button>
                            </Menu.Trigger>
                            <Menu.Content side="bottom" align="end" sideOffset={6} minWidth={176}>
                              {p.onToggleNoteTag && (
                                <Menu.Sub>
                                  <Menu.SubTrigger>
                                    <span className="flex w-full items-center gap-2 text-[11.5px]">
                                      <Plus className="h-3 w-3 shrink-0 text-[var(--noto-text)]/80" />
                                      <span className="flex-1">Add / edit notes</span>
                                    </span>
                                  </Menu.SubTrigger>
                                  <Menu.SubContent minWidth={264}>
                                    {(() => {
                                      const allNotes = p.notes ?? [];
                                      const assignedCount = allNotes.reduce((acc, n) => acc + ((n.tags ?? []).includes(t.id) ? 1 : 0), 0);
                                      const q = tagNoteQuery.trim().toLowerCase();
                                      const filteredNotes = [...allNotes]
                                        .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
                                        .filter((n) => !q || (n.title.trim() || "Untitled").toLowerCase().includes(q));
                                      return (
                                        <div
                                          className="flex w-[256px] flex-col gap-2 p-1.5"
                                          onKeyDown={(e) => e.stopPropagation()}
                                        >
                                          <div className="flex items-center justify-between px-1">
                                            <span className="truncate text-[12px] font-medium text-[var(--noto-text)]">
                                              {t.name}
                                            </span>
                                            <span className="shrink-0 font-mono text-[10.5px] text-[var(--noto-text-tertiary)]">
                                              {assignedCount} selected
                                            </span>
                                          </div>
                                          <Input
                                            size="sm"
                                            variant="soft"
                                            value={tagNoteQuery}
                                            onChange={(e) => setTagNoteQuery(e.target.value)}
                                            onKeyDown={(e) => e.stopPropagation()}
                                            onPointerDown={(e) => e.stopPropagation()}
                                            placeholder="Search notes..."
                                            aria-label="Search notes"
                                            startAdornment={<Search className="h-3.5 w-3.5 text-[var(--noto-text-tertiary)]" />}
                                            autoFocus
                                          />
                                          <div className="max-h-[240px] space-y-0.5 overflow-y-auto pr-0.5">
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
                                                    onClick={() => p.onToggleNoteTag?.(n.id, t.id)}
                                                    className={cn(
                                                      "flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left text-[12.5px] transition-colors",
                                                      has
                                                        ? "bg-[var(--noto-active)] text-[var(--noto-text)]"
                                                        : "text-[var(--noto-text)]/85 hover:bg-[var(--noto-hover)] hover:text-[var(--noto-text)]",
                                                    )}
                                                  >
                                                    <span
                                                      className={cn(
                                                        "flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors",
                                                        has
                                                          ? "border-[var(--noto-text)] bg-[var(--noto-text)] text-[var(--noto-canvas)]"
                                                          : "border-[var(--noto-border-strong)] bg-transparent",
                                                      )}
                                                    >
                                                      {has && <Check className="h-3 w-3" />}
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
                                      );
                                    })()}
                                  </Menu.SubContent>
                                </Menu.Sub>
                              )}
                              <Menu.Sub>
                                <Menu.SubTrigger>
                                  <span className="flex w-full items-center gap-2 text-[11.5px]">
                                    <TagAvatar tag={t} size={16} />
                                    <span className="flex-1">Icon &amp; color</span>
                                  </span>
                                </Menu.SubTrigger>
                                <Menu.SubContent minWidth={252}>
                                  <TagAvatarCustomizer
                                    tag={t}
                                    onUpdate={(changes) => {
                                      if (p.onUpdateTag) p.onUpdateTag(t.id, changes);
                                      else if (changes.icon) p.onSetTagIcon(t.id, changes.icon);
                                    }}
                                    onDone={() => {
                                      setTagIconPickerId(null);
                                      setTagIconInput("");
                                    }}
                                  />
                                </Menu.SubContent>
                              </Menu.Sub>
                            </Menu.Content>
                          </Menu>
                          <Button
                            color="danger"
                            variant="ghost"
                            size="2xs"
                            pill={false}
                            uniform
                            onClick={() => {
                              const undo = p.onDeleteTag(t.id);
                              toast("Deleted tag", { action: { label: "Undo", onClick: undo } });
                            }}
                            aria-label="Delete tag"
                          >
                            <Trash className="h-3 w-3" />
                          </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </Row>
              </div>
            )}

            {section === "Keyboard" && (
              <div className="divide-y divide-[var(--noto-border)]">
                {desktop && <>
                <Row label="Quick access shortcut" description="Open search from anywhere, even when Noteworthy is hidden.">
                  <Switch
                    checked={s.globalShortcutEnabled}
                    onCheckedChange={(v) => {
                      void p.onApplyShortcut(v ? s.globalShortcut : "").then(() => {
                        p.onChange({ globalShortcutEnabled: v });
                      }).catch((err) => toast.error(`Could not change the global shortcut: ${String(err)}`));
                    }}
                  />
                </Row>

                <Row
                  label="Global hotkey"
                  description={recording ? "Press the new shortcut… (Esc to cancel)" :
                    s.globalShortcutEnabled && p.effectiveShortcut && p.effectiveShortcut !== s.globalShortcut
                      ? `${formatAccel(s.globalShortcut)} is in use. Quick search is using ${formatAccel(p.effectiveShortcut)}.`
                      : "System-wide key combination."}
                >
                  <div className="flex items-center gap-2">
                    <kbd className="rounded-md border noto-border px-2 py-0.5 text-[11px] font-medium text-[var(--noto-text)]">
                      {recording ? "Press keys…" : displayedShortcut}
                    </kbd>
                    <Button color="secondary" variant="soft" size="xs" pill={false} onClick={() => setRecording((r) => !r)}>
                      {recording ? "Cancel" : "Change"}
                    </Button>
                  </div>
                </Row>

                <Row
                  label="Press shortcut again to close"
                  description="Toggle quick search closed when pressing the global hotkey while it's already open."
                >
                  <Switch
                    checked={s.globalShortcutToggle ?? true}
                    disabled={!s.globalShortcutEnabled}
                    onCheckedChange={(v) => p.onChange({ globalShortcutToggle: v })}
                  />
                </Row>

                </>}

                {SHORTCUTS.filter((key) => desktop || !desktopShortcutIds.has(key.id)).map((k) => (
                  <div key={k.id} className="flex items-center justify-between gap-4 py-2">
                    <div className="min-w-0">
                      <span className="text-[12.5px] font-medium text-[var(--noto-text)]">{k.label}</span>
                      <span className="ml-2 text-[11.5px] text-[var(--noto-text-secondary)]">{k.action}</span>
                    </div>
                    <kbd className="shrink-0 rounded-md bg-[var(--noto-hover)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--noto-text)]">
                      {k.id === "quick-open" ? displayedShortcut : shortcutKeys(k.id)}
                    </kbd>
                  </div>
                ))}
              </div>
            )}

            {section === "Data" && (
              <div>
                <Row label="Note locking" description="Make all notes read-only. You can unlock notes individually.">
                  {lockingAll ? (
                    <GreenProgressBar key="locking" label="Locking all notes" />
                  ) : (
                    <div key="lock-btn" className="noto-update-stage">
                      <Button
                        color="secondary"
                        variant="soft"
                        size="xs"
                        pill={false}
                        className="transition-all duration-200 ease-out active:scale-[0.97]"
                        disabled={!p.canLockAllNotes}
                        onClick={() => {
                          setLockingAll(true);
                          p.onLockAllNotes?.();
                          if (lockTimerRef.current) clearTimeout(lockTimerRef.current);
                          lockTimerRef.current = setTimeout(() => setLockingAll(false), 750);
                        }}
                      >
                        Lock all notes
                      </Button>
                    </div>
                  )}
                </Row>
                <Row
                  label="Google Drive Sync"
                  description={
                    p.online === false ? "Offline. Changes are saved on this device."
                      : p.googleReconnect ? "Reconnect to send your saved changes to Google Drive."
                      : p.googleAuth?.accessToken
                        ? `Signed in as ${p.googleAuth.email}${p.syncError ? ` · ${p.syncError}` : p.lastSyncedAt ? ` · Last synced ${formatLastSynced(p.lastSyncedAt)}` : ""}`
                        : desktop ? "Sign in with Google to access your notes."
                          : p.googleConfigured ? "Connect Google Drive to sync notes across your devices."
                            : "Google Drive sync is unavailable on this deployment. Your notes are saved on this device."
                  }
                >
                  <div className="flex flex-wrap items-center justify-end gap-1.5">
                    {p.googleAuth?.accessToken && p.onSyncNow && (
                      p.syncStatus === "syncing" ? (
                        <GreenProgressBar key="syncing" label="Syncing Google Drive" compact />
                      ) : (
                        <div key="sync-btn" className="noto-update-stage">
                          <Button
                            color="secondary"
                            variant="soft"
                            size="xs"
                            pill={false}
                            className="transition-all duration-200 ease-out active:scale-[0.97]"
                            onClick={p.onSyncNow}
                          >
                            Sync now
                          </Button>
                        </div>
                      )
                    )}
                    {p.onSignInGoogle && (!p.googleAuth?.accessToken || p.googleReconnect) && (
                      connecting ? (
                        <GreenProgressBar key="connecting" label="Connecting to Google Drive" />
                      ) : (
                        <div key="connect-btn" className="noto-update-stage">
                          <Button color="secondary" variant="soft" size="xs" pill={false}
                            className="transition-all duration-200 ease-out active:scale-[0.97]"
                            disabled={p.syncStatus === "syncing" || !p.googleConfigured || p.online === false}
                            onClick={() => {
                              setConnecting(true);
                              void p.onSignInGoogle!().catch((error: unknown) => {
                                toast.error(error instanceof Error ? error.message : "Could not connect Google Drive.");
                              }).finally(() => setConnecting(false));
                            }}
                          >
                            {p.googleReconnect ? "Reconnect" : "Connect Google Drive"}
                          </Button>
                        </div>
                      )
                    )}
                    {p.onSignOutGoogle && (
                      <Button color="secondary" variant="soft" size="xs" pill={false}
                        disabled={!desktop && (connecting || p.syncStatus === "syncing")}
                        onClick={() => { p.onSignOutGoogle?.(); if (desktop) p.onClose(); }}>
                        {desktop ? (p.googleAuth?.accessToken ? "Sign out" : "Sign in") : "Disconnect"}
                      </Button>
                    )}
                  </div>
                </Row>

                {p.onChooseDataDir && (
                  <Row
                    label="Data folder"
                    description={p.dataDir || "Default system folder"}
                  >
                    <div className="flex items-center gap-1.5">
                      <Button color="secondary" variant="soft" size="xs" pill={false} onClick={p.onChooseDataDir}>
                        Choose folder
                      </Button>
                      {p.onResetDataDir && (
                        <Button color="secondary" variant="soft" size="xs" pill={false} onClick={p.onResetDataDir}>
                          Reset
                        </Button>
                      )}
                    </div>
                  </Row>
                )}

                <Row label="Export current note" description="Save the active note as Markdown (.md).">
                  <Button color="secondary" variant="soft" size="xs" pill={false} onClick={p.onExportMd}>
                    <DownloadSimple className="h-3.5 w-3.5" /> Export .md
                  </Button>
                </Row>

                <Row label="Backup library" description="Export all notes, tags, and settings to JSON.">
                  <Button color="secondary" variant="soft" size="xs" pill={false} onClick={p.onExportJson}>
                    <DownloadSimple className="h-3.5 w-3.5" /> Backup JSON
                  </Button>
                </Row>

                <Row label="Import backup" description="Restore notes from a Noteworthy JSON backup.">
                  <Button color="secondary" variant="soft" size="xs" pill={false} onClick={() => fileRef.current?.click()}>
                    <UploadDocuments className="h-3.5 w-3.5" /> Import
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
                  description={p.emptyCount > 0 ? `${p.emptyCount} empty untitled notes found.` : "No empty notes to clean up."}
                >
                  <Button color="secondary" variant="soft" size="xs" pill={false} disabled={p.emptyCount === 0} onClick={p.onDeleteEmptyNotes}>
                    <Trash className="h-3.5 w-3.5" /> Clean{p.emptyCount > 0 ? ` (${p.emptyCount})` : ""}
                  </Button>
                </Row>

                <Row label="Reset all local data" description="Permanently delete local cached notes and restore defaults." danger>
                  <Button color="danger" variant="soft" size="xs" pill={false} onClick={p.onReset}>
                    Reset
                  </Button>
                </Row>
              </div>
            )}

            {section === "About" && (
              <div>
                <Row label={desktop ? "Desktop app version" : "Noteworthy Web"} description={desktop ? "Markdown notes for macOS." : "Markdown notes with offline access."}>
                  {desktop && <span className="font-mono text-xs text-[var(--noto-text-secondary)]">{appVersion ?? "…"}</span>}
                </Row>
                {p.updater && (
                  <Row
                    label="Software updates"
                    description={
                      p.updater.status === "available"
                        ? `Version ${p.updater.version} is ready to install.`
                        : p.updater.status === "downloading"
                          ? `Downloading update${p.updater.progress !== null ? ` (${p.updater.progress}%)` : "…"}`
                          : p.updater.status === "up-to-date"
                            ? "You are on the latest version."
                            : p.updater.status === "error"
                              ? p.updater.error || "Update check failed."
                              : "Check for newer app updates."
                    }
                  >
                    {p.updater.status === "available" ? (
                      <div key="available" className="inline-flex items-center justify-end">
                        <Button
                          color="primary"
                          variant="solid"
                          size="xs"
                          pill={false}
                          onClick={() => { void p.updater?.installNow(); }}
                        >
                          Install v{p.updater.version} & relaunch
                        </Button>
                      </div>
                    ) : p.updater.status === "downloading" ? (
                      <GreenProgressBar
                        key="downloading"
                        label="Downloading update"
                        progress={p.updater.progress ?? 0}
                        showPercent
                      />
                    ) : (
                      <div key="check" className="inline-flex items-center justify-end gap-2">
                        {p.updater.status === "checking" && (
                          <Loader className="h-3.5 w-3.5 animate-spin text-[var(--noto-text-secondary)]" />
                        )}
                        <Button
                          color="secondary"
                          variant="soft"
                          size="xs"
                          pill={false}
                          disabled={p.updater.status === "checking"}
                          onClick={() => { void p.updater?.checkNow(false); }}
                        >
                          Check for updates
                        </Button>
                      </div>
                    )}
                  </Row>
                )}
                <Row label="Storage" description={desktop ? "Google Drive stores your saved notes." : "Notes are saved in this browser. Connect Google Drive in Data to sync across devices."}>
                  <span className="text-xs text-[var(--noto-text-secondary)]">{desktop ? "Google Drive" : "On this device"}</span>
                </Row>
              </div>
            )}
          </div>
        </SettingsSearchCtx.Provider>
      </div>
    </div>
  );
}
