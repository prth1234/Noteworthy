import { emitTo, listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

const queryEvent = "noto:search-query";
const resultEvent = "noto:search-results";
const readyEvent = "noto:search-ready";

export function inDesktop() {
  return "__TAURI_INTERNALS__" in window;
}

export function isQuickWindow() {
  return inDesktop() && getCurrentWindow().label === "quick";
}

export function listenWorkspace<T>(event: string, handler: (payload: T) => void, onReady?: () => void) {
  if (!inDesktop()) return;
  let unsubscribe: (() => void) | undefined;
  let disposed = false;
  void listen<T>(event, ({ payload }) => {
    if (!disposed) handler(payload);
  }, { target: { kind: "WebviewWindow", label: getCurrentWindow().label } }).then((stop) => {
    if (disposed) stop();
    else {
      unsubscribe = stop;
      onReady?.();
    }
  }).catch(console.error);
  return () => {
    disposed = true;
    unsubscribe?.();
  };
}

export type QuickAction = { action: "open" | "create"; id?: string | null; title?: string | null };

type Request = { sequence: number; query: string };
type Reply<Result> = { sequence: number; result: Result };

export function serveQuickSearch<Result>(search: (query: string) => Result) {
  return listenWorkspace<Request>(queryEvent, ({ sequence, query }) => {
    void emitTo("quick", resultEvent, { sequence, result: search(query) }).catch(console.error);
  }, () => { void emitTo("quick", readyEvent).catch(console.error); });
}

let sequence = 0;

export function requestQuickSearch(query: string) {
  const request = { sequence: ++sequence, query };
  void emitTo("main", queryEvent, request).catch(console.error);
  return request.sequence;
}

export function connectQuickSearch<Result>(refresh: () => void, receive: (reply: Reply<Result>) => void) {
  let ready = false;
  const refreshFocusedWindow = () => {
    if (ready && document.hasFocus()) refresh();
  };
  const stopResults = listenWorkspace<Reply<Result>>(resultEvent, receive, () => {
    ready = true;
    refreshFocusedWindow();
  });
  const stopFresh = listenWorkspace("noto:quick-fresh", () => { if (ready) refresh(); });
  const stopReady = listenWorkspace(readyEvent, refreshFocusedWindow);
  return () => {
    stopResults?.();
    stopFresh?.();
    stopReady?.();
  };
}

export function hideQuickSearch() {
  void getCurrentWindow().hide().catch(console.error);
}

export function quickAction(action: QuickAction) {
  void invoke("quick_action", action).catch(console.error);
}

export function backgroundWorkspace() {
  if (inDesktop()) void invoke("background_window").catch(console.error);
}
