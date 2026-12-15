type Edition = "main" | "aer";
type Entry = { title: string; detail?: string };
type Release = { version: string; entries: Entry[] };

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

const buildNotes = (import.meta as ImportMeta & { env?: { VITE_RELEASE_NOTES?: string } }).env?.VITE_RELEASE_NOTES;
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
        <svg class="release-notes-doodle" viewBox="0 0 180 120" fill="none" aria-hidden="true">
          <path class="release-notes-squiggle-line" d="M16 70 C 36 28, 58 94, 82 52 C 102 18, 126 76, 152 38 C 160 26, 168 30, 172 22" stroke="#111111" stroke-width="4.5" stroke-linecap="round" />
          <path d="M142 70 L147 80 L158 85 L147 90 L142 100 L137 90 L126 85 L137 80 Z" fill="#fcdca6" />
          <path d="M88 16 L91 22 L97 25 L91 28 L88 34 L85 28 L79 25 L85 22 Z" fill="#ffd2f3" />
          <circle cx="48" cy="26" r="5.5" fill="#ffffff" />
          <circle cx="118" cy="94" r="4.5" fill="#111111" />
        </svg>
        <div class="release-notes-heading">
          <span class="release-notes-version"></span>
          <h2 id="release-notes-title">What’s <span class="release-notes-wavy">New</span></h2>
        </div>
        <svg class="release-notes-wave" viewBox="0 0 600 44" preserveAspectRatio="none" aria-hidden="true">
          <path d="M0 18 C 90 42, 195 0, 305 26 C 415 48, 515 8, 600 24 L 600 44 L 0 44 Z" fill="#f9f4eb" />
        </svg>
      </header>
      <div class="release-notes-body" tabindex="0" role="region" aria-label="Changes in this release">
        <ul></ul>
      </div>
      <footer class="release-notes-footer">
        <svg class="release-notes-footer-squiggle" viewBox="0 0 76 14" fill="none" aria-hidden="true">
          <path d="M2 7 Q 11 1, 20 7 T 38 7 T 56 7 T 74 7" stroke="#e0d6c3" stroke-width="2.6" stroke-linecap="round" />
        </svg>
        <button type="button" class="release-notes-done">Got it <span aria-hidden="true">→</span></button>
      </footer>
    </div>
  `;
  const close = dialog.querySelector<HTMLButtonElement>(".release-notes-close")!;
  const done = dialog.querySelector<HTMLButtonElement>(".release-notes-done")!;
  const body = dialog.querySelector<HTMLElement>(".release-notes-body")!;
  const list = body.querySelector("ul")!;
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
