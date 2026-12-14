import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { TRASH_TTL_MS, useStore } from "./lib/store";
import { adjacentNoteVisit, EMPTY_NOTE_HISTORY, recordNoteVisit, type NoteVisit } from "../../src/lib/noteHistory";
import { scoreNoteSearch } from "./lib/search";
import { useUpdater } from "./lib/updater";
import { Editor } from "./Editor";
import { GoogleLoginScreen } from "./GoogleLoginScreen";
import {
  IconCheck, IconChevron, IconCommand, IconCompose, IconCopy, IconDot, IconDots, IconFilter,
  IconHeart, IconLock, IconPin, IconPlus, IconRestore, IconSaved, IconSearch, IconSidebar, IconSpinner, IconTag, IconTrash,
} from "./icons";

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
    setNoteHistory((history) => ({ ...history, index: visit.index }));
    store.setActive(visit.noteId);
  }, [store.setActive]);

  const updater = useUpdater();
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
  const [recentsMenu, setRecentsMenu] = useState<{ x: number; y: number } | null>(null);
  const [newTagOpen, setNewTagOpen] = useState(false);
  const [newTagName, setNewTagName] = useState("");
  const [palette, setPalette] = useState(false);
  const [palQ, setPalQ] = useState("");
  const [palSelectedId, setPalSelectedId] = useState<string | null>(null);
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

  useEffect(() => {
    if (store.syncError) {
      showToast(`Google Drive sync failed: ${store.syncError}`, "Retry", () => { void store.syncDriveNow(); });
    }
  }, [store.syncError]);

  const visibleNotes = useMemo(() => {
    const filtered = store.notes.filter((n) => {
      if (filter === "favs") return n.favorite;
      if (filter.startsWith("tag:")) return n.tags.includes(filter.slice(4));
      if (recentsFilter === "top") return !n.parentId;
      if (recentsFilter === "child") return !!n.parentId;
      return true;
    });
    return [...filtered].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.createdAt - a.createdAt);
  }, [store.notes, filter, recentsFilter]);

  const deleteVisibleNote = (id: string) => {
    const index = visibleNotes.findIndex((note) => note.id === id);
    const neighbor = visibleNotes[index + 1] ?? visibleNotes[index - 1];
    store.deleteNote(id, index < 0 ? undefined : neighbor?.id ?? null);
  };

  const palResults = useMemo(() => {
    const raw = palQ.trim();
    if (!raw) {
      return store.notes.slice(0, 12).map((n) => ({
        note: n,
        snippet: "",
        matchTerm: "",
        score: 0,
      }));
    }
    const out: { note: (typeof store.notes)[number]; snippet: string; matchTerm: string; score: number }[] = [];
    for (const n of store.notes) {
      const tagNames = n.tags
        .map((tid) => store.tags.find((t) => t.id === tid)?.name ?? "")
        .filter(Boolean);
      const hit = scoreNoteSearch(
        {
          id: n.id,
          title: n.title,
          bodyText: n.body,
          tagNames,
          updatedAt: n.updatedAt,
          pinned: n.pinned,
          favorite: n.favorite,
        },
        raw,
      );
      if (hit) {
        out.push({ note: n, snippet: hit.snippet, matchTerm: hit.matchTerm, score: hit.score });
      }
    }
    return out.sort((a, b) => a.score - b.score || b.note.updatedAt - a.note.updatedAt).slice(0, 25);
  }, [store.notes, store.tags, palQ]);

  const palIdx = Math.max(0, palResults.findIndex(({ note }) => note.id === palSelectedId));

  const handleNew = () => {
    const id = store.createNote();
    setFilter("all");
    setFocusTitle((prev) => ({ id, seq: (prev?.seq ?? 0) + 1 }));
  };

  useEffect(() => {
    if (!store.activeId) return;
    const el = document.querySelector(`[data-sidebar-note="${CSS.escape(store.activeId)}"]`);
    el?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [store.activeId]);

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
      if (k === "k" || (k === "h" && !e.altKey && !e.shiftKey)) { e.preventDefault(); setPalette((v) => !v); setPalQ(""); setPalSelectedId(null); return; }
      if (k === "s" && !e.shiftKey && !e.altKey && store.activeId) { e.preventDefault(); void store.saveNote(store.activeId); return; }
      if (k === "e" && !e.shiftKey && !e.altKey && store.activeId) { e.preventDefault(); store.toggleLock(store.activeId); return; }
      if (k === "n") { e.preventDefault(); handleNew(); return; }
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

  useEffect(() => {
    if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) return;
    let unlisten: (() => void) | undefined;
    void import("@tauri-apps/api/event").then(({ listen }) =>
      listen("noto:quick-open", () => {
        setPalette(true);
        setPalQ("");
        setPalSelectedId(null);
      }).then((fn) => { unlisten = fn; })
    );
    return () => { unlisten?.(); };
  }, []);

  useEffect(() => {
    if (!menu && !recentsMenu) return;
    const close = () => { setMenu(null); setRecentsMenu(null); };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [menu, recentsMenu]);

  useEffect(() => { if (newTagOpen) requestAnimationFrame(() => tagInputRef.current?.focus()); }, [newTagOpen]);
  useEffect(() => { if (palette) requestAnimationFrame(() => palInputRef.current?.focus()); }, [palette]);

  const openMenuAt = (noteId: string, e: MouseEvent, toolbar = false) => {
    e.stopPropagation();
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setMenu({ noteId, toolbar, x: Math.min(window.innerWidth - 180, r.left), y: Math.min(window.innerHeight - 240, r.bottom + 4) });
  };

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
  return (
    <div class={`shell ${sbOpen ? "" : "collapsed"} ${effectiveWide ? "wide" : ""}`}>
      {/* Sidebar */}
      <aside class={`sidebar${sbResizing ? " resizing" : ""}`} style={{ width: sbOpen ? sbWidth : 0 }}>
        <div class="sb-top" data-tauri-drag-region>
          <span class="traffic-pad" data-tauri-drag-region />
          <button type="button" class="icon-btn" title="Hide sidebar (⌘B)" onClick={() => setSbOpen(false)}>
            <IconSidebar />
          </button>
          <span class="drag-fill" data-tauri-drag-region />
        </div>

        <div class="brand">Noteworthy</div>

        <div class="sb-actions">
          <button type="button" class="nav-btn" onClick={handleNew}>
            <IconCompose class="ico" /><span class="lbl">New note</span>
          </button>
          <button type="button" class="nav-btn" onClick={() => { setPalette(true); setPalQ(""); setPalSelectedId(null); }}>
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
              return (
                <div key={t.id} class={`note-row ${active ? "active" : ""}`} onClick={() => setFilter(active ? "all" : key)}>
                  <IconTag size={12} class="ico" />
                  <span class="title">{t.name}</span>
                  <button
                    type="button"
                    class="dots"
                    title="Delete tag"
                    onClick={(e) => { e.stopPropagation(); store.deleteTag(t.id); if (active) setFilter("all"); }}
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
            <button
              type="button"
              aria-label="Filter Recents"
              title={recentsFilter === "top" ? "Top-level notes" : recentsFilter === "child" ? "Child notes" : "All notes"}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                const r = e.currentTarget.getBoundingClientRect();
                setRecentsMenu((cur) => cur ? null : { x: Math.max(8, Math.min(r.right - 160, window.innerWidth - 172)), y: r.bottom + 4 });
              }}
              style={{
                display: "flex", alignItems: "center", justifyContent: "center",
                width: 18, height: 18, borderRadius: 4,
                color: recentsFilter !== "top" ? "var(--text)" : "var(--text-3)",
              }}
            >
              <IconFilter size={12} />
            </button>
          )}
        </div>
        {recentsMenu && (
          <div
            class="menu"
            style={{ left: recentsMenu.x, top: recentsMenu.y, width: 164 }}
            onMouseDown={(e) => e.stopPropagation()}
          >
            {(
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
            ))}
          </div>
        )}

        <div class="sb-list">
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
                  class={`note-row ${active || isMenu ? "active" : ""} ${isMenu ? "menu-open" : ""}`}
                  onClick={() => store.setActive(n.id)}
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
                      {store.updatingNoteIds.has(n.id) && (
                        <span
                          title={saving ? "Saving to Drive…" : "Unsaved"}
                          aria-label={saving ? "Saving to Drive…" : "Unsaved"}
                          style={{ display: "inline-flex", alignItems: "center", color: saving ? "var(--text-2)" : undefined }}
                        >
                          {saving ? <IconSpinner size={13} /> : <IconDot size={15} />}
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
                ? `Drive sync failed: ${store.syncError ?? "Unknown error"} — click to retry`
                : store.auth?.accessToken
                  ? `Signed in as ${store.auth.email} — click to sign out`
                  : "Sign in with Google"
            }
            onClick={() => {
              if (store.syncStatus === "error") void store.syncDriveNow();
              else void store.signOutGoogle();
            }}
            style={{
              color: store.syncStatus === "error" ? "#f87171" : "inherit",
              opacity: store.syncStatus === "syncing" || store.syncStatus === "error" ? 1 : 0.7,
            }}
          >
            {store.syncStatus === "error" ? "Sync failed" : store.syncStatus === "syncing" ? "Syncing…" : store.auth?.accessToken ? "Synced" : "Aer"}
          </button>
          {(updater.status === "available" || updater.status === "downloading") && (
            <button
              type="button"
              title={`Install v${updater.version} & relaunch`}
              onClick={() => { void updater.installNow(); }}
              style={{ color: "#4ade80", opacity: 1 }}
            >
              {updater.status === "downloading"
                ? `Updating${updater.progress !== null ? ` ${updater.progress}%` : "…"}`
                : `Update v${updater.version}`}
            </button>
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
      <main class="main">
        <header class="topbar" data-tauri-drag-region>
          {!sbOpen && (
            <>
              <button type="button" class="icon-btn" title="Show sidebar (⌘B)" onClick={() => setSbOpen(true)}><IconSidebar /></button>
              <button type="button" class="icon-btn" title="New note (⌘N)" onClick={handleNew}><IconCompose /></button>
              <button type="button" class="icon-btn" title="Search (⌘K)" onClick={() => { setPalette(true); setPalQ(""); setPalSelectedId(null); }}><IconSearch /></button>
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
          <span class="drag-fill" data-tauri-drag-region />
          {store.activeNote && (
            <>
              <button
                type="button"
                class="icon-btn"
                title={
                  store.syncStatus === "syncing" && store.updatingNoteIds.has(store.activeNote.id)
                    ? "Saving to Drive…"
                    : store.updatingNoteIds.has(store.activeNote.id)
                      ? "Unsaved — press ⌘S or lock to save to Drive"
                      : "Saved to Drive"
                }
                onClick={() => { void store.saveNote(store.activeNote!.id); }}
                style={{ color: store.syncStatus === "syncing" && store.updatingNoteIds.has(store.activeNote.id) ? "var(--text-2)" : "#facc15" }}
              >
                {store.syncStatus === "syncing" && store.updatingNoteIds.has(store.activeNote.id)
                  ? <IconSpinner size={13} />
                  : store.updatingNoteIds.has(store.activeNote.id)
                    ? <IconDot size={16} />
                    : <IconSaved />}
              </button>
              <button
                type="button"
                class="icon-btn"
                title={store.activeNote.locked ? "Unlock note (⌘E)" : "Lock note (⌘E)"}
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
                onOpenNote={store.setActive}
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
                <button type="button" class="empty-row" onClick={() => { setPalette(true); setPalQ(""); setPalSelectedId(null); }}>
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
            {!!menuNote.wide && <IconCheck size={11} />}
          </button>
          <button type="button" class="menu-item" onClick={() => { store.toggleLock(menuNote.id); setMenu(null); }}>
            <IconLock size={12} locked={!!menuNote.locked} /><span class="m-lbl">{menuNote.locked ? "Unlock" : "Lock"}</span><span class="m-key">⌘E</span>
          </button>
          {menu.toolbar && (
            <button type="button" class="menu-item" disabled={!store.canLockAllNotes} onClick={() => { store.lockAllNotes(); setMenu(null); }}>
              <IconLock size={12} locked /><span class="m-lbl">Lock all notes</span>
            </button>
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

      {/* Search palette (⌘K) */}
      {palette && (
        <div class="backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) setPalette(false); }}>
          <div class="palette">
            <div class="palette-in">
              <IconSearch size={14} />
              <input
                ref={palInputRef}
                value={palQ}
                placeholder="Search notes…"
                onInput={(e) => { setPalQ((e.currentTarget as HTMLInputElement).value); setPalSelectedId(null); }}
                onKeyDown={(e) => {
                  if (e.isComposing) return;
                  if (e.key === "Escape") setPalette(false);
                  else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                    e.preventDefault();
                    const delta = e.key === "ArrowDown" ? 1 : -1;
                    const next = Math.max(0, Math.min(palResults.length - 1, palIdx + delta));
                    setPalSelectedId(palResults[next]?.note.id ?? null);
                  }
                  else if (e.key === "Enter" && palResults[palIdx]) { store.setActive(palResults[palIdx].note.id); setPalette(false); }
                }}
              />
            </div>
            <div class="palette-list">
              {palResults.map(({ note: n, snippet, matchTerm }, i) => {
                const hi = matchTerm && snippet ? snippet.toLowerCase().indexOf(matchTerm) : -1;
                return (
                  <button
                    key={n.id}
                    type="button"
                    class={`palette-row ${i === palIdx ? "active" : ""}`}
                    onClick={() => { store.setActive(n.id); setPalette(false); }}
                  >
                    <div class="palette-row-top">
                      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{n.title.trim() || "Untitled"}</span>
                      {n.tags.length > 0 && (
                        <span style={{ display: "flex", gap: 4, flexShrink: 0 }}>
                          {n.tags.slice(0, 2).map((tid) => {
                            const tag = store.tags.find((t) => t.id === tid);
                            return tag ? <span key={tid} class="palette-tag">{tag.name}</span> : null;
                          })}
                        </span>
                      )}
                    </div>
                    {snippet && (
                      <div class="palette-snip">
                        {hi >= 0 ? (
                          <>
                            {snippet.slice(0, hi)}
                            <mark>{snippet.slice(hi, hi + matchTerm.length)}</mark>
                            {snippet.slice(hi + matchTerm.length)}
                          </>
                        ) : snippet}
                      </div>
                    )}
                  </button>
                );
              })}
              {palResults.length === 0 && (
                <div style={{ padding: "18px 10px", textAlign: "center", fontSize: 12, color: "var(--text-3)" }}>No matching notes</div>
              )}
            </div>
          </div>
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
