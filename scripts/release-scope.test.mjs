import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import { releaseScopeForFiles } from "./release-scope.mjs";

test("Aer-only changes skip the Noteworthy build", () => {
  assert.deepEqual(releaseScopeForFiles(["aer/src/App.tsx", "aer/src-tauri/src/lib.rs"]), {
    noteworthy: false,
    aer: true,
  });
});

test("Noteworthy-only changes skip the Aer build", () => {
  assert.deepEqual(releaseScopeForFiles(["src/components/Sidebar.tsx", "src-tauri/src/lib.rs"]), {
    noteworthy: true,
    aer: false,
  });
});

test("shared root inputs rebuild both apps", () => {
  for (const file of [
    "src/lib/releaseNotes.ts",
    "src/lib/types.ts",
    "src/components/ReleaseNotes.css",
    "src/assets/release-notes-bg/peach.jpg",
    "src-tauri/src/desktop.rs",
    "scripts/release-background.mjs",
    "scripts/prepare-release-notes.mjs",
  ]) {
    assert.deepEqual(releaseScopeForFiles([file]), { noteworthy: true, aer: true }, file);
  }
});

test("non-app changes do not schedule app builds", () => {
  assert.deepEqual(
    releaseScopeForFiles([
      "docs/SELF_HOSTED_RUNNER.md",
      "README.md",
      ".github/workflows/web.yml",
      "scripts/manage-runner.sh",
      "scripts/prepare-release-notes.test.mjs",
      "scripts/release-scope.test.mjs",
      "scripts/release-background.test.mjs",
      "scripts/web-service-worker.js",
      ".githooks/prepare-commit-msg",
    ]),
    { noteworthy: false, aer: false },
  );
});

test("mixed commits rebuild only affected apps", () => {
  assert.deepEqual(
    releaseScopeForFiles(["scripts/web-service-worker.js", "aer/src/App.tsx", "README.md"]),
    { noteworthy: false, aer: true },
  );
  assert.deepEqual(
    releaseScopeForFiles([".github/workflows/web.yml", "src/components/Sidebar.tsx"]),
    { noteworthy: true, aer: false },
  );
});

test("release workflow edits exercise both apps", () => {
  assert.deepEqual(releaseScopeForFiles([".github/workflows/release.yml"]), {
    noteworthy: true,
    aer: true,
  });
});

test("plans a main push from the previous release manifest commit", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "noteworthy-release-scope-"));
  t.after(() => rmSync(cwd, { recursive: true }));
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  git("init", "--quiet");
  git("config", "user.name", "Release test");
  git("config", "user.email", "test@example.com");
  writeFileSync(join(cwd, "README.md"), "root\n");
  git("add", "README.md");
  git("commit", "-qm", "initial");
  const previous = git("rev-parse", "HEAD");
  const manifest = join(cwd, "latest.json");
  writeFileSync(manifest, JSON.stringify({ commit: previous }));
  mkdirSync(join(cwd, "aer", "src"), { recursive: true });
  writeFileSync(join(cwd, "aer", "src", "App.tsx"), "export {};\n");
  git("add", "aer/src/App.tsx");
  git("commit", "-qm", "Aer change");
  const script = fileURLToPath(new URL("release-scope.mjs", import.meta.url));
  const run = () => JSON.parse(execFileSync(process.execPath, [script, manifest, "", "push", "refs/heads/main"], {
    cwd, encoding: "utf8", env: { ...process.env, GITHUB_OUTPUT: "" },
  }));
  assert.deepEqual(run(), { noteworthy: false, aer: true });
  git("commit", "--allow-empty", "-qm", "docs only");
  writeFileSync(join(cwd, "README.md"), "docs\n");
  git("add", "README.md");
  git("commit", "-qm", "docs update");
  assert.deepEqual(run(), { noteworthy: false, aer: true });
});
