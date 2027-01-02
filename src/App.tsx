import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Loader, Lock, RotateCcw, Unlock } from "lucide-react";
import {
  Check, ChevronLeft, ChevronRight, ClipboardCopy, ComposeEditSquare, Copy, DotsHorizontal, DownloadSimple,
  ExpandLg, ExternalLink, Grid, Heart, HeartFilled, Link, Pin, PinFilled, Plus,
  Search, SettingsCog, Sidebar as SidebarIcon, Text, Trash,
} from "@openai/apps-sdk-ui/components/Icon";
import { Button } from "@openai/apps-sdk-ui/components/Button";
import { Menu } from "@openai/apps-sdk-ui/components/Menu";
import { Tooltip } from "@openai/apps-sdk-ui/components/Tooltip";
import { Toaster, toast } from "sonner";
import { GrCommand } from "react-icons/gr";
import { TRASH_TTL_MS, useStore } from "@/lib/store";
import { THEMES } from "@/lib/themes";
import { blocksToMarkdown, isJunkNote } from "@/lib/blocks";
import { adjacentNoteVisit, EMPTY_NOTE_HISTORY, recordNoteVisit, type NoteVisit } from "@/lib/noteHistory";
import { NoteIcon, tabIconId } from "@/lib/noteIcons";
import { cn, isTauri, openExternal } from "@/lib/utils";
import { useIsPhoneLayout } from "@/lib/platform";
import { browserGoogleClientId, preloadGoogleOAuth } from "@/lib/browserGoogle";
import { shortcutKeys } from "@/lib/shortcuts";
import { FONTS, ensureFontLoaded } from "@/lib/fonts";
import { useUpdater } from "@/lib/updater";
import { Editor, editorLayoutClass, editorTitleClass } from "@/components/Editor";
import type { QuickSearchReply } from "@/components/QuickSearch";
import { writeQuickIndex } from "@/lib/quickIndex";
import { backgroundWorkspace, listenWorkspace, publishQuickPrefs, serveQuickSearch, type QuickAction } from "@/lib/desktopSearch";
import { pickQuickPreferences, resolvePrimaryActionNote, writeQuickPrefsCache } from "@/lib/quickPreferences";
import { Sidebar } from "@/components/Sidebar";
import { Tabs } from "@/components/Tabs";
import { searchNotes, SearchPalette } from "@/components/SearchPalette";
import { showReleaseNotes } from "@/lib/releaseNotes";
import "@/components/ReleaseNotes.css";

const desktop = isTauri();
const SettingsDialog = lazy(() => import("@/components/SettingsDialog").then((module) => ({ default: module.SettingsDialog })));
const DesktopLogin = __NOTEWORTHY_NATIVE_BUILD__
  ? lazy(() => import("@/components/GoogleLoginScreen").then((module) => ({ default: module.GoogleLoginScreen })))
  : null;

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

