import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

// Root files that Noteworthy Aer imports or bundles into its build.
const AER_SHARED_FILES = new Set([
  "src/lib/noteHistory.ts",
  "src/lib/types.ts",
  "src/lib/releaseNotes.ts",
  "src/lib/editorSelection.ts",
  "src/lib/codeFence.ts",
  "src/lib/desktopSearchBridge.ts",
  "src/lib/autoSave.ts",
  "src/components/ReleaseNotes.css",
  "src-tauri/src/desktop.rs",
  "src-tauri/icons/menu/LUCIDE-LICENSE.txt",
  "scripts/prepare-release-notes.mjs",
  "scripts/release-background.mjs",
]);

const AER_SHARED_PREFIXES = ["aer/", "src/assets/release-notes-bg/"];

// Release-workflow edits and build-planning edits are exercised by building both apps.
const FORCE_BOTH_FILES = new Set([
  ".github/workflows/release.yml",
  "scripts/release-scope.mjs",
]);

const NON_APP_FILES = [
  /^docs\//,
  /\.md$/i,
  /^\.gitignore$/,
  /^LICENSE$/,
  /^Makefile$/,
  /^noto$/,
  /^\.githooks\//,
  /^\.github\/workflows\/web\.yml$/,
  /^scripts\/manage-runner\.sh$/,
  /^scripts\/prepare-release-notes\.test\.mjs$/,
  /^scripts\/release-scope\.test\.mjs$/,
  /^scripts\/release-background\.test\.mjs$/,
  /^scripts\/web-service-worker\.js$/,
];

function isNonAppFile(file) {
  return NON_APP_FILES.some((pattern) => pattern.test(file));
}

function isAerInput(file) {
  if (FORCE_BOTH_FILES.has(file)) return true;
  if (AER_SHARED_FILES.has(file)) return true;
  return AER_SHARED_PREFIXES.some((prefix) => file.startsWith(prefix));
}

function isNoteworthyInput(file) {
  if (FORCE_BOTH_FILES.has(file)) return true;
  if (file.startsWith("aer/")) return false;
  return !isNonAppFile(file);
}

export function releaseScopeForFiles(files) {
  if (!files.length) return { noteworthy: true, aer: true };
  let noteworthy = false;
  let aer = false;
  for (const file of files) {
    if (isAerInput(file)) aer = true;
    if (isNoteworthyInput(file)) noteworthy = true;
  }
  return { noteworthy, aer };
}

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
}

function previousCommit(path) {
  if (!path) return "";
  try {
    const previous = JSON.parse(readFileSync(path, "utf8")) ?? {};
    if (typeof previous.commit === "string" && /^[a-f0-9]{40}$/i.test(previous.commit)) {
      return previous.commit;
    }
    return /\(([a-f0-9]{40})\)$/i.exec(previous.notes ?? "")?.[1] ?? "";
  } catch {
    return "";
  }
}

function plan({ previousPath = "", pushBefore = "", eventName = "", ref = "" } = {}) {
  if (eventName !== "push" || ref.startsWith("refs/tags/")) {
    return { noteworthy: true, aer: true };
  }
  const commit = git("rev-parse", "HEAD");
  let base = "";
  for (const candidate of [previousCommit(previousPath), pushBefore]) {
    if (!/^[a-f0-9]{40}$/i.test(candidate ?? "")) continue;
    try {
      git("merge-base", "--is-ancestor", candidate, commit);
      base = candidate;
      break;
    } catch {
      // A base on another branch cannot describe this push.
    }
  }
  if (!base) return { noteworthy: true, aer: true };
  const output = git("diff", "--name-only", "--no-renames", `${base}..${commit}`);
  const files = output ? output.split(/\r?\n/).filter(Boolean) : [];
  return releaseScopeForFiles(files);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [previousPath, pushBefore, eventName, ref] = process.argv.slice(2);
  const scope = plan({ previousPath, pushBefore, eventName, ref });
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      `noteworthy=${scope.noteworthy}\naer=${scope.aer}\n`,
    );
  } else {
    process.stdout.write(JSON.stringify(scope) + "\n");
  }
}
