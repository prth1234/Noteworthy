const gallery = document.querySelector("#product-gallery");
const tablist = gallery.querySelector("[data-gallery-tabs]");
const tabs = [...tablist.querySelectorAll("[data-view]")];
const panel = document.querySelector("#gallery-panel");
const screenshot = document.querySelector("#product-screenshot");
const title = document.querySelector("#gallery-title");
const description = document.querySelector("#gallery-description");
const enlarge = document.querySelector("#enlarge-screenshot");
const imageMat = screenshot.parentElement;
imageMat.addEventListener("animationend", () => imageMat.classList.remove("is-changing"));

const screenshotDetails = {
  editor: {
    title: "Block editor",
    description: "Tabs, tags, and a launch checklist in Dark Graphite.",
    alt: screenshot.alt,
  },
  search: {
    title: "Quick search",
    description: "Find notes by what you wrote or the tags you added.",
    alt: "Noteworthy’s search palette showing three results for studio",
  },
  themes: {
    title: "Theme settings",
    description: "Choose from 16 themes and customize the sidebar heading.",
    alt: "Noteworthy’s appearance settings showing sidebar controls and light and dark themes",
  },
  customize: {
    title: "Customization",
    description: "Pick the highlight color and opacity that work for you.",
    alt: "Noteworthy’s appearance settings filtered to highlight color and opacity controls",
  },
};

let selectedTab = tabs[0];
let selectionRequest = 0;
const imageCache = new Map();

function loadScreenshot(tab) {
  const url = tab.href;
  if (!imageCache.has(url)) {
    const image = new Image();
    image.src = url;
    imageCache.set(url, image.decode().catch((error) => {
      imageCache.delete(url);
      throw error;
    }));
  }
  return imageCache.get(url);
}

function setTabState(tab) {
  for (const option of tabs) {
    const selected = option === tab;
    option.setAttribute("aria-selected", String(selected));
    option.tabIndex = selected ? 0 : -1;
  }
  panel.setAttribute("aria-labelledby", tab.id);
}

async function selectScreenshot(tab) {
  const request = ++selectionRequest;
  setTabState(tab);

  if (selectedTab === tab) {
    description.textContent = screenshotDetails[tab.dataset.view].description;
    panel.removeAttribute("aria-busy");
    return;
  }

  panel.setAttribute("aria-busy", "true");
  try {
    await loadScreenshot(tab);
  } catch {
    if (request === selectionRequest) {
      setTabState(selectedTab);
      panel.removeAttribute("aria-busy");
      description.textContent = "The selected screenshot could not load. Try again.";
    }
    return;
  }
  if (request !== selectionRequest) return;

  const view = tab.dataset.view;
  const details = screenshotDetails[view];
  selectedTab = tab;
  screenshot.src = tab.href;
  screenshot.alt = details.alt;
  title.textContent = details.title;
  description.textContent = details.description;
  enlarge.href = tab.href;
  panel.dataset.view = view;
  panel.removeAttribute("aria-busy");

  imageMat.classList.remove("is-changing");
  requestAnimationFrame(() => {
    if (request === selectionRequest) imageMat.classList.add("is-changing");
  });
}

function isPlainClick(event) {
  return (event.button === 0 || event.button === undefined) &&
    !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

tablist.setAttribute("role", "tablist");
tablist.setAttribute("aria-label", "Noteworthy screenshots");
panel.setAttribute("role", "tabpanel");
panel.tabIndex = 0;
for (const tab of tabs) {
  tab.setAttribute("role", "tab");
  tab.setAttribute("aria-controls", panel.id);
  tab.addEventListener("click", (event) => {
    if (!isPlainClick(event)) return;
    event.preventDefault();
    void selectScreenshot(tab);
  });
}
setTabState(selectedTab);

tablist.addEventListener("keydown", (event) => {
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  const index = tabs.indexOf(event.target);
  const nextIndex = {
    ArrowLeft: (index + tabs.length - 1) % tabs.length,
    ArrowRight: (index + 1) % tabs.length,
    Home: 0,
    End: tabs.length - 1,
  }[event.key];
  if (index < 0 || nextIndex === undefined) return;
  event.preventDefault();
  const nextTab = tabs[nextIndex];
  nextTab.focus();
  void selectScreenshot(nextTab);
});

document.querySelector("[data-show-themes]").addEventListener("click", (event) => {
  if (!isPlainClick(event)) return;
  event.preventDefault();
  const themes = tabs.find((tab) => tab.dataset.view === "themes");
  void selectScreenshot(themes);
  gallery.scrollIntoView({ block: "start" });
  themes.focus({ preventScroll: true });
});

const dialog = document.querySelector("#screenshot-dialog");
if (typeof dialog.showModal === "function") {
  const largeScreenshot = document.querySelector("#large-screenshot");
  const dialogTitle = document.querySelector("#screenshot-dialog-title");
  const screenshotViewport = document.querySelector("#screenshot-viewport");
  const scaleButton = document.querySelector("#screenshot-scale");

  function setZoom(zoomed) {
    screenshotViewport.classList.toggle("is-zoomed", zoomed);
    scaleButton.textContent = zoomed ? "Fit to screen" : "Zoom in";
    screenshotViewport.scrollTop = 0;
    screenshotViewport.scrollLeft = zoomed ? (screenshotViewport.scrollWidth - screenshotViewport.clientWidth) / 2 : 0;
  }

  scaleButton.addEventListener("click", () => setZoom(!screenshotViewport.classList.contains("is-zoomed")));

  enlarge.addEventListener("click", (event) => {
    if (!isPlainClick(event)) return;
    event.preventDefault();
    largeScreenshot.src = selectedTab.href;
    largeScreenshot.alt = screenshot.alt;
    dialogTitle.textContent = title.textContent;
    dialog.showModal();
    setZoom(false);
  });

  dialog.addEventListener("click", (event) => {
    if (event.target !== dialog) return;
    const { left, right, top, bottom } = dialog.getBoundingClientRect();
    if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) {
      dialog.close();
    }
  });
  dialog.addEventListener("close", () => enlarge.focus({ preventScroll: true }));
}

