import { useCallback, useEffect, useState } from "react";
import { useStore } from "@/lib/store";
import { isTauri } from "@/lib/utils";
import { FONTS, ensureFontLoaded } from "@/lib/fonts";
import { SearchPanel } from "./SearchPalette";

/**
 * Spotlight-style floating search: runs in the frameless "quick" window
 * while the main window stays hidden. Any action hands off to the main
 * window through the `quick_action` command (which shows it).
 */
export function QuickSearch() {
  const store = useStore();
  const [fresh, setFresh] = useState(0);

  useEffect(() => {
    document.documentElement.dataset.theme = store.settings.theme;
  }, [store.settings.theme]);
  // Transparent floating window: the global body background must not paint.
  useEffect(() => {
    const html = document.documentElement;
    const body = document.body;
    const prevHtml = html.style.background;
    const prevBody = body.style.background;
    html.style.background = "transparent";
    body.style.background = "transparent";
    html.classList.add("quick");
    return () => {
      html.style.background = prevHtml;
      body.style.background = prevBody;
      html.classList.remove("quick");
    };
  }, []);
  useEffect(() => {
    ensureFontLoaded(store.settings.font);
    const f = FONTS.find((x) => x.name === store.settings.font);
    if (f) document.body.style.fontFamily = f.stack;
  }, [store.settings.font]);

  const hide = useCallback(async () => {
    try {
      const { getCurrentWindow } = await import("@tauri-apps/api/window");
      await getCurrentWindow().hide();
    } catch {
      /* browser dev */
    }
  }, []);

  const act = useCallback(async (action: "open" | "create", opts?: { id?: string; title?: string }) => {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("quick_action", { action, id: opts?.id ?? null, title: opts?.title ?? null });
    } catch {
      /* browser dev */
    }
  }, []);

  // Reset the query every time the window is summoned; hide on Esc/blur.
  useEffect(() => {
    if (!isTauri()) return;
    let unlisten: (() => void) | undefined;
    (async () => {
      try {
        const { listen } = await import("@tauri-apps/api/event");
        unlisten = await listen("noto:quick-fresh", () => setFresh((c) => c + 1));
      } catch {
        /* noop */
      }
    })();
    return () => unlisten?.();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        void hide();
      } else if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === "w") {
        // ⌘W hides the frameless window (native menu Close is unreliable here).
        e.preventDefault();
        e.stopPropagation();
        void hide();
      }
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("blur", hide);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("blur", hide);
    };
  }, [hide]);

  return (
    <div className="flex h-screen w-screen items-start justify-center bg-transparent p-4 pt-[10vh]">
      <div className="w-full max-w-[640px] overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-2xl">
        <SearchPanel
          key={fresh}
          notes={store.notes}
          noteIconDefault={store.settings.noteIcon}
          iconPlacement={store.settings.iconPlacement}
          tags={store.tags}
          onOpen={(id) => void act("open", { id })}
          onNew={(title) => void act("create", { title })}
          onDismiss={() => void hide()}
        />
      </div>
    </div>
  );
}
