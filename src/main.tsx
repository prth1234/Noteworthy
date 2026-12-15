import "./index.css";
import * as React from "react";
import * as ReactDOM from "react-dom/client";
import { AppsSDKUIProvider } from "@openai/apps-sdk-ui/components/AppsSDKUIProvider";
import { isQuickWindow } from "./lib/desktopSearch";
import { isTauri } from "./lib/platform";

const scrollTimers = new WeakMap<Element, number>();
document.addEventListener("scroll", (e) => {
  const el = e.target;
  if (!(el instanceof Element)) return;
  el.classList.add("is-scrolling");
  const prev = scrollTimers.get(el);
  if (prev) window.clearTimeout(prev);
  scrollTimers.set(el, window.setTimeout(() => el.classList.remove("is-scrolling"), 800));
}, { capture: true, passive: true });

const root = ReactDOM.createRoot(document.getElementById("root")!);

async function mount() {
  const Entry = __NOTEWORTHY_NATIVE_BUILD__ && isTauri() && isQuickWindow()
    ? (await import("./components/QuickSearch")).QuickSearch
    : (await import("./App")).default;

  root.render(
    <React.StrictMode>
      <AppsSDKUIProvider linkComponent="a">
        <Entry />
      </AppsSDKUIProvider>
    </React.StrictMode>,
  );
}

function mountBrowser() {
  const start = () => {
    void mount();
    if (import.meta.env.PROD && "serviceWorker" in navigator) {
      void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {});
    }
  };
  if (!navigator.locks) {
    start();
    return;
  }
  // A workspace and its sync queue have one writer, including installed PWA windows.
  const lockName = "noteworthy-workspace";
  const waiting = window.setTimeout(() => {
    root.render(
      <main className="noto-canvas flex h-full items-center justify-center p-6 text-center text-[var(--noto-text)]">
        <div role="status">
          <h1 className="text-lg font-semibold">Noteworthy is already open</h1>
          <p className="mt-2">Close the other Noteworthy tab or window to continue here.</p>
        </div>
      </main>,
    );
  }, 500);
  void navigator.locks.request(lockName, async () => {
    clearTimeout(waiting);
    start();
    await new Promise<void>(() => {});
  }).catch(() => {
    clearTimeout(waiting);
    start();
  });
}

if (isTauri()) void mount();
else mountBrowser();