const blockOptions = document.querySelector(".block-options");
const blockButtons = [...blockOptions.querySelectorAll("[data-block]")];
const examples = document.querySelectorAll("[data-example]");
for (const button of blockButtons) {
  button.addEventListener("click", () => {
    for (const option of blockButtons) {
      option.setAttribute("aria-pressed", String(option === button));
    }
    for (const example of examples) {
      example.hidden = example.dataset.example !== button.dataset.block;
    }
  });
}
blockOptions.hidden = false;

const searchDemo = document.querySelector("#search-demo");
const search = document.querySelector("#demo-search");
const results = [...document.querySelectorAll("#demo-results li")].map((item) => ({
  item,
  keywords: [item.textContent, item.dataset.content].join(" ").toLowerCase(),
}));
const empty = document.querySelector("#empty-results");
const searchStatus = document.querySelector("#search-status");
const notePreview = document.querySelector("#sample-note-preview");
let openSample = null;

function closeSample() {
  openSample?.querySelector("button").setAttribute("aria-expanded", "false");
  openSample = null;
  notePreview.hidden = true;
}

for (const { item } of results) {
  const button = item.querySelector("button");
  button.setAttribute("aria-expanded", "false");
  button.addEventListener("click", () => {
    const wasOpen = openSample === item;
    closeSample();
    if (wasOpen) return;
    openSample = item;
    button.setAttribute("aria-expanded", "true");
    notePreview.querySelector("strong").textContent = button.querySelector("span").textContent;
    notePreview.querySelector("p").textContent = item.dataset.excerpt;
    notePreview.hidden = false;
  });
}

function filterExampleNotes() {
  const words = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  let matchCount = 0;
  for (const { item, keywords } of results) {
    item.hidden = !words.every((word) => keywords.includes(word));
    matchCount += Number(!item.hidden);
  }
  empty.hidden = matchCount > 0;
  if (openSample?.hidden) closeSample();
  searchStatus.textContent = matchCount === 1 ? "1 sample note found." : `${matchCount} sample notes found.`;
}

search.addEventListener("input", filterExampleNotes);
filterExampleNotes();
searchDemo.hidden = false;

const syncPreview = document.querySelector("#sync-preview");
const syncToggle = syncPreview.querySelector(".sync-toggle");
const connectionButtons = [...syncToggle.querySelectorAll("[data-connection]")];
const syncMessage = document.querySelector("#sync-message");
const syncEdit = document.querySelector("#sync-edit");
const syncLinkLabel = document.querySelector("#sync-link-label");
const syncDriveLabel = document.querySelector("#sync-drive-label");
let connection = "online";
let pendingEdits = 0;

syncPreview.addEventListener("animationend", (event) => {
  if (event.animationName === "sync-path") {
    syncPreview.classList.remove("is-flowing");
  }
});

function showSyncPath() {
  if (connection === "offline" || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  syncPreview.classList.remove("is-flowing");
  requestAnimationFrame(() => syncPreview.classList.add("is-flowing"));
}

function describeEdits(count) {
  return count === 1 ? "1 sample edit" : `${count} sample edits`;
}

for (const button of connectionButtons) {
  button.addEventListener("click", () => {
    if (connection === button.dataset.connection) return;
    connection = button.dataset.connection;
    syncPreview.dataset.connection = connection;
    syncPreview.classList.remove("is-flowing");
    syncLinkLabel.textContent = connection === "offline" ? "Paused" : "Connected";
    syncDriveLabel.textContent = connection === "offline" ? "Waiting for connection" : "Ready to sync";
    for (const option of connectionButtons) {
      option.setAttribute("aria-pressed", String(option === button));
    }
    if (connection === "offline") {
      syncMessage.textContent = "Offline · You can still open, search, and edit cached notes.";
    } else if (pendingEdits > 0) {
      syncMessage.textContent = `Back online · ${describeEdits(pendingEdits)} would now sync to Google Drive.`;
      pendingEdits = 0;
      showSyncPath();
    } else {
      syncMessage.textContent = "Notes save on this Mac and sync to Google Drive.";
    }
  });
}
syncEdit.addEventListener("click", () => {
  if (connection === "offline") {
    pendingEdits += 1;
    syncMessage.textContent = `Offline · Saved here. ${describeEdits(pendingEdits)} waiting to sync.`;
  } else {
    syncMessage.textContent = "Online · A sample edit would save here and sync to Google Drive.";
  }
  showSyncPath();
});
syncToggle.hidden = false;
syncEdit.hidden = false;


if ("IntersectionObserver" in window) {
  const navigation = [...document.querySelectorAll(".site-header nav a")];
  const sections = new Map(navigation.map((link) => [
    document.getElementById(link.hash.slice(1)), link,
  ]));
  const visibleSections = new Set();
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting) visibleSections.add(entry.target);
      else visibleSections.delete(entry.target);
    }
    const current = [...sections.keys()].find((section) => visibleSections.has(section));
    for (const [section, link] of sections) {
      if (section === current) link.setAttribute("aria-current", "location");
      else link.removeAttribute("aria-current");
    }
  }, { rootMargin: "-21% 0px -58% 0px" });
  for (const section of sections.keys()) observer.observe(section);
}
