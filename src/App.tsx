import { useCallback, useEffect, useMemo, useState } from "react";
import { Plus, Search, Settings as SettingsIcon, ExternalLink, Copy, Type } from "lucide-react";
import { HiSquares2X2 } from "react-icons/hi2";
import { Toaster, toast } from "sonner";
import { useStore } from "@/lib/store";
import { blocksToMarkdown, isJunkNote } from "@/lib/blocks";
import { tabIconId } from "@/lib/noteIcons";
import { isTauri, openExternal } from "@/lib/utils";
import { FONTS, ensureFontLoaded } from "@/lib/fonts";
import { Editor } from "@/components/Editor";
import { QuickSearch } from "@/components/QuickSearch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Sidebar } from "@/components/Sidebar";
import { Tabs } from "@/components/Tabs";
import { SearchPalette } from "@/components/SearchPalette";
import { SettingsDialog } from "@/components/SettingsDialog";
import { Button } from "@/components/ui/button";

export default function App() {
  const store = useStore();
  const { activeNote, settings } = store;
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarWidth, setSidebarWidth] = useState(264);
  const [palette, setPalette] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [isQuick, setIsQuick] = useState(false);
  useEffect(() => {
    if (!isTauri()) return;
    (async () => {
      try {
        const { getCurrentWindow } = await import("@tauri-apps/api/window");
        setIsQuick(getCurrentWindow().label === "quick");
      } catch {
        /* noop */
      }
    })();
  }, []);
  const [linkMenu, setLinkMenu] = useState<{ x: number; y: number; url: string; text: string } | null>(null);

  // Apply theme + font globally.
  useEffect(() => {
    document.documentElement.dataset.theme = settings.theme;
  }, [settings.theme]);

  // Follow macOS light/dark when appearance is "system".
  const [systemDark, setSystemDark] = useState(
    () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-color-scheme: dark)").matches,
  );
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const fn = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener("change", fn);
    return () => mq.removeEventListener("change", fn);
  }, []);

  // Resolve Light/Dark/System mode into the single active theme id.
  useEffect(() => {
    const resolved =
      settings.appearance === "dark" ? settings.darkTheme
      : settings.appearance === "light" ? settings.lightTheme
      : systemDark ? settings.darkTheme : settings.lightTheme;
    if (resolved && resolved !== settings.theme) store.setSettings({ theme: resolved });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.appearance, settings.lightTheme, settings.darkTheme, systemDark]);
  useEffect(() => {
    document.documentElement.style.fontSize = `${settings.uiScale}px`;
  }, [settings.uiScale]);
  useEffect(() => {
    ensureFontLoaded(settings.font);
    const f = FONTS.find((x) => x.name === settings.font);
    if (f) document.body.style.fontFamily = f.stack;
  }, [settings.font]);

  // Open rendered links (bookmark pills, inline previews) in the browser.
  // Target=_blank alone won't leave the Tauri webview, so intercept centrally.
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const a = (e.target as HTMLElement | null)?.closest?.("a[href]");
      if (!a) return;
      const href = a.getAttribute("href");
      if (!href || href.startsWith("#")) return;
      e.preventDefault();
      void openExternal(href);
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);

  // Secondary-click on any rendered link: copy actions, Google search, open.
  useEffect(() => {
    const onCtx = (e: MouseEvent) => {
      const t = e.target as HTMLElement | null;
      const tagged = t?.closest?.("[data-link-url]") as HTMLElement | null;
      const anchor = t?.closest?.("a[href]") as HTMLAnchorElement | null;
      const raw = tagged?.dataset.linkUrl || anchor?.getAttribute("href") || "";
      if (!/^https?:\/\//i.test(raw)) return;
      e.preventDefault();
      const label =
        tagged?.dataset.linkText || anchor?.textContent || raw;
      setLinkMenu({ x: e.clientX, y: e.clientY, url: raw, text: label.trim().slice(0, 120) || raw });
    };
    const dismiss = () => setLinkMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") dismiss();
    };
    document.addEventListener("contextmenu", onCtx);
    document.addEventListener("click", dismiss);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("contextmenu", onCtx);
      document.removeEventListener("click", dismiss);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  const copyLinkText = async (label: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(`${label} copied`);
    } catch {
      toast.error("Copy failed");
    }
    setLinkMenu(null);
  };

  // Global quick-open: (re)register the system-wide shortcut in the shell.
  useEffect(() => {
    if (!isTauri()) return;
    (async () => {
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        await invoke("set_global_shortcut", {
          accelerator: settings.globalShortcutEnabled ? settings.globalShortcut : "",
        });
      } catch { /* browser dev: no shell */ }
    })();
  }, [settings.globalShortcut, settings.globalShortcutEnabled]);

  // The shell emits this when the global shortcut fires (even from another app).
  useEffect(() => {
    if (!isTauri()) return;
    let unlisten: (() => void) | undefined;
    (async () => {
      try {
        const { listen } = await import("@tauri-apps/api/event");
        unlisten = await listen("noto:quick-open", () => setPalette(true));
      } catch { /* noop */ }
    })();
    return () => unlisten?.();
  }, []);

  const openNote = useCallback((id: string) => {
    store.patch((p) => ({
      ...p,
      openTabs: p.openTabs.includes(id) ? p.openTabs : [...p.openTabs, id],
      activeId: id,
    }));
  }, [store]);

  const closeTab = useCallback((id: string) => {
    store.patch((p) => {
      const openTabs = p.openTabs.filter((t) => t !== id);
      return { ...p, openTabs, activeId: p.activeId === id ? (openTabs[openTabs.length - 1] ?? null) : p.activeId };
    });
  }, [store]);

  const [autoFocusTitleId, setAutoFocusTitleId] = useState<string | null>(null);

  const newNote = useCallback(() => {
    const id = store.createNote();
    setAutoFocusTitleId(id);
    return id;
  }, [store]);

  const createTitledNote = useCallback((title: string) => {
    const id = store.createNote();
    const t = title.trim();
    if (t) store.updateBlocks(id, t, blocksToMarkdown(t, [], false));
    return id;
  }, [store]);

  // Actions handed off from the floating quick window (main was hidden).
  useEffect(() => {
    if (!isTauri()) return;
    let unlisten: (() => void) | undefined;
    (async () => {
      try {
        const { listen } = await import("@tauri-apps/api/event");
        unlisten = await listen("noto:quick-action", (e) => {
          const p = e.payload as { action: string; id?: string | null; title?: string | null };
          if (p.action === "open" && p.id) openNote(p.id);
          else if (p.action === "create") createTitledNote(p.title ?? "");
        });
      } catch {
        /* noop */
      }
    })();
    return () => unlisten?.();
  }, [openNote, createTitledNote]);

  const deleteNote = useCallback((id: string) => {
    const note = store.notes.find((n) => n.id === id);
    store.removeNote(id);
    toast(`Deleted “${note?.title || "Untitled"}”`, {
      action: { label: "Undo", onClick: () => {
        // Best-effort undo: re-insert from the toast closure snapshot.
        if (note) store.patch((p) => ({
          ...p,
          notes: [{ ...note, blocks: undefined as never, body: blocksToMarkdown(note.title, note.blocks, false) }, ...p.notes],
          openTabs: [...p.openTabs, note.id],
          activeId: note.id,
        }));
      } },
    });
  }, [store]);

  // Global macOS shortcuts.
  useEffect(() => {
    if (isQuick) return;
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      // Interface zoom (browser-style, works everywhere including inputs).
      if (mod && !e.shiftKey && !e.altKey && (e.key === "=" || e.key === "+")) {
        e.preventDefault();
        store.setSettings({ uiScale: Math.min(18, settings.uiScale + 1) });
        return;
      }
      if (mod && !e.shiftKey && !e.altKey && (e.key === "-" || e.key === "_")) {
        e.preventDefault();
        store.setSettings({ uiScale: Math.max(13, settings.uiScale - 1) });
        return;
      }
      if (mod && !e.shiftKey && !e.altKey && e.key === "0") {
        e.preventDefault();
        store.setSettings({ uiScale: 16 });
        return;
      }
      if (mod && e.key.toLowerCase() === "k" && !e.shiftKey) { e.preventDefault(); setPalette((v) => !v); }
      else if (mod && e.key.toLowerCase() === "n") { e.preventDefault(); newNote(); }
      else if (mod && e.key === "\\") { e.preventDefault(); setSidebarOpen((v) => !v); }
      else if (mod && e.key === ",") { e.preventDefault(); setSettingsOpen(true); }
      else if (mod && e.key === "Backspace" && !e.shiftKey) {
        // Delete note — but never while editing text (word-delete lives there).
        const t = e.target as HTMLElement | null;
        const editing = !!t?.closest?.("input, textarea, select, [contenteditable='true']");
        if (!editing && store.activeId) {
          e.preventDefault();
          deleteNote(store.activeId);
        }
      }
      else if (mod && e.key.toLowerCase() === "w") {
        if (store.activeId) { e.preventDefault(); closeTab(store.activeId); }
      } else if (e.ctrlKey && e.key === "Tab") {
        e.preventDefault();
        const tabs = store.openTabs;
        const i = tabs.indexOf(store.activeId ?? "");
        const next = tabs[(i + (e.shiftKey ? -1 : 1) + tabs.length) % tabs.length];
        if (next) openNote(next);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [newNote, deleteNote, closeTab, openNote, store.activeId, store.openTabs, isQuick, settings.uiScale]);

  const tabs = useMemo(
    () => store.openTabs
      .map((id) => store.notes.find((n) => n.id === id))
      .filter((n): n is NonNullable<typeof n> => !!n)
      .map((n) => ({ id: n.id, title: n.title, icon: tabIconId(n.icon, settings.noteIcon, settings.iconPlacement) })),
    [store.openTabs, store.notes, settings.noteIcon, settings.iconPlacement],
  );

  const exportMd = useCallback(() => {
    if (!activeNote) return;
    const md = blocksToMarkdown(activeNote.title || "Untitled", activeNote.blocks);
    const blob = new Blob([md], { type: "text/markdown" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${activeNote.title || "untitled"}.md`;
    a.click();
    URL.revokeObjectURL(a.href);
    toast.success("Exported as Markdown");
  }, [activeNote]);

  const exportJson = useCallback(() => {
    const raw = localStorage.getItem("noto.v1") ?? "{}";
    const blob = new Blob([raw], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "noto-backup.json";
    a.click();
    URL.revokeObjectURL(a.href);
    toast.success("Backup downloaded");
  }, []);

  const importJson = useCallback((text: string) => {
    try {
      const data = JSON.parse(text);
      if (!Array.isArray(data.notes)) throw new Error("bad backup");
      localStorage.setItem("noto.v1", text);
      window.location.reload();
    } catch {
      toast.error("That file is not a valid Noto backup");
    }
  }, []);

  const resetAll = useCallback(() => {
    if (window.confirm("Delete ALL local notes and settings? This cannot be undone.")) {
      localStorage.removeItem("noto.v1");
      window.location.reload();
    }
  }, []);

  // Cleanup job: notes with no real title and no real content.
  const emptyNotes = useMemo(
    () => store.notes.filter((n) => isJunkNote(n.title, blocksToMarkdown(n.title, n.blocks, false))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [store.notes],
  );

  const deleteEmptyNotes = useCallback(() => {
    if (emptyNotes.length === 0) {
      toast.info("No empty notes found");
      return;
    }
    const ids = new Set(emptyNotes.map((n) => n.id));
    const snapshot = emptyNotes.map((n) => ({
      id: n.id, title: n.title, body: blocksToMarkdown(n.title, n.blocks, false),
      tags: n.tags, favorite: n.favorite, pinned: n.pinned, icon: n.icon, folderId: n.folderId,
      createdAt: n.createdAt, updatedAt: n.updatedAt,
    }));
    store.patch((p) => {
      const notes = p.notes.filter((n) => !ids.has(n.id));
      const openTabs = p.openTabs.filter((t) => !ids.has(t));
      return {
        ...p, notes, openTabs,
        activeId: p.activeId && ids.has(p.activeId) ? (openTabs[openTabs.length - 1] ?? null) : p.activeId,
      };
    });
    const count = snapshot.length;
    toast(`Deleted ${count} empty note${count === 1 ? "" : "s"}`, {
      action: {
        label: "Undo",
        onClick: () => store.patch((p) => {
          const have = new Set(p.notes.map((n) => n.id));
          const restored = snapshot.filter((s) => !have.has(s.id));
          return {
            ...p,
            notes: [...restored, ...p.notes],
            openTabs: [...p.openTabs, ...restored.map((s) => s.id)],
            activeId: restored[0]?.id ?? p.activeId,
          };
        }),
      },
    });
  }, [emptyNotes, store]);

  // Floating quick-search window: entirely different shell, same data.
  if (isQuick) return <QuickSearch />;

  return (
    <div className="flex h-full flex-col overflow-hidden bg-background text-foreground">
      {/* Unified titlebar: traffic lights + tabs + new-note, Notion-style.
          "deep" drag region: empty areas drag the window; buttons, tabs
          (role=tab), inputs and textareas automatically opt out. */}
      <header
        id="titlebar"
        data-tauri-drag-region
        className="flex h-9 shrink-0 select-none items-center gap-0 border-b border-border bg-background/70 pr-2"
      >
        {/* Brand zone mirrors the live sidebar width, so tabs always start at the content edge.
            Widths are fixed px (not rem) so small Interface sizes can't slide content under the traffic lights. */}
        <div
          data-tauri-drag-region
          className="flex shrink-0 select-none items-center"
          style={{ width: sidebarOpen ? sidebarWidth : 88 }}
          aria-hidden
        >
          <span data-tauri-drag-region className="w-[72px] shrink-0" />
          {sidebarOpen && (
            <span data-tauri-drag-region className="truncate text-[13px] font-semibold tracking-tight text-foreground/90">
              Noteworthy
            </span>
          )}
        </div>
        <Tabs
          tabs={tabs}
          activeId={store.activeId}
          onSelect={openNote}
          onClose={closeTab}
          onCloseOthers={(id) => store.patch((p) => ({ ...p, openTabs: p.openTabs.includes(id) ? [id] : p.openTabs, activeId: id }))}
          onCloseRight={(id) => store.patch((p) => {
            const i = p.openTabs.indexOf(id);
            const openTabs = i >= 0 ? p.openTabs.slice(0, i + 1) : p.openTabs;
            return { ...p, openTabs, activeId: id };
          })}
          onCloseAll={() => store.patch((p) => ({ ...p, openTabs: [], activeId: null }))}
          onNew={newNote}
        />
        {/* Unified add: opens search with "New page" first (Notion-style).
            ⌘N still creates instantly; ⌘K opens the same palette. */}
        <Tooltip><TooltipTrigger asChild>
          <Button variant="ghost" size="icon" className="ml-1 h-6 w-6 shrink-0" onClick={() => setPalette(true)} aria-label="Add note">
            <Plus className="h-4 w-4" />
          </Button>
        </TooltipTrigger><TooltipContent side="bottom">New / open note (⌘ K)</TooltipContent></Tooltip>
      </header>
      <div className="flex min-h-0 flex-1">
      {/* Width-animated shell so collapse/expand glides instead of snapping. */}
      <div
        className="h-full shrink-0 overflow-hidden transition-[width] duration-200 ease-out"
        style={{ width: sidebarOpen ? sidebarWidth : 48 }}
      >
      {sidebarOpen && (
        <Sidebar
          notes={store.notes}
          activeId={store.activeId}
          collapsed={false}
          onToggle={() => setSidebarOpen(false)}
          onOpen={openNote}
          onNew={newNote}
          onDelete={deleteNote}
          onFavorite={store.toggleFavorite}
          onSearch={() => setPalette(true)}
          onSettings={() => setSettingsOpen(true)}
          width={sidebarWidth}
          onWidth={setSidebarWidth}
          density={settings.sidebarDensity}
          noteIconDefault={settings.noteIcon}
          iconPlacement={settings.iconPlacement}
          favIconId={settings.favIcon}
          onSetIcon={store.setNoteIcon}
          onSetDefaultIcon={(icon) => store.setSettings({ noteIcon: icon })}
          tags={store.tags}
          pinPosition={settings.pinPosition}
          favPosition={settings.favPosition}
          onTogglePin={store.togglePin}
          onAddTag={store.addTag}
          onToggleNoteTag={store.toggleNoteTag}
        />
      )}
      {!sidebarOpen && (
        <Sidebar
          notes={store.notes} activeId={store.activeId} collapsed
          onToggle={() => setSidebarOpen(true)}
          onOpen={openNote} onNew={newNote} onDelete={deleteNote}
          onFavorite={store.toggleFavorite} onSearch={() => setPalette(true)}
          onSettings={() => setSettingsOpen(true)}
          width={sidebarWidth} onWidth={setSidebarWidth}
          density={settings.sidebarDensity}
          noteIconDefault={settings.noteIcon}
          iconPlacement={settings.iconPlacement}
          favIconId={settings.favIcon}
          onSetIcon={store.setNoteIcon}
          onSetDefaultIcon={(icon) => store.setSettings({ noteIcon: icon })}
          tags={store.tags}
          pinPosition={settings.pinPosition}
          favPosition={settings.favPosition}
          onTogglePin={store.togglePin}
          onAddTag={store.addTag}
          onToggleNoteTag={store.toggleNoteTag}
        />
      )}
      </div>

      <main className="flex min-w-0 flex-1 flex-col">
        <div className="app-editor min-h-0 flex-1 overflow-y-auto">
          {activeNote ? (
            <Editor
              key={activeNote.id}
              note={activeNote}
              settings={settings}
              autoFocusTitle={autoFocusTitleId === activeNote.id}
              onChange={(title, body) => store.updateBlocks(activeNote.id, title, body)}
            />
          ) : (
            <div className="flex min-h-full flex-1 items-center justify-center px-8 py-16 pop-fade">
              <div className="flex flex-col items-center text-center">
                <span className="mb-7 flex h-28 w-28 items-center justify-center rounded-[32px] border bg-muted/40">
                  <HiSquares2X2 className="h-14 w-14 text-muted-foreground" />
                </span>
                <div className="flex items-center justify-center gap-2">
                  <Tooltip><TooltipTrigger asChild>
                    <Button size="icon" className="h-9 w-9" onClick={newNote} aria-label="New note">
                      <Plus className="h-4 w-4" />
                    </Button>
                  </TooltipTrigger><TooltipContent side="bottom">New note (⌘ N)</TooltipContent></Tooltip>
                  <Tooltip><TooltipTrigger asChild>
                    <Button size="icon" variant="outline" className="h-9 w-9" onClick={() => setPalette(true)} aria-label="Search notes">
                      <Search className="h-4 w-4" />
                    </Button>
                  </TooltipTrigger><TooltipContent side="bottom">Search notes (⌘ K)</TooltipContent></Tooltip>
                  <Tooltip><TooltipTrigger asChild>
                    <Button size="icon" variant="outline" className="h-9 w-9" onClick={() => setSettingsOpen(true)} aria-label="Settings">
                      <SettingsIcon className="h-4 w-4" />
                    </Button>
                  </TooltipTrigger><TooltipContent side="bottom">Settings (⌘ ,)</TooltipContent></Tooltip>
                </div>
              </div>
            </div>
          )}
        </div>
        <footer className="flex items-center gap-3 border-t border-border px-4 py-1 text-[11px] text-muted-foreground">
          <span>{store.notes.length} notes</span>
          <span aria-hidden>·</span>
          <span className="ml-auto capitalize">{settings.theme.replace(/-/g, " ")}</span>
        </footer>
      </main>

      <SearchPalette
        open={palette}
        notes={store.notes}
        noteIconDefault={settings.noteIcon}
        iconPlacement={settings.iconPlacement}
        tags={store.tags}
        onClose={() => setPalette(false)}
        onOpen={openNote}
        onNew={createTitledNote}
      />
      <SettingsDialog
        open={settingsOpen}
        settings={settings}
        onClose={() => setSettingsOpen(false)}
        onChange={store.setSettings}
        onExportMd={exportMd}
        onExportJson={exportJson}
        onImportJson={importJson}
        onReset={resetAll}
        emptyCount={emptyNotes.length}
        onDeleteEmptyNotes={deleteEmptyNotes}
        tags={store.tags}
        onAddTag={store.addTag}
        onRenameTag={store.renameTag}
        onSetTagIcon={store.setTagIcon}
        onMoveTag={store.moveTag}
        onDeleteTag={(id) => {
          const undo = store.deleteTag(id);
          return undo;
        }}
      />
      {linkMenu && (
        <div
          className="fixed z-[100] min-w-[230px] rounded-lg border bg-popover p-1 text-popover-foreground shadow-xl pop-fade"
          style={{
            left: Math.min(linkMenu.x, window.innerWidth - 250),
            top: Math.min(linkMenu.y, window.innerHeight - 200),
          }}
          onClick={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.preventDefault()}
          role="menu"
          aria-label="Link actions"
        >
          {([
            {
              label: "Open in browser", icon: <ExternalLink className="h-4 w-4" />,
              run: () => { void openExternal(linkMenu.url); setLinkMenu(null); },
            },
            {
              label: "Copy link", icon: <Copy className="h-4 w-4" />,
              run: () => void copyLinkText("Link", linkMenu.url),
            },
            {
              label: `Copy “${linkMenu.text.length > 32 ? `${linkMenu.text.slice(0, 32)}…` : linkMenu.text}”`,
              icon: <Type className="h-4 w-4" />,
              run: () => void copyLinkText("Text", linkMenu.text),
            },
            {
              label: "Search with Google", icon: <Search className="h-4 w-4" />,
              run: () => {
                const q = linkMenu.text && linkMenu.text !== linkMenu.url ? linkMenu.text : linkMenu.url;
                void openExternal(`https://www.google.com/search?q=${encodeURIComponent(q)}`);
                setLinkMenu(null);
              },
            },
          ] as const).map((item) => (
            <button
              key={item.label}
              onClick={item.run}
              className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm outline-none transition-colors hover:bg-accent hover:text-accent-foreground"
            >
              {item.icon}
              <span className="min-w-0 flex-1 truncate">{item.label}</span>
            </button>
          ))}
        </div>
      )}
      <Toaster position="bottom-right" richColors closeButton />
      </div>
    </div>
  );
}
