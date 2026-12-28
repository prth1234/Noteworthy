import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { TRASH_TTL_MS, useStore } from "./lib/store";
import { adjacentNoteVisit, EMPTY_NOTE_HISTORY, recordNoteVisit, type NoteVisit } from "../../src/lib/noteHistory";
import { listenWorkspace, serveQuickSearch, type QuickAction } from "./lib/desktopSearch";
import { searchNotes, SearchPanel } from "./SearchPalette";
import type { QuickSearchReply } from "./QuickSearch";
import { useUpdater } from "./lib/updater";
import { Editor } from "./Editor";
import { GoogleLoginScreen } from "./GoogleLoginScreen";
import type { NoteSort } from "../../src/lib/types";
import {
  IconBookmarkOutline, IconCheck, IconChevron, IconCommand, IconCompose, IconCopy, IconDot, IconDots, IconFilter,
  IconHeart, IconLock, IconPin, IconPlus, IconRestore, IconSaved, IconSearch, IconSidebar, IconSort, IconSpinner, IconTag, IconTrash,
} from "./icons";
import { showReleaseNotes } from "../../src/lib/releaseNotes";
import "../../src/components/ReleaseNotes.css";
import { isIOS, useIsPhoneLayout } from "./lib/platform";

export function App() {
  const store = useStore();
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
    store.setActive(visit.noteId);
  }, [store.flushAutoSave, store.setActive]);

  const updater = useUpdater();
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
  const [sbOpen, setSbOpen] = useState(true);
  const [sbWidth, setSbWidth] = useState(() => {
    const v = Number(localStorage.getItem("noto.lite.sbWidth"));
    return v >= 200 && v <= 360 ? v : 264;
  });
  const [sbResizing, setSbResizing] = useState(false);
  const [zoom, setZoom] = useState(() => {
    const v = Number(localStorage.getItem("noto.lite.zoom"));
    return v >= 0.75 && v <= 1.5 ? v : 1;
  });
  const [zoomHud, setZoomHud] = useState<number | null>(null);
  const zoomTimer = useRef<number | null>(null);
  const sidebarFocusedRef = useRef(false);
  const showZoomHud = (z: number) => {
    if (zoomTimer.current) window.clearTimeout(zoomTimer.current);
    setZoomHud(Math.round(z * 100));
    zoomTimer.current = window.setTimeout(() => setZoomHud(null), 1200);
  };
  useEffect(() => {
    document.documentElement.style.zoom = String(zoom);
    try { localStorage.setItem("noto.lite.zoom", String(zoom)); } catch { /* quota */ }
  }, [zoom]);
  useEffect(() => {
    if (!("__TAURI_INTERNALS__" in window)) return;
    let unlisten: (() => void) | undefined;
    void import("@tauri-apps/api/event").then(async ({ listen }) => {
      unlisten = await listen("noto:check-updates", async () => {
        showToast("Checking for updates…");
        const upd = await updater.checkNow(false);
        if (upd) {
          showToast(`Update v${upd.version} ready — click Update in sidebar`);
        } else {
          showToast("You are on the latest version");
        }
      });
    }).catch(() => {});
    return () => { unlisten?.(); };
  }, [updater]);
  const [wide, setWide] = useState(() => localStorage.getItem("noto.lite.wide") === "1");
  const toggleWide = () => setWide((w) => {
    const next = !w;
    try { localStorage.setItem("noto.lite.wide", next ? "1" : "0"); } catch { /* quota */ }
    return next;
  });
  const [filter, setFilter] = useState<"all" | "favs" | string>("all");
  const [recentsFilter, setRecentsFilter] = useState<"top" | "child" | "all">("top");
  const [noteSort, setNoteSort] = useState<NoteSort>(() => {
    try {
      const saved = localStorage.getItem("noto.lite.noteSort");
      if (saved === "created-asc" || saved === "updated-desc" || saved === "title-asc") return saved;
    } catch { /* Use the default when storage is unavailable. */ }
    return "created-desc";
  });
  const [recentsMenu, setRecentsMenu] = useState<{ x: number; y: number; kind: "filter" | "sort" } | null>(null);
  const [tagPicker, setTagPicker] = useState<{ tagId: string; x: number; y: number } | null>(null);
  const [tagPickerQ, setTagPickerQ] = useState("");
  const [newTagOpen, setNewTagOpen] = useState(false);
  const [newTagName, setNewTagName] = useState("");
  const [palette, setPalette] = useState(false);
  const [palQ, setPalQ] = useState("");
  const [paletteSession, setPaletteSession] = useState(0);
  const [modHeld, setModHeld] = useState(false);
  const [focusTitle, setFocusTitle] = useState<{ id: string; seq: number } | null>(null);
  const [toastMsg, setToastMsg] = useState<{ msg: string; actionLabel?: string; onAction?: () => void } | null>(null);
  const [menu, setMenu] = useState<{ noteId: string; x: number; y: number; toolbar: boolean } | null>(null);
  const tagInputRef = useRef<HTMLInputElement | null>(null);
  const palInputRef = useRef<HTMLInputElement | null>(null);
  const toastTimer = useRef<number | null>(null);

  const showToast = (msg: string, actionLabel?: string, onAction?: () => void) => {
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    setToastMsg({ msg, actionLabel, onAction });
    toastTimer.current = window.setTimeout(() => setToastMsg(null), actionLabel ? 3600 : 1600);
  };

  const authSyncError = /expired|revoked|401|403|not granted|sign in/i.test(store.syncError ?? "");

  useEffect(() => {
    if (store.syncError) {
      if (authSyncError) {
        showToast("Google session expired — sign in again.", "Sign in", () => { void store.signOutGoogle(); });
      } else {
        showToast(`Google Drive sync failed: ${store.syncError}`, "Retry", () => { void store.syncDriveNow(); });
      }
    }
  }, [store.syncError, authSyncError]);

  const visibleNotes = useMemo(() => {
    const filtered = store.notes.filter((n) => {
      if (filter === "favs") return n.favorite;
      if (filter.startsWith("tag:")) return n.tags.includes(filter.slice(4));
      if (recentsFilter === "top") return !n.parentId;
      if (recentsFilter === "child") return !!n.parentId;
      return true;
    });
    const sorted = [...filtered].sort((a, b) => {
      if (noteSort === "created-asc") return a.createdAt - b.createdAt;
      if (noteSort === "updated-desc") return b.updatedAt - a.updatedAt;
      if (noteSort === "title-asc") return (a.title.trim() || "Untitled").localeCompare(b.title.trim() || "Untitled");
      return b.createdAt - a.createdAt;
    });
    return sorted.sort((a, b) => Number(b.pinned) - Number(a.pinned));
  }, [store.notes, filter, recentsFilter, noteSort]);

  useEffect(() => {
    try { localStorage.setItem("noto.lite.noteSort", noteSort); } catch { /* The current selection still applies. */ }
  }, [noteSort]);

  const deleteVisibleNote = (id: string) => {
    const index = visibleNotes.findIndex((note) => note.id === id);
    const neighbor = visibleNotes[index + 1] ?? visibleNotes[index - 1];
    store.deleteNote(id, index < 0 ? undefined : neighbor?.id ?? null);
  };

  const palResults = useMemo(() => searchNotes(store.notes, store.tags, palQ), [store.notes, store.tags, palQ]);

  const openNote = useCallback((id: string) => {
    if (id !== store.activeId) store.flushAutoSave();
    store.setActive(id);
    if (isPhone) {
      setSwipeOffset(null);
      setPhoneScreen("editor");
    }
  }, [store.activeId, store.flushAutoSave, store.setActive, isPhone]);

  const handlePhoneTouchStart = useCallback((e: TouchEvent) => {
    if (!isPhone || phoneScreen !== "editor" || e.touches.length !== 1) return;
    const t = e.touches[0];
    const target = e.target as HTMLElement | null;
    const fromLeftEdge = t.clientX <= 42;
    if (!fromLeftEdge && target?.closest?.("table, pre, .table-wrap")) return;
    swipeRef.current = {
      startX: t.clientX,
      startY: t.clientY,
      startTime: Date.now(),
      active: false,
      cancelled: false,
      lastDx: 0,
    };
  }, [isPhone, phoneScreen]);

  const handlePhoneTouchMove = useCallback((e: TouchEvent) => {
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
  }, [store.flushAutoSave]);

  const handleNew = () => {
    store.flushAutoSave();
    const id = store.createNote();
    setFilter("all");
    setPalette(false);
    setFocusTitle((prev) => ({ id, seq: (prev?.seq ?? 0) + 1 }));
    if (isPhone) setPhoneScreen("editor");
  };

  const listScrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!store.activeId || !sbOpen) return;
    const raf = requestAnimationFrame(() => {
      const container = listScrollRef.current;
      if (!container) return;
      const el = container.querySelector<HTMLElement>(`[data-sidebar-note="${CSS.escape(store.activeId!)}"]`);
      if (!el) return;
      const cRect = container.getBoundingClientRect();
      const eRect = el.getBoundingClientRect();
      if (cRect.height === 0) return;
      if (eRect.top >= cRect.top && eRect.bottom <= cRect.bottom) return;
      container.scrollTop = Math.max(0, container.scrollTop + (eRect.top - cRect.top) - (cRect.height - eRect.height) / 2);
    });
    return () => cancelAnimationFrame(raf);
  }, [store.activeId, sbOpen, visibleNotes.length]);

  // Global keyboard shortcuts (⌘N, ⌘K, ⌘B, ⌘1–9)
  useEffect(() => {
    const onDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (e.key === "Meta" || e.key === "Control") {
        if (!e.altKey && !e.shiftKey) setModHeld(true);
      }
      if (!mod) return;
      if (!e.altKey && !e.shiftKey && !e.isComposing && (e.key === "[" || e.key === "]")) {
        e.preventDefault();
        if (!e.repeat && !palette) navigateHistory(e.key === "[" ? previousVisit : nextVisit);
        return;
      }
      if (!e.altKey && (e.key === "=" || e.key === "+")) {
        e.preventDefault();
        setZoom((z) => {
          const next = Math.min(1.5, Math.round((z + 0.05) * 100) / 100);
          showZoomHud(next);
          return next;
        });
        return;
      }
      if (!e.altKey && (e.key === "-" || e.key === "_")) {
        e.preventDefault();
        setZoom((z) => {
          const next = Math.max(0.75, Math.round((z - 0.05) * 100) / 100);
          showZoomHud(next);
          return next;
        });
        return;
      }
      if (!e.altKey && !e.shiftKey && e.key === "0") {
        e.preventDefault();
        setZoom(1);
        showZoomHud(1);
        return;
      }
      const k = e.key.toLowerCase();
      if (k === "k" || (k === "h" && !e.shiftKey && !e.altKey)) { e.preventDefault(); setPalette((v) => !v); setPalQ(""); setPaletteSession((n) => n + 1); return; }
      if (k === "s" && !e.shiftKey && !e.altKey && store.activeId) { e.preventDefault(); void store.saveNote(store.activeId); return; }
      if (k === "l" && !e.shiftKey && !e.altKey && store.activeId) { e.preventDefault(); store.toggleLock(store.activeId); return; }
      if (k === "l" && e.shiftKey && !e.altKey && store.canLockAllNotes) { e.preventDefault(); store.lockAllNotes(); return; }
      if (k === "n" || (k === "t" && !e.shiftKey && !e.altKey)) { e.preventDefault(); handleNew(); return; }
      if (k === "b") {
        const s = window.getSelection();
        if (s && !s.isCollapsed && s.toString().length > 0) return;
        e.preventDefault();
        setSbOpen((v) => !v);
        return;
      }
      if ((e.key === "Backspace" || e.key === "Delete") && store.activeId) {
        const t = e.target as HTMLElement | null;
        const editing = !!t?.closest?.("input, textarea, select, [contenteditable]");
        if (!e.repeat && !editing && sidebarFocusedRef.current) {
          e.preventDefault();
          sidebarFocusedRef.current = false;
          const id = store.activeId;
          const title = store.notes.find((n) => n.id === id)?.title.trim() || "Untitled";
          deleteVisibleNote(id);
          showToast(`Moved “${title}” to Trash`, "Restore", () => {
            store.restoreNote(id);
            showToast("Restored note");
          });
          return;
        }
      }
      if (!e.altKey && !e.shiftKey && e.key >= "1" && e.key <= "9") {
        const target = visibleNotes[Number(e.key) - 1];
        if (target) { e.preventDefault(); store.setActive(target.id); }
      }
      if (!mod && !e.altKey && !e.shiftKey && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
        const focusedNote = (e.target as HTMLElement | null)?.closest?.<HTMLElement>("[data-sidebar-note]");
        if (focusedNote) {
          const curId = focusedNote.getAttribute("data-sidebar-note");
          const curIdx = visibleNotes.findIndex((n) => n.id === curId);
          if (curIdx >= 0) {
            const next = visibleNotes[curIdx + (e.key === "ArrowDown" ? 1 : -1)];
            if (next) {
              e.preventDefault();
              store.setActive(next.id);
              requestAnimationFrame(() => {
                document.querySelector<HTMLElement>(`[data-sidebar-note="${CSS.escape(next.id)}"]`)?.focus();
              });
            }
          }
        }
      }
    };
    const onUp = (e: KeyboardEvent) => { if (!e.metaKey && !e.ctrlKey) setModHeld(false); };
    const clear = () => setModHeld(false);
    const onPointerDown = (e: PointerEvent) => {
      const t = e.target as HTMLElement | null;
      const inInput = !!t?.closest?.("input, textarea, select, [contenteditable]");
      sidebarFocusedRef.current = !inInput && !!t?.closest?.("aside.sidebar");
    };
    const onFocusIn = (e: FocusEvent) => {
      const t = e.target as HTMLElement | null;
      if (t?.closest?.("input, textarea, select, [contenteditable]")) {
        sidebarFocusedRef.current = false;
      }
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("focusin", onFocusIn, true);
    window.addEventListener("keydown", onDown);
    window.addEventListener("keyup", onUp);
    window.addEventListener("blur", clear);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("focusin", onFocusIn, true);
      window.removeEventListener("keydown", onDown);
      window.removeEventListener("keyup", onUp);
      window.removeEventListener("blur", clear);
    };
  }, [visibleNotes, store.activeId, palette, navigateHistory, previousVisit, nextVisit]);

  useEffect(() => listenWorkspace("noto:quick-open", () => {
    setPalette(true);
    setPalQ("");
    setPaletteSession((n) => n + 1);
    requestAnimationFrame(() => palInputRef.current?.focus());
  }), []);

  useEffect(() => listenWorkspace("noto:workspace-hidden", () => {
    store.flushAutoSave();
    setPalette(false);
  }), [store.flushAutoSave]);

  const quickSearch = useRef<(query: string) => QuickSearchReply>(() => ({ results: [], tags: [] }));
  quickSearch.current = (query) => ({
    results: store.auth?.accessToken ? searchNotes(store.notes, store.tags, query) : [],
    tags: store.tags,
  });
  useEffect(() => serveQuickSearch((query) => quickSearch.current(query)), []);

  const onQuickAction = useRef<(action: QuickAction) => void>(() => {});
  onQuickAction.current = ({ action, id }) => {
    if (!store.auth?.accessToken) return;
    if (action === "open" && id && store.notes.some((note) => note.id === id)) store.setActive(id);
    else if (action === "create") handleNew();
    else if (action === "open-empty") {
      setPalette(false);
      store.setActive(null);
    }
  };
  useEffect(() => listenWorkspace<QuickAction>("noto:quick-action", (action) => onQuickAction.current(action)), []);

  useEffect(() => {
    if (!menu && !recentsMenu && !tagPicker) return;
    const close = () => { setMenu(null); setRecentsMenu(null); setTagPicker(null); setTagPickerQ(""); };
    const onMenuKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.altKey) return;
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); return; }
      if (!menu) return;
      const targetNote = store.notes.find((n) => n.id === menu.noteId);
      if (!targetNote) return;
      const mod = e.metaKey || e.ctrlKey;
      const k = e.key.toLowerCase();
      if (!mod && !e.shiftKey) {
        if (k === "f") {
          e.preventDefault(); e.stopPropagation();
          store.toggleFavorite(targetNote.id);
          setMenu(null);
        } else if (k === "p") {
          e.preventDefault(); e.stopPropagation();
          store.togglePin(targetNote.id);
          setMenu(null);
        } else if (k === "w") {
          e.preventDefault(); e.stopPropagation();
          store.setNoteWide(targetNote.id, !targetNote.wide);
          setMenu(null);
        } else if (k === "d") {
          e.preventDefault(); e.stopPropagation();
          store.duplicateNote(targetNote.id);
          setMenu(null);
          showToast("Duplicated note");
        } else if (k === "c") {
          e.preventDefault(); e.stopPropagation();
          void navigator.clipboard.writeText(`# ${targetNote.title.trim() || "Untitled"}\n\n${targetNote.body}`).catch(() => {});
          setMenu(null);
        } else if (k === "r") {
          e.preventDefault(); e.stopPropagation();
          setMenu(null);
          void store.refreshNotes().then(() => showToast("Refreshed"));
        } else if (k === "s" && menu.toolbar) {
          e.preventDefault(); e.stopPropagation();
          store.setAutoSave(!store.autoSave);
          setMenu(null);
        }
        return;
      }
      if (mod && !e.shiftKey && k === "l") {
        e.preventDefault(); e.stopPropagation();
        store.toggleLock(targetNote.id);
        setMenu(null);
      } else if (mod && e.shiftKey && k === "l" && menu.toolbar && store.canLockAllNotes) {
        e.preventDefault(); e.stopPropagation();
        store.lockAllNotes();
        setMenu(null);
      } else if (mod && !e.shiftKey && (e.key === "Backspace" || e.key === "Delete")) {
        e.preventDefault(); e.stopPropagation();
        const id = targetNote.id;
        const title = targetNote.title.trim() || "Untitled";
        deleteVisibleNote(id);
        setMenu(null);
        showToast(`Moved “${title}” to Trash`, "Restore", () => {
          store.restoreNote(id);
          showToast("Restored note");
        });
      }
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", onMenuKey, true);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", onMenuKey, true);
    };
  }, [menu, recentsMenu, tagPicker, store.autoSave, store.notes]);

  useEffect(() => { if (newTagOpen) requestAnimationFrame(() => tagInputRef.current?.focus()); }, [newTagOpen]);
  useEffect(() => { if (palette) requestAnimationFrame(() => palInputRef.current?.focus()); }, [palette]);

  const openMenuAt = (noteId: string, e: MouseEvent, toolbar = false) => {
    e.stopPropagation();
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setMenu({ noteId, toolbar, x: Math.min(window.innerWidth - 180, r.left), y: Math.min(window.innerHeight - 240, r.bottom + 4) });
  };

  const canShowReleaseNotes = store.authLoaded && !!store.auth?.accessToken && !palette;
  useEffect(() => {
    if (canShowReleaseNotes) return showReleaseNotes("aer");
  }, [canShowReleaseNotes]);

  if (store.authLoaded && !store.auth?.accessToken) {
    return (
      <GoogleLoginScreen
        appName="Noteworthy Aer"
        initialClientId={store.auth?.clientId ?? ""}
        initialClientSecret={store.auth?.clientSecret ?? ""}
        onSignIn={store.signInGoogle}
      />
    );
  }

  const menuNote = menu ? store.notes.find((n) => n.id === menu.noteId) ?? null : null;

  const effectiveWide = store.activeNote?.wide !== undefined && store.activeNote?.wide !== null ? store.activeNote.wide : wide;
  const shellClasses = [
    "shell",
    sbOpen ? "" : "collapsed",
    effectiveWide ? "wide" : "",
    isPhone ? `phone phone-${phoneScreen}` : "",
  ].filter(Boolean).join(" ");
  const activeSaving = !!store.activeNote && store.syncStatus === "syncing" && store.updatingNoteIds.has(store.activeNote.id);
  const activeDirty = !!store.activeNote && store.updatingNoteIds.has(store.activeNote.id);
  const phoneSwipeProgress = isPhone && swipeOffset !== null
    ? Math.min(1, Math.max(0, swipeOffset / (typeof window !== "undefined" ? window.innerWidth : 390)))
    : null;
  const sidebarPhoneStyle = isPhone
    ? phoneSwipeProgress !== null
      ? { width: "100%", transform: `translate3d(${-26 * (1 - phoneSwipeProgress)}%, 0, 0)`, transition: "none" }
      : { width: "100%" }
    : { width: sbOpen ? sbWidth : 0 };
  const mainPhoneStyle = isPhone && swipeOffset !== null
    ? { transform: `translate3d(${swipeOffset}px, 0, 0)`, transition: "none" }
    : undefined;
  return (
    <div class={shellClasses}>
      {/* Sidebar */}
      <aside class={`sidebar${sbResizing ? " resizing" : ""}`} style={sidebarPhoneStyle}>
        {!isPhone && (
          <div class="sb-top" data-tauri-drag-region>
            <span class="traffic-pad" data-tauri-drag-region />
            <button type="button" class="icon-btn" title="Hide sidebar (⌘B)" onClick={() => setSbOpen(false)}>
              <IconSidebar />
            </button>
            <span class="drag-fill" data-tauri-drag-region />
          </div>
        )}

        <div class="brand-row">
          <div class="brand">Noteworthy</div>
          {isPhone && (
            <div class="phone-head-actions">
              <button
                type="button"
                class={`icon-btn phone-icon-btn ${palette ? "active" : ""}`}
                aria-label="Search notes"
                onClick={() => { setPalette(true); setPalQ(""); setPaletteSession((n) => n + 1); }}
              >
                <IconSearch />
              </button>
              <button
                type="button"
                class={`icon-btn phone-icon-btn ${filter === "favs" ? "active" : ""}`}
                aria-label="Favorites"
                onClick={() => setFilter(filter === "favs" ? "all" : "favs")}
              >
                <IconHeart filled={filter === "favs"} />
              </button>
              <button
                type="button"
                class={`icon-btn phone-icon-btn ${filter === "trash" ? "active" : ""}`}
                aria-label="Trash"
                onClick={() => setFilter(filter === "trash" ? "all" : "trash")}
              >
                <IconTrash size={14} />
              </button>
              <button
                type="button"
                class="icon-btn phone-icon-btn"
                aria-label="New note"
                onClick={handleNew}
              >
                <IconCompose />
              </button>
            </div>
          )}
        </div>

        {!isPhone && (
          <div class="sb-actions">
            <button type="button" class="nav-btn" onClick={handleNew}>
              <IconCompose class="ico" /><span class="lbl">New note</span><span class="kbd-hint">⌘N</span>
            </button>
            <button type="button" class="nav-btn" onClick={() => { setPalette(true); setPalQ(""); setPaletteSession((n) => n + 1); }}>
              <IconSearch class="ico" /><span class="lbl">Search</span><span class="kbd-hint">⌘K</span>
            </button>
            <button type="button" class={`nav-btn ${filter === "favs" ? "active" : ""}`} onClick={() => setFilter(filter === "favs" ? "all" : "favs")}>
              <IconHeart class="ico" filled={filter === "favs"} /><span class="lbl">Favorites</span>
            </button>
            {store.trashedNotes.length > 0 && (
              <button type="button" class={`nav-btn ${filter === "trash" ? "active" : ""}`} onClick={() => setFilter(filter === "trash" ? "all" : "trash")}>
                <IconTrash size={14} class="ico" /><span class="lbl">Trash</span>
                <span class="kbd-hint">{store.trashedNotes.length}</span>
              </button>
            )}
          </div>
        )}

        {/* Tags section — minimal inline create & delete */}
        <div class="sb-sec-head">
          <span>Tags</span>
          <button type="button" class="sb-sec-btn" title="New tag" onClick={() => setNewTagOpen((v) => !v)}>
            <IconPlus size={12} />
          </button>
        </div>
        {newTagOpen && (
          <div class="tag-input-wrap">
            <input
              ref={tagInputRef}
              class="tag-input"
              value={newTagName}
              placeholder="Tag name + Enter…"
              onInput={(e) => setNewTagName((e.currentTarget as HTMLInputElement).value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && newTagName.trim()) {
                  store.addTag(newTagName);
                  setNewTagName("");
                  setNewTagOpen(false);
                } else if (e.key === "Escape") {
                  setNewTagOpen(false);
                }
              }}
              onBlur={() => { if (!newTagName.trim()) setNewTagOpen(false); }}
            />
          </div>
        )}
        {store.tags.length > 0 && (
          <div class="sb-actions" style={{ paddingTop: 0 }}>
            {store.tags.map((t) => {
              const key = `tag:${t.id}`;
              const active = filter === key;
              const assignedCount = store.notes.reduce((acc, n) => acc + (n.tags.includes(t.id) ? 1 : 0), 0);
              return (
                <div key={t.id} class={`note-row ${active ? "active" : ""}`} onClick={() => setFilter(active ? "all" : key)}>
                  <IconTag size={12} class="ico" />
                  <span class="title">{t.name}</span>
                  {assignedCount > 0 && (
                    <span class="kbd-hint" style={{ fontSize: 10.5, marginRight: 2 }}>{assignedCount}</span>
                  )}
                  <button
                    type="button"
                    class="dots"
                    title={`Assign notes to ${t.name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                      setTagPicker((cur) => cur?.tagId === t.id ? null : { tagId: t.id, x: r.right + 6, y: r.top });
                      setTagPickerQ("");
                    }}
                  >
                    <IconDots size={12} />
                  </button>
                  <button
                    type="button"
                    class="dots"
                    title="Delete tag"
                    onClick={(e) => { e.stopPropagation(); store.deleteTag(t.id); if (active) setFilter("all"); if (tagPicker?.tagId === t.id) setTagPicker(null); }}
                  >
                    <IconTrash size={11} />
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {/* Recents / Trash */}
        <div class="sb-sec-head">
          <span>
            {filter === "trash"
              ? "Trash · 24h"
              : filter === "favs"
                ? "Favorites"
                : filter.startsWith("tag:")
                  ? (store.tags.find((t) => `tag:${t.id}` === filter)?.name ?? "Tag")
                  : "Recents"}
          </span>
          {filter === "trash" ? (
            <div style={{ display: "flex", gap: 8 }}>
              {store.trashedNotes.length > 0 && (
                <button type="button" style={{ fontSize: 11, color: "var(--danger)" }} onClick={() => { store.emptyTrash(); setFilter("all"); }}>Empty</button>
              )}
              <button type="button" style={{ fontSize: 11, color: "var(--text-2)" }} onClick={() => setFilter("all")}>Done</button>
            </div>
          ) : filter !== "all" ? (
            <button type="button" style={{ fontSize: 11, color: "var(--text-2)" }} onClick={() => setFilter("all")}>All</button>
          ) : (
            <div style={{ display: "flex", gap: 2 }}>
              {(["filter", "sort"] as const).map((kind) => (
                <button
                  key={kind}
                  type="button"
                  aria-label={kind === "filter" ? "Filter Recents" : "Sort Recents"}
                  title={kind === "filter"
                    ? (recentsFilter === "top" ? "Top-level notes" : recentsFilter === "child" ? "Child notes" : "All notes")
                    : "Sort Recents"}
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    const r = e.currentTarget.getBoundingClientRect();
                    const width = kind === "sort" ? 190 : 164;
                    setRecentsMenu((cur) => cur?.kind === kind ? null : {
                      kind,
                      x: Math.max(8, Math.min(r.right - width, window.innerWidth - width - 8)),
                      y: r.bottom + 4,
                    });
                  }}
                  style={{
                    display: "flex", alignItems: "center", justifyContent: "center",
                    width: 18, height: 18, borderRadius: 4,
                    color: kind === "filter"
                      ? (recentsFilter !== "top" ? "var(--text)" : "var(--text-3)")
                      : "var(--text-3)",
                  }}
                >
                  {kind === "filter" ? <IconFilter size={12} /> : <IconSort size={12} />}
                </button>
              ))}
            </div>
          )}
        </div>
        {recentsMenu && (
          <div
            class="menu"
            style={{ left: recentsMenu.x, top: recentsMenu.y, width: recentsMenu.kind === "sort" ? 190 : 164 }}
            onMouseDown={(e) => e.stopPropagation()}
          >
            {recentsMenu.kind === "filter" ? (
              (
                [
                  { id: "top", label: "Top-level notes" },
                  { id: "child", label: "Child notes" },
                  { id: "all", label: "All notes" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  class="menu-item"
                  onClick={() => { setRecentsFilter(opt.id); setRecentsMenu(null); }}
                >
                  <span class="m-lbl">{opt.label}</span>
                  {recentsFilter === opt.id && <IconCheck size={11} />}
                </button>
              ))
            ) : (
              (
                [
                  { id: "created-desc", label: "Date added (newest)" },
                  { id: "created-asc", label: "Date added (oldest)" },
                  { id: "updated-desc", label: "Date modified" },
                  { id: "title-asc", label: "Name (A–Z)" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  class="menu-item"
                  onClick={() => { setNoteSort(opt.id); setRecentsMenu(null); }}
                >
                  <span class="m-lbl">{opt.label}</span>
                  {noteSort === opt.id && <IconCheck size={11} />}
                </button>
              ))
            )}
          </div>
        )}

        <div ref={listScrollRef} class="sb-list">
          {filter === "trash" ? (
            store.trashedNotes.map((n) => {
              const hrs = Math.max(1, Math.ceil(((n.deletedAt ?? 0) + TRASH_TTL_MS - Date.now()) / 3_600_000));
              return (
                <div key={n.id} class="note-row">
                  <span class="title">{n.title.trim() || "Untitled"}</span>
                  <span class="trash-ttl">{hrs}h</span>
                  <span class="trash-acts">
                    <button type="button" class="dots" style={{ opacity: 1 }} title="Restore" onClick={() => { store.restoreNote(n.id); showToast("Restored note"); }}>
                      <IconRestore size={11} />
                    </button>
                    <button type="button" class="dots" style={{ opacity: 1, color: "var(--danger)" }} title="Delete forever" onClick={() => store.purgeNote(n.id)}>
                      <IconTrash size={11} />
                    </button>
                  </span>
                </div>
              );
            })
          ) : (
            visibleNotes.map((n, i) => {
              const active = store.activeId === n.id;
              const isMenu = menu?.noteId === n.id;
              const saving = store.syncStatus === "syncing" && store.updatingNoteIds.has(n.id);
              return (
                <div
                  key={n.id}
                  data-sidebar-note={n.id}
                  tabIndex={0}
                  class={`note-row ${active ? "active" : ""} ${isMenu ? "menu-open" : ""}`}
                  onClick={() => openNote(n.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") { store.setActive(n.id); return; }
                    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                      e.preventDefault();
                      const nextIdx = Math.max(0, Math.min(visibleNotes.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)));
                      const next = visibleNotes[nextIdx];
                      if (!next) return;
                      store.setActive(next.id);
                      requestAnimationFrame(() => {
                        (document.querySelector(`[data-sidebar-note="${CSS.escape(next.id)}"]`) as HTMLElement | null)?.focus();
                      });
                    }
                  }}
                >
                  <span class="title">{n.title.trim() || "Untitled"}</span>
                  {modHeld && i < 9 ? (
                    <span class="num-badge">{i + 1}</span>
                  ) : (
                    <>
                      {store.updatingNoteIds.has(n.id) && (!store.autoSave || saving || store.syncStatus === "error") && (
                        <span
                          title={saving ? "Saving to Drive…" : store.syncStatus === "error" ? "Save failed" : "Unsaved"}
                          aria-label={saving ? "Saving to Drive…" : store.syncStatus === "error" ? "Save failed" : "Unsaved"}
                          style={{ display: "inline-flex", alignItems: "center", color: saving ? "var(--text-2)" : undefined }}
                        >
                          {saving ? <IconSpinner size={13} /> : <IconDot size={15} color={store.syncStatus === "error" ? "#ef6461" : "#facc15"} />}
                        </span>
                      )}
                      {n.favorite && <IconHeart size={11} class="fav-dot" filled />}
                      {n.pinned && <IconPin size={12} filled class="pin-dot" />}
                      <button type="button" class="dots" onClick={(e) => openMenuAt(n.id, e)} aria-label="Note actions">
                        <IconDots size={13} />
                      </button>
                    </>
                  )}
                </div>
              );
            })
          )}
        </div>

        <div class="sb-foot">
          <button
            type="button"
            title={
              store.syncStatus === "error"
                ? authSyncError
                  ? "Google session expired — tap to sign in again"
                  : `Drive sync failed: ${store.syncError ?? "Unknown error"} — click to retry`
                : store.auth?.accessToken
                  ? `Signed in as ${store.auth.email}${store.lastSyncedAt ? ` · Last synced ${new Date(store.lastSyncedAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}` : ""} — click to sign out`
                  : "Sign in with Google"
            }
            onClick={() => {
              if (store.syncStatus === "error" && !authSyncError) void store.syncDriveNow();
              else void store.signOutGoogle();
            }}
            style={{
              color: store.syncStatus === "error" ? "#f87171" : "inherit",
              opacity: store.syncStatus === "syncing" || store.syncStatus === "error" ? 1 : 0.7,
            }}
          >
            {store.syncStatus === "error"
              ? authSyncError ? "Sign in again" : "Sync failed · Retry"
              : store.syncStatus === "syncing"
                ? "Syncing…"
                : store.auth?.accessToken
                  ? "Synced"
                  : "Aer"}
          </button>
          {store.auth?.accessToken && store.syncStatus === "error" && !authSyncError && (
            <button
              type="button"
              title={`Signed in as ${store.auth.email} — tap to sign out`}
              onClick={() => { void store.signOutGoogle(); }}
              style={{ opacity: 0.75 }}
            >
              Sign out
            </button>
          )}
          {updater.status === "available" && (
            <button
              type="button"
              title={`Install v${updater.version} & relaunch`}
              onClick={() => { void updater.installNow(); }}
              style={{ color: "#4ade80", opacity: 1 }}
            >
              Update v{updater.version}
            </button>
          )}
          {updater.status === "downloading" && (
            <span
              class="aer-progress"
              role="progressbar"
              aria-label="Downloading update"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={updater.progress ?? 0}
            >
              <span class="aer-progress-track">
                <span
                  class="aer-progress-fill"
                  style={{ width: `${Math.max(6, Math.min(100, updater.progress ?? 0))}%` }}
                />
              </span>
              <span class="aer-progress-pct">{updater.progress ?? 0}%</span>
            </span>
          )}
          <span>{store.notes.length} {store.notes.length === 1 ? "note" : "notes"}</span>
        </div>
        <div
          class="sb-resize"
          role="separator"
          aria-orientation="vertical"
          onMouseDown={(e) => {
            e.preventDefault();
            setSbResizing(true);
            const startX = e.clientX;
            const startW = sbWidth;
            let latest = startW;
            const onMove = (ev: MouseEvent) => {
              latest = Math.min(360, Math.max(200, startW + (ev.clientX - startX)));
              setSbWidth(latest);
            };
            const onUp = () => {
              setSbResizing(false);
              try { localStorage.setItem("noto.lite.sbWidth", String(latest)); } catch { /* quota */ }
              window.removeEventListener("mousemove", onMove);
              window.removeEventListener("mouseup", onUp);
            };
            window.addEventListener("mousemove", onMove);
            window.addEventListener("mouseup", onUp);
          }}
        />
      </aside>

      {/* Main canvas */}
      <main
        class="main"
        style={mainPhoneStyle}
        onTouchStart={handlePhoneTouchStart}
        onTouchMove={handlePhoneTouchMove}
        onTouchEnd={handlePhoneTouchEnd}
        onTouchCancel={handlePhoneTouchEnd}
      >
        <header class="topbar" data-tauri-drag-region={!isPhone || undefined}>
          {isPhone ? (
            <>
              <button
                type="button"
                class="phone-back-btn"
                aria-label="Back to notes"
                onClick={() => { store.flushAutoSave(); setPhoneScreen("list"); }}
              >
                <IconChevron direction="left" size={20} />
                <span>Notes</span>
              </button>
              <button
                type="button"
                class="icon-btn phone-icon-btn"
                aria-label="Search"
                onClick={() => { setPalette(true); setPalQ(""); setPaletteSession((n) => n + 1); }}
              >
                <IconSearch />
              </button>
            </>
          ) : (
            <>
              {!sbOpen && (
                <>
                  <button type="button" class="icon-btn" title="Show sidebar (⌘B)" onClick={() => setSbOpen(true)}><IconSidebar /></button>
                  <button type="button" class="icon-btn" title="New note (⌘N)" onClick={handleNew}><IconCompose /></button>
                  <button type="button" class="icon-btn" title="Search (⌘K)" onClick={() => { setPalette(true); setPalQ(""); setPaletteSession((n) => n + 1); }}><IconSearch /></button>
                </>
              )}
              <button type="button" class="icon-btn" title="Back (⌘[)" aria-label="Back"
                disabled={!previousVisit} onClick={() => navigateHistory(previousVisit)}>
                <IconChevron direction="left" />
              </button>
              <button type="button" class="icon-btn" title="Forward (⌘])" aria-label="Forward"
                disabled={!nextVisit} onClick={() => navigateHistory(nextVisit)}>
                <IconChevron direction="right" />
              </button>
            </>
          )}
          <span class="drag-fill" data-tauri-drag-region={!isPhone || undefined} />
          {store.activeNote && (
            <>
              {isPhone ? (
                <button
                  type="button"
                  class={`phone-save-pill ${store.syncStatus === "error" ? "error" : (activeSaving || (store.autoSave && activeDirty)) ? "saving" : activeDirty ? "pending" : "saved"}`}
                  onClick={() => {
                    if (store.syncStatus === "error" && authSyncError) void store.signOutGoogle();
                    else void store.saveNote(store.activeNote!.id);
                  }}
                >
                  {store.syncStatus === "error"
                    ? authSyncError ? "Sign in again" : "Save failed · Retry"
                    : activeSaving || store.syncStatus === "syncing"
                      ? "Saving…"
                      : activeDirty
                        ? store.autoSave ? "Saving…" : "Save"
                        : "Saved"}
                </button>
              ) : (!store.autoSave || activeSaving || (store.syncStatus === "error" && activeDirty)) && (
                <button
                  type="button"
                  class="icon-btn"
                  title={
                    activeSaving
                      ? "Saving to Drive…"
                      : store.syncStatus === "error" && activeDirty
                        ? "Save failed — click to retry"
                        : activeDirty
                          ? "Unsaved — press ⌘S or lock to save to Drive"
                          : "Saved to Drive"
                  }
                  onClick={() => { void store.saveNote(store.activeNote!.id); }}
                  style={{ color: activeSaving ? "var(--text-2)" : store.syncStatus === "error" && activeDirty ? "#ef6461" : "#facc15" }}
                >
                  {activeSaving
                    ? <IconSpinner size={13} />
                    : activeDirty
                      ? <IconDot size={16} color={store.syncStatus === "error" ? "#ef6461" : "#facc15"} />
                      : <IconSaved />}
                </button>
              )}
              <button
                type="button"
                class="icon-btn"
                title={store.activeNote.locked ? "Unlock note (⌘L)" : "Lock note (⌘L)"}
                onClick={() => store.toggleLock(store.activeNote!.id)}
              >
                <IconLock locked={!!store.activeNote.locked} />
              </button>
              <button type="button" class="icon-btn" title="More actions" onClick={(e) => openMenuAt(store.activeNote!.id, e, true)}>
                <IconDots />
              </button>
            </>
          )}
          <button type="button" class="icon-btn" title="New note (⌘N)" onClick={handleNew}><IconPlus /></button>
        </header>

        <div class="scroller">
          {store.activeNote ? (
            (store.activeNote.pendingRemote || store.hydratingId === store.activeNote.id) ? (
              <div class="editor">
                <div class="doc-title" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{store.activeNote.title.trim() || "Untitled"}</div>
                <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13.5, color: "var(--text-3)" }}>
                  <IconSpinner size={13} />
                  <span>Loading…</span>
                </div>
              </div>
            ) : (
              <Editor
                key={`${store.activeNote.id}-${store.refreshSeq}`}
                note={store.activeNote}
                autoFocusTitle={focusTitle?.id === store.activeNote.id ? focusTitle.seq : 0}
                notes={store.notes}
                defaultNoteIcon={store.defaultNoteIcon}
                bulletStyle={store.bulletStyle}
                onBulletStyle={store.setBulletStyle}
                onOpenNote={openNote}
                onCreateChild={store.createChildNote}
                onUnlockNote={() => store.toggleLock(store.activeNote!.id)}
                onChange={(t, b) => store.updateNote(store.activeNote!.id, t, b)}
              />
            )
          ) : (
            <div class="empty">
              <IconCommand class="empty-mark" />
              <div class="empty-rows">
                <button type="button" class="empty-row" onClick={handleNew}>
                  <IconCompose size={14} /><span class="elbl">New note</span><span class="kbd">⌘</span><span class="kbd">N</span>
                </button>
                <button type="button" class="empty-row" onClick={() => { setPalette(true); setPalQ(""); setPaletteSession((n) => n + 1); }}>
                  <IconSearch size={14} /><span class="elbl">Search notes</span><span class="kbd">⌘</span><span class="kbd">K</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </main>

      {/* Frosted note context menu */}
      {menu && menuNote && (
        <div class="menu" style={{ left: menu.x, top: menu.y }} onMouseDown={(e) => e.stopPropagation()}>
          <button type="button" class="menu-item" onClick={() => { store.toggleFavorite(menuNote.id); setMenu(null); }}>
            <IconHeart size={12} filled={menuNote.favorite} /><span class="m-lbl">{menuNote.favorite ? "Unfavorite" : "Favorite"}</span><span class="m-key">F</span>
          </button>
          <button type="button" class="menu-item" onClick={() => { store.togglePin(menuNote.id); setMenu(null); }}>
            <IconPin size={12} /><span class="m-lbl">{menuNote.pinned ? "Unpin" : "Pin"}</span><span class="m-key">P</span>
          </button>
          <button type="button" class="menu-item" onClick={() => {
            const cur = !!menuNote.wide;
            store.setNoteWide(menuNote.id, !cur);
            setMenu(null);
          }}>
            <span class="m-lbl">Wide page</span>
            {menuNote.wide ? <IconCheck size={11} /> : <span class="m-key">W</span>}
          </button>
          <button type="button" class="menu-item" onClick={() => { store.toggleLock(menuNote.id); setMenu(null); }}>
            <IconLock size={12} locked={!!menuNote.locked} /><span class="m-lbl">{menuNote.locked ? "Unlock" : "Lock"}</span><span class="m-key">⌘L</span>
          </button>
          {menu.toolbar && (
            <>
              <button type="button" class="menu-item" disabled={!store.canLockAllNotes} onClick={() => { store.lockAllNotes(); setMenu(null); }}>
                <IconLock size={12} locked /><span class="m-lbl">Lock all notes</span><span class="m-key">⌘⇧L</span>
              </button>
              <button type="button" class="menu-item" onClick={() => { store.setAutoSave(!store.autoSave); setMenu(null); }}>
                <IconBookmarkOutline size={12} /><span class="m-lbl">Auto-save</span>
                {store.autoSave ? <IconCheck size={11} /> : <span class="m-key">S</span>}
              </button>
            </>
          )}
          <button type="button" class="menu-item" onClick={() => { store.duplicateNote(menuNote.id); setMenu(null); showToast("Duplicated note"); }}>
            <IconCopy size={12} /><span class="m-lbl">Duplicate</span><span class="m-key">D</span>
          </button>
          <button type="button" class="menu-item" onClick={async () => {
            try { await navigator.clipboard.writeText(`# ${menuNote.title.trim() || "Untitled"}\n\n${menuNote.body}`); } catch { /* noop */ }
            setMenu(null);
          }}>
            <IconCopy size={12} /><span class="m-lbl">Copy Markdown</span><span class="m-key">C</span>
          </button>
          {store.tags.length > 0 && (
            <>
              <div class="menu-sep" />
              {store.tags.map((t) => {
                const has = menuNote.tags.includes(t.id);
                return (
                  <button key={t.id} type="button" class="menu-item" onClick={() => store.toggleNoteTag(menuNote.id, t.id)}>
                    <IconTag size={11} /><span class="m-lbl">{t.name}</span>{has && <IconCheck size={11} />}
                  </button>
                );
              })}
            </>
          )}
          <div class="menu-sep" />
          <button type="button" class="menu-item" onClick={() => { setMenu(null); void store.refreshNotes().then(() => showToast("Refreshed")); }}>
            <IconRestore size={12} /><span class="m-lbl">Refresh</span><span class="m-key">R</span>
          </button>
          {!isIOS() && (
            <button type="button" class="menu-item" onClick={() => {
              setMenu(null);
              if (updater.status === "available") {
                void updater.installNow();
              } else {
                void updater.checkNow(false).then((u) => {
                  showToast(u ? `Update v${u.version} ready — click Update in sidebar` : "Up to date");
                });
              }
            }}>
              <IconRestore size={12} /><span class="m-lbl">{updater.status === "available" ? `Install v${updater.version}` : "Check for updates"}</span>
            </button>
          )}
          <div class="menu-sep" />
          <button type="button" class="menu-item danger" onClick={() => {
            const id = menuNote.id;
            const title = menuNote.title.trim() || "Untitled";
            deleteVisibleNote(id);
            setMenu(null);
            showToast(`Moved “${title}” to Trash`, "Restore", () => {
              store.restoreNote(id);
              showToast("Restored note");
            });
          }}>
            <IconTrash size={12} /><span class="m-lbl">Delete</span><span class="m-key">⌘⌫</span>
          </button>
        </div>
      )}

      {tagPicker && (() => {
        const tag = store.tags.find((t) => t.id === tagPicker.tagId);
        if (!tag) return null;
        const q = tagPickerQ.trim().toLowerCase();
        const assignedCount = store.notes.reduce((acc, n) => acc + (n.tags.includes(tag.id) ? 1 : 0), 0);
        const filtered = [...store.notes]
          .sort((a, b) => b.updatedAt - a.updatedAt)
          .filter((n) => !q || (n.title.trim() || "Untitled").toLowerCase().includes(q));
        return (
          <div
            class="menu"
            style={{
              left: Math.min(window.innerWidth - 260, tagPicker.x),
              top: Math.min(window.innerHeight - 320, tagPicker.y),
              width: 248,
              padding: 8,
            }}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0 4px 6px" }}>
              <span style={{ fontSize: 12, fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{tag.name}</span>
              <span style={{ fontSize: 10.5, color: "var(--text-3)" }}>{assignedCount} selected</span>
            </div>
            <input
              type="text"
              autoFocus
              value={tagPickerQ}
              onInput={(e) => setTagPickerQ((e.currentTarget as HTMLInputElement).value)}
              placeholder="Search notes..."
              aria-label="Search notes"
              style={{
                width: "100%",
                padding: "5px 8px",
                marginBottom: 6,
                borderRadius: 6,
                border: "1px solid var(--border)",
                background: "var(--bg-hover)",
                color: "var(--text-1)",
                fontSize: 12,
                outline: "none",
              }}
            />
            <div style={{ maxHeight: 240, overflowY: "auto" }}>
              {filtered.length === 0 ? (
                <div style={{ padding: "12px 6px", textAlign: "center", fontSize: 11.5, color: "var(--text-3)" }}>
                  No matching notes
                </div>
              ) : (
                filtered.map((n) => {
                  const has = n.tags.includes(tag.id);
                  return (
                    <button
                      key={n.id}
                      type="button"
                      class="menu-item"
                      onClick={() => store.toggleNoteTag(n.id, tag.id)}
                    >
                      <span class="m-lbl" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", textAlign: "left" }}>
                        {n.title.trim() || "Untitled"}
                      </span>
                      {has && <IconCheck size={12} />}
                    </button>
                  );
                })
              )}
            </div>
          </div>
        );
      })()}

      {palette && (
        <div class="backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setPalette(false); }}>
          <SearchPanel key={paletteSession} palInputRef={palInputRef} palQ={palQ} palResults={palResults}
            tags={store.tags} onQuery={setPalQ}
            onOpen={(id) => { openNote(id); setPalette(false); }}
            onDismiss={() => setPalette(false)} />
        </div>
      )}

      {zoomHud !== null && <div class="zoom-hud">{zoomHud}%</div>}
      {toastMsg && (
        <div class="toast">
          <span>{toastMsg.msg}</span>
          {toastMsg.actionLabel && toastMsg.onAction && (
            <button
              type="button"
              class="toast-btn"
              onClick={() => {
                toastMsg.onAction?.();
              }}
            >
              {toastMsg.actionLabel}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
