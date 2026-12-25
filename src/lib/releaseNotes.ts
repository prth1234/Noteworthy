import brownweaveBg from "../assets/release-notes-bg/brownweave.jpg";
import copperBg from "../assets/release-notes-bg/copper.jpg";
import dustyroseBg from "../assets/release-notes-bg/dustyrose.jpg";
import glacierblueBg from "../assets/release-notes-bg/glacierblue.jpg";
import mossgreenBg from "../assets/release-notes-bg/mossgreen.jpg";
import navywaveBg from "../assets/release-notes-bg/navywave.jpg";
import peachBg from "../assets/release-notes-bg/peach.jpg";
import silverngoldBg from "../assets/release-notes-bg/silverngold.jpg";
import tealBg from "../assets/release-notes-bg/teal.jpg";
import yellowBg from "../assets/release-notes-bg/yellow.jpg";

type Edition = "main" | "aer";
type Entry = { title: string; detail?: string };
type Release = { version: string; entries: Entry[] };

const RELEASE_BACKGROUNDS = [
  brownweaveBg,
  copperBg,
  dustyroseBg,
  glacierblueBg,
  mossgreenBg,
  navywaveBg,
  peachBg,
  silverngoldBg,
  tealBg,
  yellowBg,
] as const;

export function pickReleaseBackground(version: string): string {
  const sum = version
    .split(".")
    .reduce((acc, part) => acc + (Number.parseInt(part, 10) || 0), 0);
  return RELEASE_BACKGROUNDS[
    ((sum % RELEASE_BACKGROUNDS.length) + RELEASE_BACKGROUNDS.length) %
      RELEASE_BACKGROUNDS.length
  ];
}

export function notesForEdition(raw: string | undefined, edition: Edition): Release | null {
  if (!raw) return null;
  try {
    const payload: unknown = JSON.parse(raw);
    if (!payload || typeof payload !== "object" || !("version" in payload) || !("entries" in payload) ||
      typeof payload.version !== "string" || !/^\d+\.\d+\.\d+$/.test(payload.version) || !Array.isArray(payload.entries)) return null;

    const entries = payload.entries.flatMap((entry): Entry[] => {
      if (!entry || (entry.edition !== "both" && entry.edition !== edition) ||
        typeof entry.title !== "string" || !entry.title.trim()) return [];
      return [{ title: entry.title, ...(typeof entry.detail === "string" && entry.detail ? { detail: entry.detail } : {}) }];
    });
    return entries.length ? { version: payload.version, entries } : null;
  } catch {
    return null;
  }
}

const buildNotes = import.meta.env.VITE_RELEASE_NOTES;
const dismissedInSession = new Set<string>();

export function showReleaseNotes(edition: Edition) {
  const release = notesForEdition(buildNotes, edition);
  if (!release) return;
  const { version, entries } = release;
  const key = `noto.release-notes.${edition}`;
  const visit = `${key}:${version}`;
  if (dismissedInSession.has(visit)) return;
  try {
    if (localStorage.getItem(key) === version) return;
  } catch { /* Keep session dismissal available when storage is disabled. */ }

  const previousFocus = document.activeElement;
  const dialog = document.createElement("dialog");
  dialog.className = "release-notes";
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  dialog.setAttribute("aria-labelledby", "release-notes-title");
  dialog.innerHTML = `
    <div class="release-notes-card">
      <header class="release-notes-hero">
        <button type="button" class="release-notes-close" aria-label="Close release notes"></button>
        <div class="release-notes-heading">
          <span class="release-notes-version"></span>
          <h2 id="release-notes-title">What’s <span class="release-notes-wavy">New</span></h2>
        </div>
        <svg class="release-notes-wave" viewBox="0 0 600 32" preserveAspectRatio="none" aria-hidden="true">
          <path d="M0 18 C 110 3, 215 28, 325 13 C 430 1, 520 26, 600 10 L 600 32 L 0 32 Z" fill="var(--rn-bg)" />
        </svg>
      </header>
      <div class="release-notes-body" tabindex="0" role="region" aria-label="Changes in this release">
        <ul></ul>
      </div>
      <footer class="release-notes-footer">
        <button type="button" class="release-notes-done">Got it</button>
      </footer>
    </div>
  `;
  const close = dialog.querySelector<HTMLButtonElement>(".release-notes-close")!;
  const done = dialog.querySelector<HTMLButtonElement>(".release-notes-done")!;
  const body = dialog.querySelector<HTMLElement>(".release-notes-body")!;
  const list = body.querySelector("ul")!;
  const card = dialog.querySelector<HTMLElement>(".release-notes-card")!;
  card.style.backgroundImage = `url("${pickReleaseBackground(version)}")`;
  dialog.querySelector(".release-notes-version")!.textContent = `v${version}`;
  entries.forEach(({ title, detail }, index) => {
    const row = document.createElement("li");
    row.style.setProperty("--release-order", String(Math.min(index, 5)));
    const heading = document.createElement("h3");
    heading.textContent = title;
    row.append(heading);
    if (detail) {
      const description = document.createElement("p");
      description.textContent = detail;
      row.append(description);
    }
    list.append(row);
  });

  const backdrop = document.createElement("div");
  const nativeDialog = typeof dialog.showModal === "function";
  if (!nativeDialog) {
    backdrop.className = "release-notes-fallback-backdrop";
    backdrop.addEventListener("click", dismiss);
    document.body.append(backdrop);
  }
  document.body.append(dialog);
  if (nativeDialog) dialog.showModal();
  else dialog.setAttribute("open", "");
  done.focus({ preventScroll: true });

  function remove() {
    if (!dialog.isConnected) return;
    if (nativeDialog) dialog.close();
    dialog.remove();
    backdrop.remove();
    if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus({ preventScroll: true });
  }

  function dismiss() {
    dismissedInSession.add(visit);
    try { localStorage.setItem(key, version); } catch { /* Session state still applies. */ }
    remove();
  }

  close.addEventListener("click", dismiss);
  done.addEventListener("click", dismiss);
  dialog.addEventListener("click", (event) => { if (event.target === dialog) dismiss(); });
  dialog.addEventListener("cancel", (event) => { event.preventDefault(); dismiss(); });
  dialog.addEventListener("keydown", (event) => {
    event.stopPropagation();
    if (event.key === "Escape") {
      event.preventDefault();
      dismiss();
    } else if (event.key === "Tab" && !nativeDialog) {
      const controls = [close, body, done];
      const index = controls.findIndex((control) => control === document.activeElement);
      const step = event.shiftKey ? -1 : 1;
      event.preventDefault();
      controls[(index + step + controls.length) % controls.length].focus();
    }
  });
  return remove;
}
