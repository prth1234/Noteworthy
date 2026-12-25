import { test } from "node:test";
import assert from "node:assert/strict";
import { RELEASE_BACKGROUNDS, releaseBackgroundNameForNotes, releaseNoteBackgroundPlugin } from "./release-background.mjs";

test("keeps the deterministic version-based background rotation", () => {
  assert.equal(RELEASE_BACKGROUNDS.length, 10);
  assert.equal(releaseBackgroundNameForNotes('{"version":"0.1.173"}'), "mossgreen");
  assert.equal(releaseBackgroundNameForNotes('{"version":"0.1.174"}'), "navywave");
  assert.equal(releaseBackgroundNameForNotes('{"version":"0.1.175"}'), "peach");
});

test("falls back to the default background without release metadata", () => {
  assert.equal(releaseBackgroundNameForNotes(undefined), "brownweave");
  assert.equal(releaseBackgroundNameForNotes("not json"), "brownweave");
});

test("virtual module imports only the selected background", () => {
  const plugin = releaseNoteBackgroundPlugin('{"version":"0.1.175"}', "/tmp/backgrounds");
  assert.equal(plugin.resolveId("virtual:release-note-background"), "\0virtual:release-note-background");
  assert.equal(plugin.resolveId("other"), null);
  assert.equal(
    plugin.load("\0virtual:release-note-background"),
    'import background from "/tmp/backgrounds/peach.jpg";\nexport default background;',
  );
  assert.equal(plugin.load("other"), null);
});
