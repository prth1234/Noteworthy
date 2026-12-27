const queryEvent = "noto:search-query";
const resultEvent = "noto:search-results";
const readyEvent = "noto:search-ready";
const prefsEvent = "noto:quick-prefs";

export type QuickAction = {
  action: "open" | "create" | "settings" | "open-empty" | "new-tag";
  id?: string | null;
  title?: string | null;
};

interface DesktopAPI {
  emitTo: (label: string, event: string, payload?: unknown) => Promise<void>;
  listen: <T>(
    event: string,
    handler: (event: { payload: T }) => void,
    options: { target: { kind: "WebviewWindow"; label: string } },
  ) => Promise<() => void | Promise<void>>;
  invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown>;
  getCurrentWindow: () => { label: string; hide: () => Promise<void> };
}

export function createDesktopSearch({ emitTo, listen, invoke, getCurrentWindow }: DesktopAPI) {
  function inDesktop() {
    return "__TAURI_INTERNALS__" in window;
  }

  function isQuickWindow() {
    return inDesktop() && getCurrentWindow().label === "quick";
  }

  function listenWorkspace<T>(event: string, handler: (payload: T) => void, onReady?: () => void) {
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

  type Request = { sequence: number; query: string };
  type Reply<Result> = { sequence: number; result: Result };

  function serveQuickSearch<Result>(search: (query: string) => Result) {
    return listenWorkspace<Request>(queryEvent, ({ sequence, query }) => {
      void emitTo("quick", resultEvent, { sequence, result: search(query) }).catch(console.error);
    }, () => { void emitTo("quick", readyEvent).catch(console.error); });
  }

  let sequence = 0;

  function requestQuickSearch(query: string) {
    const request = { sequence: ++sequence, query };
    void emitTo("main", queryEvent, request).catch(console.error);
    return request.sequence;
  }

  function connectQuickSearch<Result>(refresh: () => void, receive: (reply: Reply<Result>) => void) {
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

  function publishQuickPrefs<Prefs>(prefs: Prefs) {
    if (inDesktop()) void emitTo("quick", prefsEvent, prefs).catch(console.error);
  }

  function listenQuickPrefs<Prefs>(handler: (prefs: Prefs) => void) {
    return listenWorkspace<Prefs>(prefsEvent, handler);
  }

  function hideQuickSearch() {
    void getCurrentWindow().hide().catch(console.error);
  }

  function quickAction(action: QuickAction) {
    void invoke("quick_action", action).catch(console.error);
  }

  function backgroundWorkspace() {
    if (inDesktop()) void invoke("background_window").catch(console.error);
  }

  return {
    isQuickWindow,
    listenWorkspace,
    serveQuickSearch,
    requestQuickSearch,
    connectQuickSearch,
    publishQuickPrefs,
    listenQuickPrefs,
    hideQuickSearch,
    quickAction,
    backgroundWorkspace,
  };
}
