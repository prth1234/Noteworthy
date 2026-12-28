type Edition = "main" | "aer";
type Entry = { title: string; detail?: string };
type Release = { version: string; entries: Entry[] };

const APPLE_ICON_SVG = `<svg viewBox="0 0 14 16" aria-hidden="true" class="rn-apple-icon"><path fill="currentColor" d="M11.63 8.47c-.02-1.93 1.58-2.86 1.65-2.9-.9-1.32-2.3-1.5-2.8-1.52-1.18-.12-2.32.7-2.92.7-.6 0-1.53-.69-2.52-.67-1.29.02-2.48.75-3.15 1.91-1.35 2.34-.34 5.8.96 7.7.64.93 1.4 1.97 2.4 1.93.97-.04 1.33-.62 2.5-.62 1.16 0 1.49.62 2.5.6 1.04-.02 1.7-.94 2.33-1.87.74-1.08 1.04-2.12 1.06-2.17-.02-.01-2.01-.77-2.01-3.09ZM9.71 2.79c.53-.64.89-1.53.79-2.42-.76.03-1.69.51-2.23 1.15-.48.56-.91 1.47-.8 2.34.85.07 1.71-.43 2.24-1.07Z"/></svg>`;

const CLOSE_ICON_SVG = `<svg viewBox="0 0 14 14" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" d="M3.25 3.25l7.5 7.5M10.75 3.25l-7.5 7.5"/></svg>`;

const EDITION_LABELS: Record<Edition, string> = {
  main: "Noteworthy",
  aer: "Aer",
};

const GOOGLE_FONTS_ID = "noto-rn-fonts";

function ensureEditorialFonts() {
  if (typeof document === "undefined" || document.getElementById(GOOGLE_FONTS_ID)) return;
  const link = document.createElement("link");
  link.id = GOOGLE_FONTS_ID;
  link.rel = "stylesheet";
  link.href = "https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=Inter:wght@400;500;600&display=swap";
  document.head.appendChild(link);
}

function formatCurrentMonthYear(): string {
  try {
    return new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric" }).format(new Date());
  } catch {
    return "Latest Release";
  }
}

function buildHeadline(entries: Entry[]): string {
  if (entries.length === 1) return entries[0].title;
  return "More polished, more effortless";
}

function buildSummary(edition: Edition, version: string, entries: Entry[]): string {
  const name = EDITION_LABELS[edition];
  const count = entries.length;
  if (count === 1) {
    return `${name} ${version} introduces a focused update designed to make writing feel lighter and calmer.`;
  }
  const noun = count === 2 ? "two focused updates" : `${count} focused updates`;
  return `${name} ${version} brings ${noun} — cleaner interactions, sharper polish, and a steadier writing flow.`;
}

