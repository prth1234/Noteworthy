import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import { collectEntries, releaseMarkdown } from "./prepare-release-notes.mjs";

test("writes a clean release summary from explicit notes and user-facing commit types", () => {
  const entries = collectEntries([
    { subject: "feat: this title is superseded", trailers: "Release-note: A little less scrolling — Long lines wrap on demand.\nRelease-note-Aer: Fast search" },
    { subject: "V1.108: fix: Search returns the first match", trailers: "" },
    { subject: "V1.107: fix(ci): repair artifact upload", trailers: "" },
    { subject: "build tooling", trailers: "" },
    { subject: "V1.106: Compact tab menu and add tab shortcuts", trailers: "" },
    { subject: "V1.105: chore: add commit tooling", trailers: "" },
    { subject: "add same note", trailers: "Release-note: A little less scrolling — Long lines wrap on demand." },
  ]);
  assert.deepEqual(entries, [
    { edition: "both", title: "A little less scrolling", detail: "Long lines wrap on demand." },
    { edition: "aer", title: "Fast search" },
    { edition: "both", title: "Search returns the first match" },
    { edition: "both", title: "Compact tab menu and add tab shortcuts" },
  ]);
  assert.match(releaseMarkdown({ version: "0.1.10", entries }), /\*\*Aer\*\* · Fast search/);
  assert.match(releaseMarkdown({ version: "0.1.11", entries: [] }), /Maintenance release\./);
});

test("uses the last published commit and includes changes from pushes that did not release", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "noteworthy-release-notes-"));
  t.after(() => rmSync(cwd, { recursive: true }));
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  git("init", "--quiet");
  git("config", "user.name", "Release test");
  git("config", "user.email", "test@example.com");
  git("commit", "--allow-empty", "-m", "feat: An already released change");
  const published = git("rev-parse", "HEAD");
  git("commit", "--allow-empty", "-m", "feat(aer): Quicker launch");
  const skipped = git("rev-parse", "HEAD");
  git("commit", "--allow-empty", "-m", "Open notes", "-m", "Release-note-main: New search — Find a note with fewer clicks.");
  const manifest = join(cwd, "latest.json");
  writeFileSync(manifest, JSON.stringify({ notes: `Latest build from main (${published})` }));
  const script = fileURLToPath(new URL("prepare-release-notes.mjs", import.meta.url));
  const run = () => JSON.parse(execFileSync(process.execPath, [script, "0.1.12", manifest, skipped], {
    cwd, encoding: "utf8", env: { ...process.env, GITHUB_OUTPUT: "" },
  }));
  const release = run();
  assert.equal(release.commit, git("rev-parse", "HEAD"));
  assert.deepEqual(release.entries, [
    { edition: "main", title: "New search", detail: "Find a note with fewer clicks." },
    { edition: "aer", title: "Quicker launch" },
  ]);
  writeFileSync(manifest, JSON.stringify({ commit: release.commit, release_notes: release }));
  assert.deepEqual(run(), release);
});
