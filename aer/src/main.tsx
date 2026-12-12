import { render } from "preact";
import "./style.css";
import { App } from "./App";

const scrollTimers = new WeakMap<Element, number>();
document.addEventListener("scroll", (e) => {
  const el = e.target;
  if (!(el instanceof Element)) return;
  el.classList.add("is-scrolling");
  const prev = scrollTimers.get(el);
  if (prev) window.clearTimeout(prev);
  scrollTimers.set(el, window.setTimeout(() => el.classList.remove("is-scrolling"), 800));
}, { capture: true, passive: true });

render(<App />, document.getElementById("root")!);