function detectPlatformLabel(): string {
  if (typeof navigator === "undefined") return "Mac";
  const ua = navigator.userAgent || "";
  if (/iPhone|iPad|iPod/i.test(ua)) return "iOS";
  if (/Windows/i.test(ua)) return "Windows";
  return "Mac";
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

  ensureEditorialFonts();

  const previousFocus = document.activeElement;
  const editionName = EDITION_LABELS[edition];
  const monthYear = formatCurrentMonthYear();
  const year = String(new Date().getFullYear());
  const platform = detectPlatformLabel();
  const headline = buildHeadline(entries);
  const summary = buildSummary(edition, version, entries);

  const dialog = document.createElement("dialog");
  dialog.className = "release-notes";
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  dialog.setAttribute("aria-labelledby", "release-notes-title");

  dialog.innerHTML = `
    <div class="rn-shell">
      <button type="button" class="rn-close" aria-label="Close release notes">${CLOSE_ICON_SVG}</button>

      <div class="rn-layout">
        <aside class="rn-rail" aria-label="Release index">
          <button type="button" class="rn-rail-year" aria-expanded="true">
            <span>${year}</span>
            <svg viewBox="0 0 10 6" aria-hidden="true"><path d="M1 4.5 5 1l4 3.5" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>
          </button>
          <nav class="rn-rail-list">
            <span class="rn-rail-indicator" aria-hidden="true"></span>
          </nav>
        </aside>

        <div class="rn-main" tabindex="0" role="region" aria-label="Changes in this release">
          <div class="rn-stage" data-view="overview">
            <header class="rn-header">
              <div class="rn-meta-row">
                <span class="rn-edition-label">${editionName}</span>
                <span class="rn-date"></span>
              </div>

              <h2 id="release-notes-title" class="rn-headline"></h2>

              <div class="rn-chips" aria-label="Release platform and version">
                <span class="rn-chip rn-chip-platform">${platform === "Mac" ? APPLE_ICON_SVG : ""}<span class="rn-chip-label"></span></span>
                <span class="rn-chip rn-chip-version"></span>
              </div>

              <p class="rn-summary"></p>
            </header>

            <ul class="rn-grid"></ul>
          </div>

          <section class="rn-spotlight" hidden aria-live="polite"></section>
        </div>
      </div>

      <footer class="rn-footer">
        <div class="rn-footer-pill">
          <span class="rn-footer-caption">Release Notes</span>
          <button type="button" class="rn-done">Got it</button>
        </div>
      </footer>
    </div>
  `;

  const close = dialog.querySelector<HTMLButtonElement>(".rn-close")!;
  const done = dialog.querySelector<HTMLButtonElement>(".rn-done")!;
  const main = dialog.querySelector<HTMLElement>(".rn-main")!;
  const stage = dialog.querySelector<HTMLElement>(".rn-stage")!;
  const spotlight = dialog.querySelector<HTMLElement>(".rn-spotlight")!;
  const grid = dialog.querySelector<HTMLUListElement>(".rn-grid")!;
  const yearToggle = dialog.querySelector<HTMLButtonElement>(".rn-rail-year")!;
  const railList = dialog.querySelector<HTMLElement>(".rn-rail-list")!;
  const railIndicator = dialog.querySelector<HTMLElement>(".rn-rail-indicator")!;

  dialog.querySelector(".rn-date")!.textContent = monthYear;
  dialog.querySelector(".rn-headline")!.textContent = headline;
  dialog.querySelector(".rn-chip-label")!.textContent = platform;
  dialog.querySelector(".rn-chip-version")!.textContent = `v${version}`;
  dialog.querySelector(".rn-summary")!.textContent = summary;

  if (entries.length === 1) {
    grid.classList.add("rn-grid-single");
  }

  let activeIndex = 0;

  // Toggle collapsing the rail list when clicking the year header
  yearToggle.addEventListener("click", () => {
    const expanded = yearToggle.getAttribute("aria-expanded") === "true";
    yearToggle.setAttribute("aria-expanded", String(!expanded));
    railList.classList.toggle("is-collapsed", expanded);
  });

  // Build left rail items: Overview + interactive spotlight views
  const railButtons: HTMLButtonElement[] = [];

  const moveIndicator = (btn: HTMLButtonElement | undefined) => {
    if (!btn) return;
    const targetTop = btn.offsetTop + (btn.offsetHeight - 16) / 2;
    railIndicator.style.transform = `translateY(${Math.max(0, targetTop)}px)`;
    railIndicator.style.opacity = "1";
  };

  const renderSpotlight = (entryIndex: number) => {
    const entry = entries[entryIndex];
    if (!entry) return;
    const num = String(entryIndex + 1).padStart(2, "0");
    const total = String(entries.length).padStart(2, "0");
    const hasPrev = entryIndex > 0;
    const hasNext = entryIndex < entries.length - 1;

    spotlight.innerHTML = "";

    const backBtn = document.createElement("button");
    backBtn.type = "button";
    backBtn.className = "rn-spotlight-back";
    backBtn.innerHTML = `<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M7.5 2.5 4 6l3.5 3.5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg><span>Overview</span>`;
    backBtn.addEventListener("click", () => selectView(0));

    const meta = document.createElement("div");
    meta.className = "rn-meta-row";
    const edSpan = document.createElement("span");
    edSpan.className = "rn-edition-label";
    edSpan.textContent = `${num} / ${total}`;
    const dateSpan = document.createElement("span");
    dateSpan.textContent = monthYear;
    meta.append(edSpan, dateSpan);

    const h2 = document.createElement("h2");
    h2.className = "rn-headline rn-spotlight-headline";
    h2.textContent = entry.title;

    const chips = document.createElement("div");
    chips.className = "rn-chips";
    chips.innerHTML = `
      <span class="rn-chip rn-chip-platform">${platform === "Mac" ? APPLE_ICON_SVG : ""}<span>${platform}</span></span>
      <span class="rn-chip rn-chip-version">v${version}</span>
    `;

    spotlight.append(backBtn, meta, h2, chips);

    if (entry.detail) {
      const detail = document.createElement("p");
      detail.className = "rn-spotlight-detail";
      detail.textContent = entry.detail;
      spotlight.append(detail);
    }

    const sig = document.createElement("div");
    sig.className = "rn-entry-sig rn-spotlight-sig";
    const mark = document.createElement("span");
    mark.className = "rn-sig-mark";
    mark.setAttribute("aria-hidden", "true");
    mark.textContent = edition === "aer" ? "A" : "N";
    const sigText = document.createElement("span");
    sigText.className = "rn-sig-text";
    sigText.append("Shipped in ");
    const em = document.createElement("em");
    em.textContent = editionName;
    sigText.append(em);
    sig.append(mark, sigText);
    spotlight.append(sig);

    if (entries.length > 1) {
      const nav = document.createElement("div");
      nav.className = "rn-spotlight-nav";

      const prevBtn = document.createElement("button");
      prevBtn.type = "button";
      prevBtn.className = "rn-nav-btn";
      prevBtn.disabled = !hasPrev;
      prevBtn.textContent = "← Previous";
      prevBtn.addEventListener("click", () => {
        if (hasPrev) selectView(entryIndex);
      });

      const nextBtn = document.createElement("button");
      nextBtn.type = "button";
      nextBtn.className = "rn-nav-btn";
      nextBtn.disabled = !hasNext;
      nextBtn.textContent = "Next →";
      nextBtn.addEventListener("click", () => {
        if (hasNext) selectView(entryIndex + 2);
      });

      nav.append(prevBtn, nextBtn);
      spotlight.append(nav);
    }
  };

  const replayEnter = (el: HTMLElement) => {
    el.classList.remove("is-entering");
    void el.offsetWidth;
    el.classList.add("is-entering");
  };

  const selectView = (index: number) => {
    activeIndex = index;
    railButtons.forEach((btn, idx) => {
      const active = idx === index;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-current", active ? "true" : "false");
    });
    moveIndicator(railButtons[index]);
    main.scrollTo({ top: 0, behavior: "smooth" });

    if (index === 0) {
      spotlight.hidden = true;
      stage.hidden = false;
      replayEnter(stage);
    } else {
      renderSpotlight(index - 1);
      stage.hidden = true;
      spotlight.hidden = false;
      replayEnter(spotlight);
    }
  };

  const createRailItem = (label: string, targetIndex: number, tooltip?: string) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "rn-rail-item";
    if (targetIndex === 0) btn.classList.add("is-active");
    btn.setAttribute("aria-current", targetIndex === 0 ? "true" : "false");
    if (tooltip) btn.title = tooltip;
    const dot = document.createElement("span");
    dot.className = "rn-rail-dot";
    dot.setAttribute("aria-hidden", "true");
    const text = document.createElement("span");
    text.className = "rn-rail-text";
    text.textContent = label;
    btn.append(dot, text);
    btn.addEventListener("click", () => selectView(targetIndex));
    railList.append(btn);
    railButtons.push(btn);
    return btn;
  };

  createRailItem("Overview", 0, "Show all updates");

  entries.forEach(({ title, detail }, index) => {
    const row = document.createElement("li");
    row.className = "rn-entry";
    row.id = `rn-entry-${index}`;
    row.style.setProperty("--rn-order", String(Math.min(index, 7)));
    row.setAttribute("role", "button");
    row.tabIndex = 0;
    row.addEventListener("click", () => selectView(index + 1));
    row.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        selectView(index + 1);
      }
    });

    const heading = document.createElement("h3");
    heading.className = "rn-entry-title";
    heading.textContent = title;
    row.append(heading);

    if (detail) {
      const description = document.createElement("p");
      description.className = "rn-entry-detail";
      description.textContent = detail;
      row.append(description);
    }

    const sig = document.createElement("div");
    sig.className = "rn-entry-sig";
    const mark = document.createElement("span");
    mark.className = "rn-sig-mark";
    mark.setAttribute("aria-hidden", "true");
    mark.textContent = edition === "aer" ? "A" : "N";
    const sigText = document.createElement("span");
    sigText.className = "rn-sig-text";
    sigText.append("Shipped in ");
    const em = document.createElement("em");
    em.textContent = editionName;
    sigText.append(em);
    sig.append(mark, sigText);
    row.append(sig);

    grid.append(row);

    const railLabel = String(index + 1).padStart(2, "0");
    createRailItem(`${railLabel} · ${title}`, index + 1, title);
  });

  // Keyboard arrow navigation between sidebar items
  railList.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      const next = (activeIndex + step + railButtons.length) % railButtons.length;
      selectView(next);
      railButtons[next]?.focus();
    }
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
  requestAnimationFrame(() => moveIndicator(railButtons[0]));
  done.focus({ preventScroll: true });

  let closing = false;

  function removeImmediate() {
    if (!dialog.isConnected) return;
    if (nativeDialog) dialog.close();
    dialog.remove();
    backdrop.remove();
    if (previousFocus instanceof HTMLElement && previousFocus.isConnected) {
      previousFocus.focus({ preventScroll: true });
    }
  }

  function dismiss() {
    if (closing || !dialog.isConnected) return;
    closing = true;
    dismissedInSession.add(visit);
    try { localStorage.setItem(key, version); } catch { /* Session state still applies. */ }
    dialog.classList.add("is-closing");
    backdrop.classList.add("is-closing");
    window.setTimeout(removeImmediate, 170);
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
      const controls = [close, ...railButtons, main, done];
      const index = controls.findIndex((control) => control === document.activeElement);
      const step = event.shiftKey ? -1 : 1;
      event.preventDefault();
      controls[(index + step + controls.length) % controls.length].focus();
    }
  });
  return removeImmediate;
}
