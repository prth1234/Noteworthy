import "./index.css";
import * as React from "react";
import * as ReactDOM from "react-dom/client";
import { AppsSDKUIProvider } from "@openai/apps-sdk-ui/components/AppsSDKUIProvider";
import { isQuickWindow } from "./lib/desktopSearch";

const scrollTimers = new WeakMap<Element, number>();
document.addEventListener("scroll", (e) => {
  const el = e.target;
  if (!(el instanceof Element)) return;
  el.classList.add("is-scrolling");
  const prev = scrollTimers.get(el);
  if (prev) window.clearTimeout(prev);
  scrollTimers.set(el, window.setTimeout(() => el.classList.remove("is-scrolling"), 800));
}, { capture: true, passive: true });

async function mount() {
  const Entry = isQuickWindow()
    ? (await import("./components/QuickSearch")).QuickSearch
    : (await import("./App")).default;

  ReactDOM.createRoot(document.getElementById("root")!).render(
    <React.StrictMode>
      <AppsSDKUIProvider linkComponent="a">
        <Entry />
      </AppsSDKUIProvider>
    </React.StrictMode>,
  );
}

void mount();
