const gallery = document.querySelector("#product-gallery");
const tablist = gallery.querySelector("[data-gallery-tabs]");
const tabs = [...tablist.querySelectorAll("[data-view]")];
const panel = document.querySelector("#gallery-panel");
const screenshot = document.querySelector("#product-screenshot");
const title = document.querySelector("#gallery-title");
const description = document.querySelector("#gallery-description");
const enlarge = document.querySelector("#enlarge-screenshot");

const screenshotDetails = {
  editor: {
    title: "Block editor",
    description: "Notes, tables, code, and checklists in one workspace.",
    alt: screenshot.alt,
  },
  themes: {
    title: "Theme settings",
    description: "Choose from 16 themes and adjust the typography.",
    alt: "Noteworthy’s appearance settings showing theme and typography controls",
  },
  customize: {
    title: "Customization",
    description: "Fine-tune selection highlights, link icons, and note icons.",
    alt: "Noteworthy’s customization settings showing selection and icon controls",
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

  const mat = screenshot.parentElement;
  mat.classList.remove("is-changing");
  requestAnimationFrame(() => {
    if (request === selectionRequest) mat.classList.add("is-changing");
  });
}

function isPlainClick(event) {
  return (event.button === 0 || event.button === undefined) &&
    !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

tablist.setAttribute("role", "tablist");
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

  enlarge.addEventListener("click", (event) => {
    if (!isPlainClick(event)) return;
    event.preventDefault();
    largeScreenshot.src = screenshot.currentSrc || screenshot.src;
    largeScreenshot.alt = screenshot.alt;
    dialogTitle.textContent = title.textContent;
    dialog.showModal();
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

const searchDemo = document.querySelector("#search-demo");
const search = document.querySelector("#demo-search");
const results = [...document.querySelectorAll("#demo-results li")].map((item) => ({
  item,
  keywords: [item.textContent, item.dataset.content].join(" ").toLowerCase(),
}));
const empty = document.querySelector("#empty-results");
const searchStatus = document.querySelector("#search-status");

function filterExampleNotes() {
  const words = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  let matchCount = 0;
  for (const { item, keywords } of results) {
    item.hidden = !words.every((word) => keywords.includes(word));
    matchCount += Number(!item.hidden);
  }
  empty.hidden = matchCount > 0;
  searchStatus.textContent = matchCount === 1 ? "1 sample note found." : `${matchCount} sample notes found.`;
}

search.addEventListener("input", filterExampleNotes);
searchDemo.addEventListener("submit", (event) => {
  event.preventDefault();
  filterExampleNotes();
});
filterExampleNotes();

const syncPreview = document.querySelector("#sync-preview");
const syncToggle = syncPreview.querySelector(".sync-toggle");
const connectionButtons = [...syncToggle.querySelectorAll("[data-connection]")];
const syncMessage = document.querySelector("#sync-message");
const connectionMessages = {
  online: "Online · Notes save on this Mac and sync to Google Drive.",
  offline: "Offline · Keep editing on this Mac. Changes sync when you reconnect.",
};
for (const button of connectionButtons) {
  button.addEventListener("click", () => {
    const connection = button.dataset.connection;
    syncPreview.dataset.connection = connection;
    syncMessage.textContent = connectionMessages[connection];
    for (const option of connectionButtons) {
      option.setAttribute("aria-pressed", String(option === button));
    }
  });
}
syncToggle.hidden = false;
