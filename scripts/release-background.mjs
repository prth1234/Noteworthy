import path from "node:path";

export const RELEASE_BACKGROUNDS = [
  "brownweave",
  "copper",
  "dustyrose",
  "glacierblue",
  "mossgreen",
  "navywave",
  "peach",
  "silverngold",
  "teal",
  "yellow",
];

export function releaseBackgroundNameForNotes(raw) {
  let version = "";
  try {
    const payload = raw ? JSON.parse(raw) : null;
    if (payload && typeof payload === "object" && typeof payload.version === "string") {
      version = payload.version;
    }
  } catch {
    // Development builds without release metadata use the default background.
  }
  const sum = version
    .split(".")
    .reduce((acc, part) => acc + (Number.parseInt(part, 10) || 0), 0);
  const index =
    ((sum % RELEASE_BACKGROUNDS.length) + RELEASE_BACKGROUNDS.length) %
    RELEASE_BACKGROUNDS.length;
  return RELEASE_BACKGROUNDS[index];
}

export function releaseNoteBackgroundPlugin(rawNotes, assetDirectory) {
  const virtualId = "virtual:release-note-background";
  const resolvedId = `\0${virtualId}`;
  const background = path
    .resolve(assetDirectory, `${releaseBackgroundNameForNotes(rawNotes)}.jpg`)
    .replaceAll("\\", "/");

  return {
    name: "noteworthy-release-note-background",
    resolveId(id) {
      return id === virtualId ? resolvedId : null;
    },
    load(id) {
      if (id !== resolvedId) return null;
      return `import background from ${JSON.stringify(background)};\nexport default background;`;
    },
  };
}
