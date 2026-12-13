const settingsImages = {
  themes: {
    src: "assets/screenshot-settings-themes.png",
    alt: "Noteworthy settings with theme and typography controls",
  },
  customize: {
    src: "assets/screenshot-settings-customize.png",
    alt: "Noteworthy settings with selection highlight and link icon controls",
  },
};

const settingsButtons = document.querySelectorAll("[data-settings]");
const settingsPreview = document.querySelector("#settings-preview");

for (const button of settingsButtons) {
  button.addEventListener("click", () => {
    const image = settingsImages[button.dataset.settings];
    settingsPreview.src = image.src;
    settingsPreview.alt = image.alt;

    for (const option of settingsButtons) {
      option.setAttribute("aria-pressed", String(option === button));
    }
  });
}

const search = document.querySelector("#demo-search");
const results = document.querySelectorAll("#demo-results li");
const empty = document.querySelector("#empty-results");

function filterExampleNotes() {
  const query = search.value.toLowerCase().trim();
  let matchCount = 0;

  for (const item of results) {
    const text = [item.textContent, item.dataset.content].join(" ").toLowerCase();
    item.hidden = !text.includes(query);
    matchCount += Number(!item.hidden);
  }

  empty.hidden = matchCount > 0;
}

search.addEventListener("input", filterExampleNotes);
filterExampleNotes();

const studioViewport = document.querySelector("#studio-viewport");
const studioVisibility = new IntersectionObserver(([entry], observer) => {
  if (!entry.isIntersecting) return;
  observer.disconnect();
  import("./studio.js")
    .then(({ mountStudio }) => mountStudio(studioViewport))
    .catch((error) => {
      console.warn("Noteworthy is showing the static workspace preview.", error);
    });
}, { rootMargin: "160px" });

studioVisibility.observe(studioViewport);