export default function App() {
  const store = useStore();
  const { activeNote, settings } = store;
  const isPhone = useIsPhoneLayout();
  const [phoneScreen, setPhoneScreen] = useState<"list" | "editor">("list");
  const [swipeOffset, setSwipeOffset] = useState<number | null>(null);
  const swipeRef = useRef<{
    startX: number;
    startY: number;
    startTime: number;
    active: boolean;
    cancelled: boolean;
    lastDx: number;
  } | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarWidth, setSidebarWidth] = useState(() => {
    try {
      const v = Number(localStorage.getItem("noto.sbWidth"));
      return Number.isFinite(v) && v >= 200 && v <= 420 ? v : 264;
    } catch {
      return 264;
    }
  });
  useEffect(() => {
    try { localStorage.setItem("noto.sbWidth", String(sidebarWidth)); } catch { /* quota */ }
  }, [sidebarWidth]);
  const [activeModal, setActiveModal] = useState<"search" | "settings" | null>(null);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [zoomHud, setZoomHud] = useState<number | null>(null);
  const zoomTimer = useRef<number | null>(null);
  const showZoomHud = useCallback((scale: number) => {
    if (zoomTimer.current) window.clearTimeout(zoomTimer.current);
    setZoomHud(Math.round((scale / 16) * 100));
    zoomTimer.current = window.setTimeout(() => setZoomHud(null), 1200);
  }, []);
  const [linkMenu, setLinkMenu] = useState<{ x: number; y: number; kind: "link" | "image"; url: string; text: string; blockIdx?: number; blockId?: string } | null>(null);
  const [settingsSection, setSettingsSection] = useState<"Appearance" | "Editor" | "Organize" | "Keyboard" | "Data" | "About" | undefined>(undefined);
  const updater = useUpdater();
  const [online, setOnline] = useState(() => navigator.onLine);
  const [googleExpired, setGoogleExpired] = useState(false);

  useEffect(() => {
    if (desktop) return;
    const update = () => { setOnline(navigator.onLine); preloadGoogleOAuth(); };
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  useEffect(() => {
    if (desktop || !store.auth) { setGoogleExpired(false); return; }
    const remaining = store.auth.expiresAt - Date.now() - 60_000;
    setGoogleExpired(remaining <= 0);
    if (remaining > 0) {
      const timer = window.setTimeout(() => setGoogleExpired(true), remaining);
      return () => clearTimeout(timer);
    }
  }, [store.auth]);

  const needsGoogleReconnect = !desktop && (googleExpired || /\(401\)$/.test(store.syncError ?? ""));
  const browserSyncReady = !desktop && !!store.auth?.accessToken && !needsGoogleReconnect && online;
  const openDataSettings = () => { setSettingsSection("Data"); setActiveModal("settings"); };

  const openCheckUpdates = useCallback(() => {
    setSettingsSection("About");
    setActiveModal("settings");
    void updater.checkNow(false);
  }, [updater]);

  useEffect(() => {
    if (!isTauri()) return;
    let unlisten: (() => void) | undefined;
    void (async () => {
      try {
        const { listen } = await import("@tauri-apps/api/event");
        unlisten = await listen("noto:check-updates", () => openCheckUpdates());
        const stopAbout = await listen("noto:open-about", () => {
          setSettingsSection("About");
          setActiveModal("settings");
        });
        const stopUpdates = unlisten;
        unlisten = () => { stopUpdates(); stopAbout(); };
      } catch { /* noop */ }
    })();
    return () => { unlisten?.(); };
  }, [openCheckUpdates]);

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

  // Apply @openai/apps-sdk-ui data-theme ("dark" | "light") + custom palette id.
  useEffect(() => {
    const meta = THEMES.find((t) => t.id === settings.theme);
    const isDark = meta
      ? meta.kind === "Dark"
      : settings.appearance === "dark" || (settings.appearance === "system" && systemDark);
    document.documentElement.dataset.theme = isDark ? "dark" : "light";
    document.documentElement.style.colorScheme = isDark ? "dark" : "light";
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", isDark ? "#111111" : "#ffffff");
    document.documentElement.dataset.notoTheme = settings.theme;
    document.documentElement.dataset.translucentSidebar = settings.translucentSidebar ? "true" : "false";

    const alpha = Math.min(0.5, Math.max(0.06, (settings.selectionOpacity ?? 14) / 100));
    const col = settings.selectionColor ?? "default";
    let selBg: string;
    if (col === "default" || !/^#[0-9a-f]{6}$/i.test(col)) {
      selBg = isDark ? `rgba(255, 255, 255, ${alpha})` : `rgba(0, 0, 0, ${alpha})`;
    } else {
      const r = parseInt(col.slice(1, 3), 16);
      const g = parseInt(col.slice(3, 5), 16);
      const b = parseInt(col.slice(5, 7), 16);
      selBg = `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }
    const rad = settings.selectionRadius === "none" ? "0px" : settings.selectionRadius === "lg" ? "14px" : "8px";
    document.documentElement.style.setProperty("--noto-selection", selBg);
    document.documentElement.style.setProperty("--noto-selection-radius", rad);
    const grainAmt = Math.max(0, Math.min(60, settings.grainAmount ?? 0));
    document.documentElement.dataset.grainTarget = grainAmt > 0 ? (settings.grainTarget ?? "sidebar") : "off";
    document.documentElement.dataset.grainTexture = settings.grainTexture ?? "sand";
    document.documentElement.style.setProperty("--noto-grain-opacity", String(grainAmt / 100));
  }, [settings.appearance, settings.theme, settings.selectionColor, settings.selectionOpacity, settings.selectionRadius, settings.grainAmount, settings.grainTarget, settings.grainTexture, systemDark]);

  // Resolve Light/Dark/System mode into the active theme id for persistence.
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
    if (!desktop) return;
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

  // Secondary-click on any rendered link or image: copy actions, Google search, open, remove.
  useEffect(() => {
    const onCtx = (e: MouseEvent) => {
      const t = e.target as HTMLElement | null;
      const blockEl = t?.closest?.("[data-block-idx]") as HTMLElement | null;
      const blockIdx = blockEl ? Number(blockEl.dataset.blockIdx) : undefined;
      const blockId = blockEl?.dataset.blockId;
      const tagged = t?.closest?.("[data-link-url]") as HTMLElement | null;
      const anchor = t?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (tagged || anchor) {
        const raw = tagged?.dataset.linkUrl || anchor?.getAttribute("href") || "";
        if (!/^https?:\/\//i.test(raw)) return;
        e.preventDefault();
        const label = tagged?.dataset.linkText || anchor?.textContent || raw;
        setLinkMenu({ x: e.clientX, y: e.clientY, kind: "link", url: raw, text: label.trim().slice(0, 120) || raw, blockIdx, blockId });
        return;
      }
      const img = blockEl ? (t?.closest?.("img") as HTMLImageElement | null) : null;
      if (img && !t?.closest?.("button, a, [data-link-url]")) {
        const raw = img.currentSrc || img.getAttribute("src") || "";
        if (!raw) return;
        e.preventDefault();
        const label = img.alt || raw;
        setLinkMenu({ x: e.clientX, y: e.clientY, kind: "image", url: raw, text: label.trim().slice(0, 120) || raw, blockIdx, blockId });
      }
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

  const copyLinkText = async (_label: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      toast.error("Copy failed");
    }
    setLinkMenu(null);
  };

  const [effectiveShortcut, setEffectiveShortcut] = useState<string | null>(null);
  const applyShortcut = useCallback(async (accelerator: string, allowFallback = false) => {
    if (!isTauri()) return accelerator;
    const { invoke } = await import("@tauri-apps/api/core");
    const registered = await invoke<string>("set_global_shortcut", { accelerator, allowFallback });
    setEffectiveShortcut(registered);
    return registered;
  }, []);

  useEffect(() => {
    if (!isTauri()) return;
    void applyShortcut(settings.globalShortcutEnabled ? settings.globalShortcut : "", true).catch((err) => {
      setEffectiveShortcut("");
      toast.error(`Quick search shortcut unavailable: ${String(err)}`);
    });
  }, [applyShortcut, settings.globalShortcut, settings.globalShortcutEnabled]);

  useEffect(() => {
    if (activeModal === "search") window.dispatchEvent(new Event("noto:flush-editor"));
  }, [activeModal]);

  const quickToggleRef = useRef(settings.globalShortcutToggle ?? true);
  quickToggleRef.current = settings.globalShortcutToggle ?? true;

  useEffect(() => {
    if (!isTauri()) return;
    void import("@tauri-apps/api/core").then(({ invoke }) =>
      invoke("set_global_shortcut_toggle", { enabled: settings.globalShortcutToggle ?? true }),
    ).catch(console.error);
  }, [settings.globalShortcutToggle]);

  useEffect(() => listenWorkspace("noto:quick-open", () => {
    setActiveModal((m) => (quickToggleRef.current && m === "search" ? null : "search"));
  }), []);

  const quickPrefsPayload = useMemo(() => ({
    preferences: pickQuickPreferences(settings),
    primaryActionNote: resolvePrimaryActionNote(store.notes, settings.searchPrimaryNoteId),
  }), [settings, store.notes]);

  useEffect(() => {
    if (!desktop) return;
    writeQuickPrefsCache(quickPrefsPayload);
    publishQuickPrefs(quickPrefsPayload);
  }, [desktop, quickPrefsPayload]);

  const quickSearch = useRef<(query: string) => QuickSearchReply>(() => ({
    results: [], tags: [], primaryActionNote: null, preferences: pickQuickPreferences(settings),
  }));
  quickSearch.current = (query) => ({
    results: store.auth?.accessToken ? searchNotes(store.notes, store.tags, query) : [],
    tags: store.tags,
    primaryActionNote: quickPrefsPayload.primaryActionNote,
    preferences: quickPrefsPayload.preferences,
  });
  useEffect(() => serveQuickSearch((query) => quickSearch.current(query)), []);

  // Keep the global quick-search window's index in lockstep with the library so
  // new/renamed/deleted notes are searchable immediately, even if this window is
  // hidden or the full-library cache has outgrown localStorage.
  useEffect(() => {
    if (!desktop || !store.auth?.accessToken || !store.driveLoaded) return;
    writeQuickIndex(store.notes, store.tags);
  }, [desktop, store.auth?.accessToken, store.driveLoaded, store.notes, store.tags]);
  useEffect(() => listenWorkspace("noto:workspace-hidden", () => {
    store.flushAutoSave();
    setActiveModal(null);
  }), [store.flushAutoSave]);

  const openNote = useCallback((id: string) => {
    setPreviewTrashedId(null);
    if (id !== store.activeId) store.flushAutoSave();
    store.patch((p) => ({
      ...p,
      openTabs: settings.showTabs
        ? (p.openTabs.includes(id) ? p.openTabs : [...p.openTabs, id])
        : [id],
      activeId: id,
    }));
    if (isPhone) {
      setSwipeOffset(null);
      setPhoneScreen("editor");
    }
  }, [store, settings.showTabs, isPhone]);

  const handlePhoneTouchStart = useCallback((e: React.TouchEvent) => {
    if (!isPhone || phoneScreen !== "editor" || e.touches.length !== 1) return;
    const t = e.touches[0];
    const target = e.target as HTMLElement | null;
    const fromLeftEdge = t.clientX <= 42;
    if (!fromLeftEdge && target?.closest?.("table, pre")) return;
    swipeRef.current = {
      startX: t.clientX,
      startY: t.clientY,
      startTime: Date.now(),
      active: false,
      cancelled: false,
      lastDx: 0,
    };
  }, [isPhone, phoneScreen]);

  const handlePhoneTouchMove = useCallback((e: React.TouchEvent) => {
    const s = swipeRef.current;
    if (!s || s.cancelled || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - s.startX;
    const dy = t.clientY - s.startY;
    if (!s.active) {
      if (Math.abs(dy) > 10 && Math.abs(dy) >= Math.abs(dx)) {
        s.cancelled = true;
        return;
      }
      if (dx > 12 && dx > Math.abs(dy) * 1.35) {
        s.active = true;
        s.lastDx = dx;
        setSwipeOffset(dx);
      }
      return;
    }
    const clamped = Math.max(0, dx);
    s.lastDx = clamped;
    setSwipeOffset(clamped);
  }, []);

  const handlePhoneTouchEnd = useCallback(() => {
    const s = swipeRef.current;
    swipeRef.current = null;
    if (!s || !s.active) {
      setSwipeOffset(null);
      return;
    }
    const elapsed = Date.now() - s.startTime;
    const threshold = Math.min(110, window.innerWidth * 0.28);
    if (s.lastDx > threshold || (s.lastDx > 44 && elapsed < 260)) {
      store.flushAutoSave();
      setPhoneScreen("list");
    }
    setSwipeOffset(null);
  }, []);

  const historyAccount = store.auth?.accessToken ? store.auth.email : null;
  const historyNoteId = store.activeNote?.id ?? null;
  const [noteHistory, setNoteHistory] = useState(EMPTY_NOTE_HISTORY);
  useLayoutEffect(() => {
    setNoteHistory((history) => recordNoteVisit(history, historyAccount, historyNoteId));
  }, [historyAccount, historyNoteId]);
  const historyReady = historyAccount !== null && noteHistory.account === historyAccount;
  const previousVisit = useMemo(
    () => historyReady ? adjacentNoteVisit(noteHistory, -1, store.notes) : null,
    [historyReady, noteHistory, store.notes],
  );
  const nextVisit = useMemo(
    () => historyReady ? adjacentNoteVisit(noteHistory, 1, store.notes) : null,
    [historyReady, noteHistory, store.notes],
  );

  const navigateHistory = useCallback((visit: NoteVisit | null) => {
    if (!visit) return;
    store.flushAutoSave();
    setNoteHistory((history) => ({ ...history, index: visit.index }));
    if (visit.noteId === null) store.patch((state) => ({ ...state, activeId: null }));
    else openNote(visit.noteId);
  }, [openNote, store.flushAutoSave, store.patch]);

  const closeTab = useCallback((id: string) => {
    const closesLastTab = store.openTabs.length === 1 && store.openTabs[0] === id;
    store.flushAutoSave();
    store.patch((p) => {
      const openTabs = p.openTabs.filter((t) => t !== id);
      return { ...p, openTabs, activeId: p.activeId === id ? (openTabs[openTabs.length - 1] ?? null) : p.activeId };
    });
    if (closesLastTab) backgroundWorkspace();
  }, [store]);

  const closeOtherTabs = useCallback((id: string) => {
    store.patch((p) => p.openTabs.includes(id) ? { ...p, openTabs: [id], activeId: id } : p);
  }, [store]);

  const closeTabsToRight = useCallback((id: string) => {
    store.patch((p) => {
      const index = p.openTabs.indexOf(id);
      return index < 0 ? p : { ...p, openTabs: p.openTabs.slice(0, index + 1), activeId: id };
    });
  }, [store]);

  const closeAllTabs = useCallback(() => {
    store.flushAutoSave();
    store.patch((p) => ({ ...p, openTabs: [], activeId: null }));
    backgroundWorkspace();
  }, [store]);

  const [autoFocusTitle, setAutoFocusTitle] = useState<{ id: string; seq: number } | null>(null);
  const [previewTrashedId, setPreviewTrashedId] = useState<string | null>(null);
  const previewTrashed = useMemo(
    () => (previewTrashedId ? store.trashedNotes.find((t) => t.id === previewTrashedId) ?? null : null),
    [previewTrashedId, store.trashedNotes],
  );
  useEffect(() => {
    if (previewTrashedId && !previewTrashed) setPreviewTrashedId(null);
  }, [previewTrashedId, previewTrashed]);

  const newNote = useCallback(() => {
    setPreviewTrashedId(null);
    store.flushAutoSave();
    const id = store.createNote();
    setAutoFocusTitle((prev) => ({ id, seq: (prev?.seq ?? 0) + 1 }));
    if (isPhone) {
      setSwipeOffset(null);
      setPhoneScreen("editor");
    }
    return id;
  }, [store, isPhone]);

  const createTitledNote = useCallback((title: string) => {
    const id = store.createNote();
    const t = title.trim();
    if (t) store.updateBlocks(id, t, blocksToMarkdown(t, [], false));
    setAutoFocusTitle((prev) => ({ id, seq: (prev?.seq ?? 0) + 1 }));
    if (isPhone) {
      setSwipeOffset(null);
      setPhoneScreen("editor");
    }
    return id;
  }, [store, isPhone]);

  const [newTagSeq, setNewTagSeq] = useState(0);
  const triggerNewTag = useCallback(() => {
    setActiveModal(null);
    setSidebarOpen(true);
    setNewTagSeq((n) => n + 1);
  }, []);

  const onQuickAction = useRef<(action: QuickAction) => void>(() => {});
  onQuickAction.current = ({ action, id, title }) => {
    if (!store.auth?.accessToken) return;
    if (action === "open" && id && store.notes.some((note) => note.id === id)) openNote(id);
    else if (action === "create") {
      setActiveModal(null);
      if (title?.trim()) createTitledNote(title);
      else newNote();
    } else if (action === "settings") {
      setSettingsSection(undefined);
      setActiveModal("settings");
    } else if (action === "open-empty") {
      setActiveModal(null);
      store.patch((p) => ({ ...p, activeId: null }));
    } else if (action === "new-tag") {
      triggerNewTag();
    }
  };
  useEffect(() => listenWorkspace<QuickAction>("noto:quick-action", (action) => onQuickAction.current(action)), []);

  const visibleNoteIdsRef = useRef<string[]>([]);
  const deleteNote = useCallback((id: string) => {
    const note = store.notes.find((n) => n.id === id);
    const ids = visibleNoteIdsRef.current;
    const index = ids.indexOf(id);
    store.removeNote(id, index < 0 ? undefined : ids[index + 1] ?? ids[index - 1] ?? null);
    toast(`Moved “${note?.title.trim() || "Untitled"}” to Trash`, {
      action: { label: "Restore", onClick: () => store.restoreNote(id) },
    });
  }, [store]);

  const sidebarFocusedRef = useRef(false);

  useEffect(() => {
    if (!store.syncError) {
      toast.dismiss("drive-sync-error");
      return;
    }
    if (desktop || online) {
      const missingPermission = /\(403\)/.test(store.syncError);
      const persistent = missingPermission || needsGoogleReconnect;
      toast.error(
        missingPermission
          ? "Google Drive permissions are missing. Sign out and sign in again, and check both Google Drive access boxes."
          : needsGoogleReconnect
            ? "Reconnect Google Drive to resume sync."
            : `Google Drive sync failed: ${store.syncError}`,
        {
          id: "drive-sync-error",
          duration: persistent ? Infinity : 8000,
          action: persistent
            ? { label: missingPermission ? "Open Data" : "Reconnect", onClick: openDataSettings }
            : { label: "Retry", onClick: () => { void store.syncDriveNow(); } },
        },
      );
    }
  }, [store.syncError, store.syncDriveNow, online, needsGoogleReconnect]);

  // Global macOS shortcuts.
  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      const t = e.target as HTMLElement | null;
      const inInput = !!t?.closest?.("input, textarea, select, [contenteditable]");
      sidebarFocusedRef.current = !inInput && !!t?.closest?.(".noto-sidebar");
    };
    const onFocusIn = (e: FocusEvent) => {
      const t = e.target as HTMLElement | null;
      if (t?.closest?.("input, textarea, select, [contenteditable]")) {
        sidebarFocusedRef.current = false;
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (!store.workspaceReady || e.defaultPrevented || e.isComposing) return;
      const mod = e.metaKey || e.ctrlKey;
      const webAlt = !desktop && mod && e.altKey;
      if (mod && !e.altKey && !e.shiftKey && !e.isComposing && (e.key === "[" || e.key === "]")) {
        e.preventDefault();
        if (!e.repeat && activeModal === null) navigateHistory(e.key === "[" ? previousVisit : nextVisit);
        return;
      }
      // Interface zoom (browser-style, works everywhere including inputs).
      if (desktop && mod && !e.altKey && (e.key === "=" || e.key === "+")) {
        e.preventDefault();
        const next = Math.min(18, settings.uiScale + 1);
        store.setSettings({ uiScale: next });
        showZoomHud(next);
        return;
      }
      if (desktop && mod && !e.altKey && (e.key === "-" || e.key === "_")) {
        e.preventDefault();
        const next = Math.max(13, settings.uiScale - 1);
        store.setSettings({ uiScale: next });
        showZoomHud(next);
        return;
      }
      if (desktop && mod && !e.shiftKey && !e.altKey && e.key === "0") {
        e.preventDefault();
        store.setSettings({ uiScale: 16 });
        showZoomHud(16);
        return;
      }
      const cmdTAssignedElsewhere =
        !!settings.globalShortcutEnabled &&
        /^(?:(?:CommandOrControl|Command|Cmd|Super|Control|Ctrl)\+)+T$/i.test(settings.globalShortcut.trim()) &&
        !/\+(?:Shift|Alt|Option)\+/i.test(settings.globalShortcut.trim());
      if (mod && !e.shiftKey && ((!e.altKey && e.key.toLowerCase() === "k") || (webAlt && e.code === "KeyK"))) {
        e.preventDefault();
        if (!e.repeat) setActiveModal((modal) => modal === "search" ? null : "search");
      }
      else if (
        (desktop && mod && e.key.toLowerCase() === "n") ||
        (desktop && mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "t" && !cmdTAssignedElsewhere) ||
        (webAlt && !e.shiftKey && e.code === "KeyN")
      ) {
        e.preventDefault();
        if (!e.repeat && activeModal === null) newNote();
      }
      else if (mod && !e.shiftKey && !e.altKey && (e.key === "\\" || e.key.toLowerCase() === "b")) {
        const s = window.getSelection();
        if (e.key.toLowerCase() === "b" && s && !s.isCollapsed) return;
        e.preventDefault();
        setSidebarOpen((v) => !v);
      }
      else if (mod && !e.shiftKey && !e.altKey && e.key === ",") { e.preventDefault(); setSettingsSection(undefined); setActiveModal((modal) => modal === "settings" ? null : "settings"); }
      else if (mod && !e.shiftKey && !e.altKey && e.key === "/") { e.preventDefault(); setSettingsSection("Keyboard"); setActiveModal("settings"); }
      else if (mod && e.shiftKey && !e.altKey) {
        const k = e.key.toLowerCase();
        const sectionMap: Record<string, "Appearance" | "Editor" | "Organize" | "Data" | "About"> = {
          a: "Appearance",
          e: "Editor",
          o: "Organize",
          d: "Data",
          i: "About",
        };
        const targetSection = sectionMap[k];
        if (targetSection) {
          e.preventDefault();
          setSettingsSection(targetSection);
          setActiveModal("settings");
          return;
        }
        if (k === "t") {
          e.preventDefault();
          if (!e.repeat) triggerNewTag();
          return;
        }
        if (k === "l" && store.canLockAllNotes) { e.preventDefault(); store.lockAllNotes(); }
        else if (k === "w") {
          const id = store.activeId;
          if (!e.repeat && id && settings.showTabs) { e.preventDefault(); closeAllTabs(); }
        }
      }
      else if (mod && (e.key === "Backspace" || e.key === "Delete")) {
        // ⌘+Delete deletes the active note only once after clicking in the sidebar, never while in a note or on key repeat.
        const t = e.target as HTMLElement | null;
        const editing = !!t?.closest?.("input, textarea, select, [contenteditable]");
        if (!e.repeat && !editing && sidebarFocusedRef.current && store.activeId) {
          e.preventDefault();
          sidebarFocusedRef.current = false;
          deleteNote(store.activeId);
        }
      }
      else if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "s") {
        if (store.activeId) { e.preventDefault(); void store.saveNote(store.activeId); }
      }
      else if (mod && !e.shiftKey && ((!e.altKey && e.key.toLowerCase() === "l") || (webAlt && e.code === "KeyL"))) {
        if (store.activeId) { e.preventDefault(); store.toggleLock(store.activeId); }
      }
      else if (mod && e.shiftKey && !e.altKey && e.key.toLowerCase() === "l") {
        if (store.canLockAllNotes) { e.preventDefault(); store.lockAllNotes(); }
      }
      else if ((desktop && mod && e.key.toLowerCase() === "w") || (webAlt && !e.shiftKey && e.code === "KeyW")) {
        const id = store.activeId;
        if (e.repeat || !id || (!settings.showTabs && (e.altKey || e.shiftKey))) return;
        e.preventDefault();
        if (desktop && e.altKey && e.shiftKey) closeTabsToRight(id);
        else if (desktop && e.altKey) closeOtherTabs(id);
        else if (desktop && e.shiftKey) closeAllTabs();
        else closeTab(id);
      } else if ((desktop && e.ctrlKey && e.key === "Tab") || (webAlt && e.code === "ArrowDown")) {
        e.preventDefault();
        const tabs = store.openTabs;
        const i = tabs.indexOf(store.activeId ?? "");
        const next = tabs[(i + (e.shiftKey ? -1 : 1) + tabs.length) % tabs.length];
        if (next) openNote(next);
      }
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("focusin", onFocusIn, true);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("focusin", onFocusIn, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [newNote, triggerNewTag, deleteNote, closeTab, closeOtherTabs, closeTabsToRight, closeAllTabs, openNote, store.activeId, store.openTabs, settings.uiScale, settings.showTabs, settings.globalShortcutEnabled, settings.globalShortcut, activeModal, navigateHistory, previousVisit, nextVisit, store.workspaceReady]);

  const tabs = useMemo(
    () => store.openTabs
      .map((id) => store.notes.find((n) => n.id === id))
      .filter((n): n is NonNullable<typeof n> => !!n)
      .map((n) => ({ id: n.id, title: n.title, icon: tabIconId(n.icon, settings.noteIcon, settings.iconPlacement) })),
    [store.openTabs, store.notes, settings.noteIcon, settings.iconPlacement],
  );

  const exportMd = useCallback(() => {
    if (!activeNote) return;
    const md = blocksToMarkdown(activeNote.title.trim() || "Untitled", activeNote.blocks);
    const blob = new Blob([md], { type: "text/markdown" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${activeNote.title || "untitled"}.md`;
    a.click();
    URL.revokeObjectURL(a.href);
    toast.success("Exported as Markdown");
  }, [activeNote]);

  useEffect(() => {
    if (!moreMenuOpen) return;
    const onMenuKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.altKey) return;
      const mod = e.metaKey || e.ctrlKey;
      const k = e.key.toLowerCase();
      if (!mod && !e.shiftKey) {
        if (k === "s") {
          e.preventDefault(); e.stopPropagation();
          store.setSettings({ autoSave: !(settings.autoSave ?? true) });
          setMoreMenuOpen(false);
          return;
        }
        if (k === "t") {
          e.preventDefault(); e.stopPropagation();
          store.setSettings({ showTabs: !settings.showTabs });
          setMoreMenuOpen(false);
          return;
        }
        if (k === "r") {
          e.preventDefault(); e.stopPropagation();
          setMoreMenuOpen(false);
          void store.refreshNotes().then(() => toast("Refreshed"));
          return;
        }
        if (!activeNote) return;
        if (k === "f") {
          e.preventDefault(); e.stopPropagation();
          store.toggleFavorite(activeNote.id);
          setMoreMenuOpen(false);
        } else if (k === "p") {
          e.preventDefault(); e.stopPropagation();
          store.togglePin(activeNote.id);
          setMoreMenuOpen(false);
        } else if (k === "w") {
          e.preventDefault(); e.stopPropagation();
          const curWide = activeNote.fullWidth !== undefined ? activeNote.fullWidth : settings.editorWidth === "wide";
          store.setNoteWide(activeNote.id, !curWide);
          setMoreMenuOpen(false);
        } else if (k === "d") {
          e.preventDefault(); e.stopPropagation();
          store.duplicateNote(activeNote.id);
          setMoreMenuOpen(false);
        } else if (k === "c") {
          e.preventDefault(); e.stopPropagation();
          void copyLinkText("Markdown", blocksToMarkdown(activeNote.title, activeNote.blocks));
          setMoreMenuOpen(false);
        } else if (k === "e") {
          e.preventDefault(); e.stopPropagation();
          exportMd();
          setMoreMenuOpen(false);
        }
        return;
      }
      if (mod && !e.shiftKey && k === "l" && activeNote) {
        e.preventDefault(); e.stopPropagation();
        store.toggleLock(activeNote.id);
        setMoreMenuOpen(false);
      } else if (mod && e.shiftKey && k === "l" && store.canLockAllNotes) {
        e.preventDefault(); e.stopPropagation();
        store.lockAllNotes();
        setMoreMenuOpen(false);
      } else if (mod && !e.shiftKey && (e.key === "Backspace" || e.key === "Delete") && activeNote) {
        e.preventDefault(); e.stopPropagation();
        deleteNote(activeNote.id);
        setMoreMenuOpen(false);
      }
    };
    window.addEventListener("keydown", onMenuKey, true);
    return () => window.removeEventListener("keydown", onMenuKey, true);
  }, [moreMenuOpen, activeNote, store, settings.autoSave, settings.showTabs, settings.editorWidth, exportMd, deleteNote]);

  const exportJson = useCallback(() => {
    const raw = store.exportBackup();
    const blob = new Blob([raw], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "noto-backup.json";
    a.click();
    URL.revokeObjectURL(a.href);
    toast.success("Backup downloaded");
  }, [store.exportBackup]);

  const importJson = useCallback((text: string) => {
    if (!desktop) {
      void store.replaceBrowserLibrary(text).catch((error: Error) => toast.error(error.message));
      return;
    }
    try {
      const data = JSON.parse(text);
      if (!Array.isArray(data.notes)) throw new Error("bad backup");
      localStorage.setItem("noto.v1", text);
      window.location.reload();
    } catch {
      toast.error("That file is not a valid Noto backup");
    }
  }, [store.replaceBrowserLibrary]);

  const resetAll = useCallback(() => {
    if (!window.confirm("Delete ALL local notes and settings? This cannot be undone.")) return;
    if (!desktop) {
      void store.replaceBrowserLibrary().catch((error: Error) => toast.error(error.message));
      return;
    }
    localStorage.removeItem("noto.v1");
    window.location.reload();
  }, [store.replaceBrowserLibrary]);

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

  const canShowReleaseNotes = store.authLoaded && (desktop ? !!store.auth?.accessToken : store.workspaceReady) && activeModal === null;
  useEffect(() => {
    if (canShowReleaseNotes) return showReleaseNotes("main");
  }, [canShowReleaseNotes]);

  if (!store.workspaceReady) {
    return (
      <main className="noto-canvas flex h-full items-center justify-center p-6 text-[var(--noto-text)]">
        <p role={store.storageError ? "alert" : "status"}>{store.storageError || "Opening your notes…"}</p>
      </main>
    );
  }

  if (DesktopLogin && desktop && store.authLoaded && !store.auth?.accessToken) {
    return (
      <Suspense fallback={null}>
        <DesktopLogin
          appName="Noteworthy"
          initialClientId={store.auth?.clientId ?? ""}
          initialClientSecret={store.auth?.clientSecret ?? ""}
          onSignIn={store.signInGoogle}
        />
      </Suspense>
    );
  }

  const autoSave = settings.autoSave ?? true;
  const pendingDriveSave = !!activeNote && store.updatingNoteIds.has(activeNote.id);
  const driveSaving = (desktop || browserSyncReady) && store.syncStatus === "syncing" && pendingDriveSave;
  const driveSaveFailed = (desktop || browserSyncReady) && store.syncStatus === "error" && pendingDriveSave;
  const showSaveButton = !autoSave || driveSaving || driveSaveFailed || (!desktop && !browserSyncReady && !!store.storageError);
  const saveLabel = driveSaving ? "Saving to Drive…"
    : driveSaveFailed ? "Save failed — click to retry"
    : desktop || browserSyncReady
      ? pendingDriveSave ? "Save to Drive" : "Saved to Drive"
      : store.storageError ? "Retry saving to this browser" : "Saved on this device";
  const phoneSwipeProgress = isPhone && swipeOffset !== null
    ? Math.min(1, Math.max(0, swipeOffset / (typeof window !== "undefined" ? window.innerWidth : 390)))
    : null;
  const sidebarPhoneStyle = isPhone
    ? phoneSwipeProgress !== null
      ? { width: "100%", transform: `translate3d(${-26 * (1 - phoneSwipeProgress)}%, 0, 0)`, transition: "none" }
      : { width: "100%" }
    : { width: sidebarOpen ? sidebarWidth : 0 };
  const mainPhoneStyle = isPhone && swipeOffset !== null
    ? { transform: `translate3d(${swipeOffset}px, 0, 0)`, transition: "none" }
    : undefined;

  const webSidebarToggle = !desktop && !isPhone;
  const sidebarToggleLabel = sidebarOpen ? "Hide sidebar" : "Show sidebar";
  return (
    <div
      className={cn(
        "flex h-full overflow-hidden text-[var(--noto-text)]",
        webSidebarToggle && "relative",
        isPhone ? `noto-phone noto-phone-${phoneScreen}` : (sidebarOpen ? (settings.translucentSidebar ? "bg-transparent" : "noto-sidebar") : "noto-canvas"),
      )}
    >
      {webSidebarToggle && (
        <div className="absolute left-3 top-0 z-10 flex h-10 items-center">
          <Tooltip content={tip(sidebarToggleLabel, "⌘B")} side="bottom" compact>
            <Button color="secondary" variant="ghost" size="xs" uniform
              onClick={() => setSidebarOpen((open) => !open)}
              aria-label={sidebarToggleLabel}
            >
              <SidebarIcon className="h-4 w-4 text-[var(--noto-text-secondary)]" />
            </Button>
          </Tooltip>
        </div>
      )}
      {/* Unified full-height ChatGPT-style sidebar panel */}
      <div
        className={cn(
          "flex h-full shrink-0 flex-col overflow-hidden transition-[width] duration-200 ease-out",
          isPhone && "noto-phone-sidebar",
          settings.translucentSidebar ? "noto-sidebar-translucent" : "noto-sidebar",
        )}
        style={sidebarPhoneStyle}
        aria-hidden={!isPhone && !sidebarOpen}
      >
        {!isPhone && (
          <div
            data-tauri-drag-region
            className="flex h-10 shrink-0 select-none items-center pr-2.5"
          >
            {desktop && <span data-tauri-drag-region className="w-[78px] shrink-0" />}
            {desktop && sidebarOpen && (
              <>
                <Tooltip content={tip("Hide sidebar", "⌘B")} side="bottom" compact>
                  <Button color="secondary" variant="ghost" size="xs" uniform onClick={() => setSidebarOpen(false)} aria-label="Hide sidebar">
                    <SidebarIcon className="h-4 w-4 text-[var(--noto-text-secondary)]" />
                  </Button>
                </Tooltip>
                <span data-tauri-drag-region className="flex-1" />
              </>
            )}
          </div>
        )}
        {(isPhone || sidebarOpen) && (
          <div className="flex items-center justify-between px-4 pb-3 pt-2 select-none">
            <span
              className="inline-flex min-w-0 items-center gap-2 text-[20px] font-bold leading-tight tracking-[-0.025em] text-[var(--noto-text)]"
              style={settings.appTitleColor ? { color: settings.appTitleColor } : undefined}
            >
              {settings.appTitleIcon ? <NoteIcon id={settings.appTitleIcon} className="h-5 w-5 shrink-0" /> : null}
              <span className="truncate">{settings.appTitle?.trim() || "Noteworthy"}</span>
            </span>
            {isPhone && (
              <div className="flex items-center gap-1">
                <Button color="secondary" variant="ghost" size="sm" uniform onClick={() => setActiveModal("search")} aria-label="Search">
                  <Search className="h-4 w-4 text-[var(--noto-text-secondary)]" />
                </Button>
                <Button color="secondary" variant="ghost" size="sm" uniform onClick={newNote} aria-label="New note">
                  <ComposeEditSquare className="h-4 w-4 text-[var(--noto-text-secondary)]" />
                </Button>
              </div>
            )}
          </div>
        )}
        <div className="min-h-0 flex-1">
          <Sidebar
            notes={store.notes}
            trashedNotes={store.trashedNotes}
            activeId={store.activeId}
            previewTrashedId={previewTrashedId}
            onPreviewTrashed={(id) => {
              setPreviewTrashedId(id);
              if (id && isPhone) {
                setSwipeOffset(null);
                setPhoneScreen("editor");
              }
            }}
            collapsed={!sidebarOpen}
            translucent={settings.translucentSidebar}
            onToggle={() => setSidebarOpen((v) => !v)}
            onOpen={openNote}
            onNew={newNote}
            onDelete={deleteNote}
            visibleNoteIdsRef={visibleNoteIdsRef}
            onRestore={(id) => {
              if (previewTrashedId === id) setPreviewTrashedId(null);
              store.restoreNote(id);
              toast.success("Restored note");
            }}
            onPurge={(id) => {
              if (previewTrashedId === id) setPreviewTrashedId(null);
              store.purgeNote(id);
            }}
            onEmptyTrash={() => {
              setPreviewTrashedId(null);
              store.emptyTrash();
            }}
            onFavorite={store.toggleFavorite}
            onSearch={() => setActiveModal("search")}
            onSettings={() => { setSettingsSection(undefined); setActiveModal("settings"); }}
            onCheckUpdates={openCheckUpdates}
            updateAvailable={updater.status === "available"}
            width={sidebarWidth}
            onWidth={setSidebarWidth}
            density={settings.sidebarDensity}
            selectionStyle={settings.sidebarSelectionStyle}
            selectionColor={settings.sidebarSelectionColor}
            noteIconDefault={settings.noteIcon}
            iconPlacement={settings.iconPlacement}
            favIconId={settings.favIcon}
            onSetIcon={store.setNoteIcon}
            onSetDefaultIcon={(icon) => store.setSettings({ noteIcon: icon })}
            tags={store.tags}
            tagDisplay={settings.tagDisplay ?? "avatars"}
            onTagDisplay={(tagDisplay) => store.setSettings({ tagDisplay })}
            pinPosition={settings.pinPosition}
            favPosition={settings.favPosition}
            noteSort={settings.noteSort}
            onNoteSort={(noteSort) => store.setSettings({ noteSort })}
            onTogglePin={store.togglePin}
            onToggleLock={store.toggleLock}
            editorWidth={settings.editorWidth}
            onToggleWide={store.setNoteWide}
            onDuplicate={store.duplicateNote}
            onCopyMarkdown={(n) => void copyLinkText("Markdown", blocksToMarkdown(n.title, n.blocks))}
            onRefresh={() => { void store.refreshNotes().then(() => toast("Refreshed")); }}
            onAddTag={store.addTag}
            newTagSeq={newTagSeq}
            onRenameTag={store.renameTag}
            onSetTagIcon={store.setTagIcon}
            onSetTagColor={store.setTagColor}
            onUpdateTag={store.updateTag}
            onDeleteTag={(id) => {
              const name = store.tags.find((t) => t.id === id)?.name ?? "tag";
              const undo = store.deleteTag(id);
              toast(`Deleted “${name}”`, {
                action: { label: "Undo", onClick: undo },
              });
            }}
            onToggleNoteTag={store.toggleNoteTag}
            updatingNoteIds={store.updatingNoteIds}
            autoSave={autoSave}
            syncStatus={store.syncStatus}
            loadingDrive={desktop && (!store.authLoaded || (!!store.auth?.accessToken && !store.driveLoaded && store.syncStatus !== "error"))}
          />
        </div>
      </div>

      {/* Main canvas */}
      <main
        className={cn("noto-canvas flex min-w-0 flex-1 flex-col overflow-hidden", sidebarOpen && !isPhone && "rounded-l-[14px]", isPhone && "noto-phone-main")}
        style={mainPhoneStyle}
        onTouchStart={handlePhoneTouchStart}
        onTouchMove={handlePhoneTouchMove}
        onTouchEnd={handlePhoneTouchEnd}
        onTouchCancel={handlePhoneTouchEnd}
      >
        <header
          id="titlebar"
          data-tauri-drag-region={!isPhone || undefined}
          className={cn(
            "flex shrink-0 select-none items-center gap-1 pr-3",
            isPhone ? "h-12 pl-2" : "h-10",
            !isPhone && (sidebarOpen ? "pl-3" : desktop ? "pl-[78px]" : "pl-10"),
          )}
        >
          {isPhone ? (
            <div className="mr-1 flex items-center gap-1">
              <button
                type="button"
                onClick={() => { store.flushAutoSave(); setPhoneScreen("list"); }}
                aria-label="Back to notes"
                className="inline-flex min-h-10 items-center gap-1 rounded-full px-2.5 text-[15px] font-semibold text-[var(--noto-text)] active:bg-[var(--noto-active)]"
              >
                <ChevronLeft className="size-5" />
                <span>Notes</span>
              </button>
              <Button color="secondary" variant="ghost" size="sm" uniform onClick={() => setActiveModal("search")} aria-label="Search">
                <Search className="h-4 w-4 text-[var(--noto-text-secondary)]" />
              </Button>
            </div>
          ) : (
            <>
              {!sidebarOpen && (
                <div className="mr-1 flex items-center gap-0.5">
                  {desktop && (
                    <Tooltip content={tip("Show sidebar", "⌘B")} side="bottom" compact>
                      <Button color="secondary" variant="ghost" size="xs" uniform onClick={() => setSidebarOpen(true)} aria-label="Show sidebar">
                        <SidebarIcon className="h-4 w-4 text-[var(--noto-text-secondary)]" />
                      </Button>
                    </Tooltip>
                  )}
                  <Tooltip content={tip("New note", shortcutKeys("new-note"))} side="bottom" compact>
                    <Button color="secondary" variant="ghost" size="xs" uniform onClick={newNote} aria-label="New note">
                      <ComposeEditSquare className="h-4 w-4 text-[var(--noto-text-secondary)]" />
                    </Button>
                  </Tooltip>
                  <Tooltip content={tip("Search", "⌘K")} side="bottom" compact>
                    <Button color="secondary" variant="ghost" size="xs" uniform onClick={() => setActiveModal("search")} aria-label="Search">
                      <Search className="h-4 w-4 text-[var(--noto-text-secondary)]" />
                    </Button>
                  </Tooltip>
                </div>
              )}
              <div className="mr-1 flex items-center gap-0.5">
                <Tooltip content={tip("Back", "⌘[")} side="bottom" compact>
                  <span className="inline-flex">
                    <Button color="secondary" variant="ghost" size="xs" uniform
                      disabled={!previousVisit} onClick={() => navigateHistory(previousVisit)} aria-label="Back">
                      <ChevronLeft className="size-3.5" />
                    </Button>
                  </span>
                </Tooltip>
                <Tooltip content={tip("Forward", "⌘]")} side="bottom" compact>
                  <span className="inline-flex">
                    <Button color="secondary" variant="ghost" size="xs" uniform
                      disabled={!nextVisit} onClick={() => navigateHistory(nextVisit)} aria-label="Forward">
                      <ChevronRight className="size-3.5" />
                    </Button>
                  </span>
                </Tooltip>
              </div>
            </>
          )}
          {settings.showTabs ? (
            <Tabs
              tabs={tabs}
              activeId={store.activeId}
              onSelect={openNote}
              onClose={closeTab}
              onCloseOthers={closeOtherTabs}
              onCloseRight={closeTabsToRight}
              onCloseAll={closeAllTabs}
              onNew={newNote}
            />
          ) : (
            <div data-tauri-drag-region className="h-full min-w-0 flex-1" />
          )}
          {activeNote && !previewTrashed && (
            <>
              {showSaveButton && (
                <Tooltip
                  content={tip(saveLabel, "⌘S")}
                  side="bottom"
                  compact
                >
                  <Button
                    color="secondary"
                    variant="ghost"
                    size="xs"
                    uniform
                    onClick={() => { void store.saveNote(activeNote.id); }}
                    aria-label={saveLabel}
                  >
                    {driveSaving
                      ? <Loader className="h-3.5 w-3.5 animate-spin text-[var(--noto-text-secondary)]" />
                      : (desktop || browserSyncReady) && pendingDriveSave
                        ? (
                          <svg viewBox="0 0 16 16" style={{ width: 15, height: 15 }} aria-hidden="true">
                            <circle cx="8" cy="8" r="4.5" fill={driveSaveFailed ? "#ef6461" : "#facc15"} />
                          </svg>
                        )
                        : (
                          <svg viewBox="0 0 24 24" style={{ width: 14, height: 14 }} aria-hidden="true">
                            <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" fill="#facc15" />
                          </svg>
                        )}
                  </Button>
                </Tooltip>
              )}
              <Tooltip content={tip(activeNote.locked ? "Unlock note" : "Lock note", shortcutKeys("lock-note"))} side="bottom" compact>
                <Button color="secondary" variant="ghost" size="xs" uniform onClick={() => store.toggleLock(activeNote.id)} aria-label={activeNote.locked ? "Unlock note" : "Lock note"}>
                  {activeNote.locked ? (
                    <svg className="h-3.5 w-3.5 text-[var(--noto-text)]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="4" y="11" width="16" height="10" rx="2.5" fill="currentColor" />
                      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
                    </svg>
                  ) : <Unlock className="h-3.5 w-3.5 text-[var(--noto-text-secondary)]" />}
                </Button>
              </Tooltip>
            </>
          )}
          <Menu
            forceOpen={moreMenuOpen}
            onOpen={() => setMoreMenuOpen(true)}
            onClose={() => setMoreMenuOpen(false)}
          >
            <Menu.Trigger>
              <Button color="secondary" variant="ghost" size="xs" uniform aria-label="More actions">
                <DotsHorizontal className="h-4 w-4 text-[var(--noto-text-secondary)]" />
              </Button>
            </Menu.Trigger>
            <Menu.Content side="bottom" align="end" sideOffset={5} minWidth={162}>
              {activeNote && !previewTrashed && (
                <>
                  <Menu.Item onSelect={() => store.toggleFavorite(activeNote.id)}>
                    <span className="flex w-full items-center gap-2 text-[11.5px]">
                      {activeNote.favorite
                        ? <HeartFilled className="h-3 w-3 shrink-0 text-amber-400" />
                        : <Heart className="h-3 w-3 shrink-0 text-[var(--noto-text)]/80" />}
                      <span className="flex-1">{activeNote.favorite ? "Unfavorite" : "Favorite"}</span>
                      <span className="text-[10px] text-[var(--noto-text-tertiary)]">F</span>
                    </span>
                  </Menu.Item>
                  <Menu.Item onSelect={() => store.togglePin(activeNote.id)}>
                    <span className="flex w-full items-center gap-2 text-[11.5px]">
                      {activeNote.pinned
                        ? <PinFilled className="h-3 w-3 shrink-0 text-[var(--noto-text)]/85" />
                        : <Pin className="h-3 w-3 shrink-0 text-[var(--noto-text)]/80" />}
                      <span className="flex-1">{activeNote.pinned ? "Unpin" : "Pin"}</span>
                      <span className="text-[10px] text-[var(--noto-text-tertiary)]">P</span>
                    </span>
                  </Menu.Item>
                  <Menu.Item onSelect={() => {
                    const curWide = activeNote.fullWidth !== undefined ? activeNote.fullWidth : settings.editorWidth === "wide";
                    store.setNoteWide(activeNote.id, !curWide);
                  }}>
                    <span className="flex w-full items-center gap-2 text-[11.5px]">
                      <ExpandLg className="h-3 w-3 shrink-0 text-[var(--noto-text)]/80" />
                      <span className="flex-1">Wide page</span>
                      {(activeNote.fullWidth !== undefined ? activeNote.fullWidth : settings.editorWidth === "wide")
                        ? <Check className="h-3 w-3 text-[var(--noto-text-secondary)]" />
                        : <span className="text-[10px] text-[var(--noto-text-tertiary)]">W</span>}
                    </span>
                  </Menu.Item>
                  <Menu.Item onSelect={() => store.toggleLock(activeNote.id)}>
                    <span className="flex w-full items-center gap-2 text-[11.5px]">
                      {activeNote.locked
                        ? <Lock className="h-3 w-3 shrink-0 text-[var(--noto-text)]/85" />
                        : <Unlock className="h-3 w-3 shrink-0 text-[var(--noto-text)]/80" />}
                      <span className="flex-1">{activeNote.locked ? "Unlock" : "Lock"}</span>
                      <span className="text-[10px] text-[var(--noto-text-tertiary)]">{shortcutKeys("lock-note")}</span>
                    </span>
                  </Menu.Item>
                  <Menu.Item onSelect={() => store.duplicateNote(activeNote.id)}>
                    <span className="flex w-full items-center gap-2 text-[11.5px]">
                      <ComposeEditSquare className="h-3 w-3 shrink-0 text-[var(--noto-text)]/80" />
                      <span className="flex-1">Duplicate</span>
                      <span className="text-[10px] text-[var(--noto-text-tertiary)]">D</span>
                    </span>
                  </Menu.Item>
                  <Menu.Item onSelect={() => {
                    const md = blocksToMarkdown(activeNote.title, activeNote.blocks);
                    void copyLinkText("Markdown", md);
                  }}>
                    <span className="flex w-full items-center gap-2 text-[11.5px]">
                      <Copy className="h-3 w-3 shrink-0 text-[var(--noto-text)]/80" />
                      <span className="flex-1">Copy Markdown</span>
                      <span className="text-[10px] text-[var(--noto-text-tertiary)]">C</span>
                    </span>
                  </Menu.Item>
                  <Menu.Item onSelect={exportMd}>
                    <span className="flex w-full items-center gap-2 text-[11.5px]">
                      <DownloadSimple className="h-3 w-3 shrink-0 text-[var(--noto-text)]/80" />
                      <span className="flex-1">Export .md</span>
                      <span className="text-[10px] text-[var(--noto-text-tertiary)]">E</span>
                    </span>
                  </Menu.Item>
                </>
              )}
              <Menu.Item disabled={!store.canLockAllNotes} onSelect={store.lockAllNotes}>
                <span className="flex w-full items-center gap-2 text-[11.5px]">
                  <Lock className="h-3 w-3 shrink-0 text-[var(--noto-text)]/80" />
                  <span className="flex-1">Lock all notes</span>
                  <span className="text-[10px] text-[var(--noto-text-tertiary)]">⌘⇧L</span>
                </span>
              </Menu.Item>
              <Menu.Item onSelect={() => store.setSettings({ autoSave: !autoSave })}>
                <span className="flex w-full items-center gap-2 text-[11.5px]">
                  <svg className="h-3 w-3 shrink-0 text-[var(--noto-text)]/80" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
                  </svg>
                  <span className="flex-1">Auto-save</span>
                  {autoSave
                    ? <Check className="h-3 w-3 text-[var(--noto-text-secondary)]" />
                    : <span className="text-[10px] text-[var(--noto-text-tertiary)]">S</span>}
                </span>
              </Menu.Item>
              <Menu.Item onSelect={() => store.setSettings({ showTabs: !settings.showTabs })}>
                <span className="flex w-full items-center gap-2 text-[11.5px]">
                  <Grid className="h-3 w-3 shrink-0 text-[var(--noto-text)]/80" />
                  <span className="flex-1">Show tabs</span>
                  {settings.showTabs
                    ? <Check className="h-3 w-3 text-[var(--noto-text-secondary)]" />
                    : <span className="text-[10px] text-[var(--noto-text-tertiary)]">T</span>}
                </span>
              </Menu.Item>
              <Menu.Separator />
              <Menu.Item onSelect={() => { void store.refreshNotes().then(() => toast("Refreshed")); }}>
                <span className="flex w-full items-center gap-2 text-[11.5px]">
                  <RotateCcw className="h-3 w-3 shrink-0 text-[var(--noto-text)]/80" />
                  <span className="flex-1">Refresh</span>
                  <span className="text-[10px] text-[var(--noto-text-tertiary)]">R</span>
                </span>
              </Menu.Item>
              {activeNote && !previewTrashed && (
                <>
                  <Menu.Separator />
                  <Menu.Item onSelect={() => deleteNote(activeNote.id)}>
                    <span className="flex w-full items-center gap-2 text-[11.5px] text-[#ef6461]">
                      <Trash className="h-3 w-3 shrink-0" />
                      <span className="flex-1">Delete</span>
                      <span className="text-[10px] opacity-70">⌘⌫</span>
                    </span>
                  </Menu.Item>
                </>
              )}
            </Menu.Content>
          </Menu>
          <Tooltip content={tip("New / open note", "⌘K")} side="bottom" compact>
            <Button color="secondary" variant="ghost" size="xs" uniform onClick={() => setActiveModal("search")} aria-label="Add note">
              <Plus className="h-4 w-4" />
            </Button>
          </Tooltip>
        </header>

        <div className="noto-canvas min-h-0 flex-1 overflow-y-auto">
          {previewTrashed ? (
            <div className="flex min-h-full flex-col">
              <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-[var(--noto-border)] bg-[var(--noto-canvas)]/95 px-5 py-2 backdrop-blur-sm">
                <div className="flex min-w-0 items-center gap-2 text-[12px] text-[var(--noto-text-secondary)]">
                  <Trash className="h-3.5 w-3.5 shrink-0 text-[var(--noto-text-tertiary)]" />
                  <span className="truncate">
                    Previewing trashed note · auto-deletes in{" "}
                    {Math.max(1, Math.ceil((previewTrashed.deletedAt + TRASH_TTL_MS - Date.now()) / 3_600_000))}h
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Button
                    color="secondary"
                    variant="soft"
                    size="xs"
                    onClick={() => {
                      const id = previewTrashed.id;
                      setPreviewTrashedId(null);
                      store.restoreNote(id);
                      toast.success("Restored note");
                    }}
                  >
                    <RotateCcw className="h-3 w-3" /> Restore
                  </Button>
                  <Button
                    color="danger"
                    variant="ghost"
                    size="xs"
                    onClick={() => {
                      const id = previewTrashed.id;
                      setPreviewTrashedId(null);
                      store.purgeNote(id);
                    }}
                  >
                    <Trash className="h-3 w-3" /> Delete forever
                  </Button>
                </div>
              </div>
              {previewTrashed.pendingRemote ? (
                <div className={editorLayoutClass(previewTrashed.fullWidth, settings.editorWidth)}>
                  <div className={cn(editorTitleClass, "truncate")} style={{ fontSize: `${settings.titleFontSize ?? 32}px` }}>
                    {previewTrashed.title.trim() || "Untitled"}
                  </div>
                  <div className="flex items-center gap-1.5 text-[13.5px] text-[var(--noto-text-tertiary)]">
                    <Loader className="h-3.5 w-3.5 animate-spin" />
                    <span>Loading…</span>
                  </div>
                </div>
              ) : (
                <Editor
                  key={`trash-${previewTrashed.id}-${store.refreshSeq}`}
                  note={previewTrashed}
                  settings={settings}
                  notes={store.notes}
                  onOpenNote={openNote}
                  onUnlockNote={() => {
                    const id = previewTrashed.id;
                    setPreviewTrashedId(null);
                    store.restoreNote(id);
                    toast.success("Restored note");
                  }}
                  onChange={() => {}}
                />
              )}
            </div>
          ) : activeNote ? (
            (activeNote.pendingRemote || store.hydratingId === activeNote.id) ? (
              <div className={editorLayoutClass(activeNote.fullWidth, settings.editorWidth)}>
                <div className={cn(editorTitleClass, "truncate")} style={{ fontSize: `${settings.titleFontSize ?? 32}px` }}>
                  {activeNote.title.trim() || "Untitled"}
                </div>
                <div className="flex items-center gap-1.5 text-[13.5px] text-[var(--noto-text-tertiary)]">
                  <Loader className="h-3.5 w-3.5 animate-spin" />
                  <span>Loading…</span>
                </div>
              </div>
            ) : (
              <Editor
                key={`${activeNote.id}-${store.refreshSeq}`}
                note={activeNote}
                settings={settings}
                autoFocusTitle={autoFocusTitle?.id === activeNote.id ? autoFocusTitle.seq : 0}
                notes={store.notes}
                onOpenNote={openNote}
                onCreateChild={store.createChildNote}
                onUnlockNote={() => store.toggleLock(activeNote.id)}
                onBulletStyle={(bulletStyle) => store.setSettings({ bulletStyle })}
                onChange={(title, body) => store.updateBlocks(activeNote.id, title, body)}
              />
            )
          ) : (
            <div className="flex min-h-full flex-1 flex-col items-center justify-center px-8 py-16 select-none fade-enter">
              <GrCommand className="mb-8 h-36 w-36 text-[var(--noto-text)]/[0.045]" aria-hidden />
              <div className="w-[264px] space-y-1">
                {[
                  { label: "New note", Icon: ComposeEditSquare, keys: shortcutKeys("new-note").split(" "), onClick: newNote },
                  { label: "Search notes", Icon: Search, keys: ["⌘", "K"], onClick: () => setActiveModal("search") },
                  { label: "Open Settings", Icon: SettingsCog, keys: ["⌘", ","], onClick: () => setActiveModal("settings") },
                ].map(({ label, Icon, keys, onClick }) => (
                  <button
                    key={label}
                    type="button"
                    onClick={onClick}
                    className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[12.5px] text-[var(--noto-text-secondary)] transition-colors hover:bg-[var(--noto-hover)] hover:text-[var(--noto-text)]"
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0 opacity-75" />
                    <span className="flex-1 text-left">{label}</span>
                    <span className="flex items-center gap-1">
                      {keys.map((k) => (
                        <kbd
                          key={k}
                          className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-[4px] border border-[var(--noto-border)] bg-[var(--noto-hover)] px-1.5 font-sans text-[11px] font-medium text-[var(--noto-text-secondary)]"
                        >
                          {k}
                        </kbd>
                      ))}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </main>

      <SearchPalette
        open={activeModal === "search"}
        translucent={settings.translucentSearch}
        notes={store.notes}
        noteIconDefault={settings.noteIcon}
        iconPlacement={settings.iconPlacement}
        tags={store.tags}
        primaryActionNote={quickPrefsPayload.primaryActionNote}
        onClose={() => setActiveModal((modal) => modal === "search" ? null : modal)}
        onOpen={openNote}
        onNew={createTitledNote}
      />
      <Suspense fallback={null}>
        <SettingsDialog
          open={activeModal === "settings"}
          settings={settings}
          onClose={() => setActiveModal((modal) => modal === "settings" ? null : modal)}
          onChange={store.setSettings}
          effectiveShortcut={effectiveShortcut}
          onApplyShortcut={applyShortcut}
          onExportMd={exportMd}
          onExportJson={exportJson}
          onImportJson={importJson}
          onReset={resetAll}
          emptyCount={emptyNotes.length}
          onDeleteEmptyNotes={deleteEmptyNotes}
          notes={store.notes}
          tags={store.tags}
          onAddTag={store.addTag}
          onRenameTag={store.renameTag}
          onSetTagIcon={store.setTagIcon}
          onSetTagColor={store.setTagColor}
          onUpdateTag={store.updateTag}
          onMoveTag={store.moveTag}
          onDeleteTag={(id) => {
            const undo = store.deleteTag(id);
            return undo;
          }}
          onToggleNoteTag={store.toggleNoteTag}
          googleAuth={store.auth}
          syncStatus={store.syncStatus}
          syncError={store.syncError}
          lastSyncedAt={store.lastSyncedAt}
          dataDir={store.dataDir}
          onLockAllNotes={store.lockAllNotes}
          canLockAllNotes={store.canLockAllNotes}
          onSyncNow={desktop || browserSyncReady ? () => { void store.syncDriveNow(); } : undefined}
          googleReconnect={needsGoogleReconnect}
          googleConfigured={desktop || !!browserGoogleClientId}
          online={online}
          onSignInGoogle={desktop ? undefined : async () => { await store.signInGoogle(browserGoogleClientId); }}
          onSignOutGoogle={desktop || store.auth ? () => { void store.signOutGoogle(); } : undefined}
          onChooseDataDir={desktop ? () => {
            void store.chooseDataDir().then((next) => {
              if (next) toast.success("Data folder updated");
            }).catch((e) => {
              toast.error(e instanceof Error ? e.message : "Could not change data folder");
            });
          } : undefined}
          updater={desktop ? updater : undefined}
          initialSection={settingsSection}
          onResetDataDir={desktop ? () => {
            void store.resetDataDir().then((next) => {
              if (next) toast.success("Data folder reset to default");
            });
          } : undefined}
        />
      </Suspense>
      {store.storageError && (
        <div role="alert" className="fixed bottom-3 left-1/2 z-50 w-max max-w-[90vw] -translate-x-1/2 rounded-lg bg-[var(--noto-elevated)] px-3 py-2 text-sm shadow-lg">
          {store.storageError}
        </div>
      )}
      {linkMenu && (() => {
        const resolvedBlockId = linkMenu.blockId
          ?? (activeNote && linkMenu.blockIdx !== undefined ? activeNote.blocks[linkMenu.blockIdx]?.id : undefined);
        const targetBlock = activeNote && !activeNote.locked && resolvedBlockId
          ? activeNote.blocks.find((blk) => blk.id === resolvedBlockId)
          : undefined;
        const canMutate = !!activeNote && !activeNote.locked && !!resolvedBlockId;
        const copyImageToClipboard = (src: string) => {
          void (async () => {
            try {
              const img = new Image();
              img.crossOrigin = "anonymous";
              await new Promise<void>((resolve, reject) => {
                img.onload = () => resolve();
                img.onerror = () => reject(new Error("load failed"));
                img.src = src;
              });
              const canvas = document.createElement("canvas");
              canvas.width = img.naturalWidth;
              canvas.height = img.naturalHeight;
              canvas.getContext("2d")?.drawImage(img, 0, 0);
              const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/png"));
              if (blob && typeof ClipboardItem !== "undefined") {
                await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
                toast("Copied image");
                return;
              }
            } catch { /* fallback to URL copy */ }
            if (/^https?:\/\//i.test(src)) {
              await navigator.clipboard.writeText(src).catch(() => {});
              toast("Copied image link");
            } else {
              toast.error("Could not copy image");
            }
          })();
          setLinkMenu(null);
        };
        const items: ContextMenuItem[] = linkMenu.kind === "image"
          ? [
              {
                label: "Copy", shortcut: "C", icon: <ClipboardCopy className="h-3 w-3" />,
                run: () => copyImageToClipboard(linkMenu.url),
              },
              ...(/^https?:\/\//i.test(linkMenu.url) ? [
                {
                  label: "Copy image link", shortcut: "L", icon: <Link className="h-3 w-3" />,
                  run: () => void copyLinkText("Link", linkMenu.url),
                },
              ] : []),
              {
                label: "Duplicate", shortcut: "D", icon: <Copy className="h-3 w-3" />,
                disabled: !(canMutate && resolvedBlockId),
                run: () => {
                  if (!resolvedBlockId) return;
                  window.dispatchEvent(new CustomEvent("noto:duplicate-block", { detail: { blockId: resolvedBlockId } }));
                  setLinkMenu(null);
                },
              },
            ]
          : [
              {
                label: "Open in browser", icon: <ExternalLink className="h-3 w-3" />,
                run: () => { void openExternal(linkMenu.url); setLinkMenu(null); },
              },
              {
                label: "Copy link", icon: <Copy className="h-3 w-3" />,
                run: () => void copyLinkText("Link", linkMenu.url),
              },
              {
                label: `Copy “${linkMenu.text.length > 24 ? `${linkMenu.text.slice(0, 24)}…` : linkMenu.text}”`,
                icon: <Text className="h-3 w-3" />,
                run: () => void copyLinkText("Text", linkMenu.text),
              },
              {
                label: "Search with Google", icon: <Search className="h-3 w-3" />,
                run: () => {
                  const q = linkMenu.text && linkMenu.text !== linkMenu.url ? linkMenu.text : linkMenu.url;
                  void openExternal(`https://www.google.com/search?q=${encodeURIComponent(q)}`);
                  setLinkMenu(null);
                },
              },
            ];
        items.push({
          label: linkMenu.kind === "image" ? "Delete" : "Remove link",
          shortcut: linkMenu.kind === "image" ? "⌫" : undefined,
          icon: <Trash className="h-3 w-3" />,
          danger: true,
          disabled: !(canMutate && resolvedBlockId),
          run: () => {
            if (!resolvedBlockId || !canMutate) return;
            if (linkMenu.kind === "image" || targetBlock?.type === "bookmark" || targetBlock?.type === "image") {
              window.dispatchEvent(new CustomEvent("noto:delete-block", { detail: { blockId: resolvedBlockId } }));
            } else {
              window.dispatchEvent(new CustomEvent("noto:remove-inline-link", { detail: { blockId: resolvedBlockId, url: linkMenu.url } }));
            }
            setLinkMenu(null);
          },
        });
        if (items.length === 0) return null;
        return (
          <LinkContextMenu
            x={linkMenu.x}
            y={linkMenu.y}
            kind={linkMenu.kind}
            items={items}
          />
        );
      })()}
      {zoomHud !== null && (
        <div className="pointer-events-none fixed right-4 top-12 z-40 rounded-md border noto-border bg-[var(--noto-elevated)]/90 px-2 py-0.5 font-mono text-[11px] text-[var(--noto-text-secondary)] backdrop-blur-md">
          {zoomHud}%
        </div>
      )}
      <Toaster
        position="bottom-center"
        duration={2400}
        toastOptions={{
          unstyled: true,
          className: "noto-toast",
        }}
      />
    </div>
  );
}

type ContextMenuItem = {
  label: string;
  shortcut?: string;
  icon: React.ReactNode;
  danger?: boolean;
  disabled?: boolean;
  sepBefore?: boolean;
  run: () => void;
};

function LinkContextMenu({ x, y, kind, items }: {
  x: number;
  y: number;
  kind: "link" | "image";
  items: ContextMenuItem[];
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const key = e.key.toLowerCase();
      const target = items.find((item) => {
        if (item.disabled || !item.shortcut) return false;
        if (item.shortcut === "⌫") return key === "backspace" || key === "delete";
        return item.shortcut.toLowerCase() === key;
      });
      if (!target) return;
      e.preventDefault();
      e.stopPropagation();
      target.run();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [items]);

  return (
    <div
      className="fixed z-[100] min-w-[148px] rounded-[10px] border noto-border bg-[var(--noto-elevated)]/95 p-[3px] text-[11.5px] shadow-2xl backdrop-blur-2xl fade-enter"
      style={{
        left: Math.min(x, window.innerWidth - 172),
        top: Math.min(y, window.innerHeight - 168),
      }}
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
      role="menu"
      aria-label={kind === "image" ? "Image actions" : "Link actions"}
    >
      {items.map((item) => (
        <div key={item.label}>
          {item.sepBefore && <div className="my-[3px] h-px bg-[var(--noto-border)]" />}
          <button
            type="button"
            disabled={item.disabled}
            title={item.disabled ? "Unlock note to edit" : undefined}
            onClick={item.run}
            className={cn(
              "flex w-full items-center gap-2 rounded-[6px] px-2 py-[5px] text-left leading-none transition-colors",
              item.disabled
                ? "cursor-default opacity-40"
                : "cursor-pointer hover:bg-[var(--noto-hover)]",
              item.danger ? "text-[#ef6461]" : "text-[var(--noto-text)]",
            )}
          >
            <span className={cn("shrink-0", item.danger ? "text-[#ef6461]" : "text-[var(--noto-text-secondary)]")}>{item.icon}</span>
            <span className="min-w-0 flex-1 truncate">{item.label}</span>
            {item.shortcut && (
              <span className={cn("text-[10px]", item.danger ? "opacity-70" : "text-[var(--noto-text-tertiary)]")}>
                {item.shortcut}
              </span>
            )}
          </button>
        </div>
      ))}
    </div>
  );
}
