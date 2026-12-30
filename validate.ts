/* Headless validation: block model, markdown round-trip, slash filter, URLs. */
import { markdownShortcut, blocksToMarkdown, markdownToBlocks, renderInline, toggleWrap, isEffectivelyEmpty, detectFencedCode, detectTable, isNoteEmpty, resolveNewNote, type EmptyCheckNote } from "./src/lib/blocks";
import { filterSlash } from "./src/lib/slash";
import { decorateUrlPaste, domainOf, findUrls } from "./src/lib/urls";
import { THEMES } from "./src/lib/themes";
import { FONTS } from "./src/lib/fonts";
import { SHORTCUTS } from "./src/lib/shortcuts";
import type { Block } from "./src/lib/types";
import {
  clearSyncEntries, enqueueSyncEntries, loadSyncQueueSqlite, markSyncEntriesFailed,
  upsertSyncQueueSqlite, type SyncQueueEntry, type SyncQueueMap,
} from "./src/lib/syncQueue";
import { scoreNoteSearch } from "./src/lib/search";
import { activeNoteAfterRefresh, adjacentNoteVisit, EMPTY_NOTE_HISTORY, recordNoteVisit } from "./src/lib/noteHistory";
import { pickQuickPreferences, readQuickPrefsCache, resolvePrimaryActionNote, writeQuickPrefsCache, QUICK_PREFS_LS_KEY } from "./src/lib/quickPreferences";
import { DEFAULT_SETTINGS } from "./src/lib/types";
import { AUTO_SAVE_DEBOUNCE_MS, AUTO_SAVE_MAX_WAIT_MS, createAutoSaveScheduler, shouldConfirmSyncedEntry } from "./src/lib/autoSave";
import { blocksToMarkdown as aerBlocksToMarkdown, markdownToBlocks as aerMarkdownToBlocks } from "./aer/src/lib/blocks";

let pass = 0, fail = 0;
function eq(name: string, a: unknown, b: unknown) {
  const ok = JSON.stringify(a) === JSON.stringify(b);
  if (ok) pass++; else { fail++; console.error(`FAIL ${name}: got ${JSON.stringify(a)} want ${JSON.stringify(b)}`); }
}

// 1. Markdown shortcuts
eq("h1", markdownShortcut("# Hello")?.type, "h1");
eq("h4", markdownShortcut("#### Deep")?.type, "h4");
eq("h4-rest", markdownShortcut("#### Deep")?.rest, "Deep");
eq("bullet-dash", markdownShortcut("- item")?.type, "bullet");
eq("bullet-star", markdownShortcut("* item")?.type, "bullet");
eq("numbered", markdownShortcut("1. first")?.type, "numbered");
eq("todo", markdownShortcut("- [ ] task")?.type, "todo");
eq("quote", markdownShortcut("> wise")?.type, "quote");
eq("code-lang", markdownShortcut("```python")?.extra?.language, "python");
eq("divider", markdownShortcut("---")?.type, "divider");
eq("plain-null", markdownShortcut("just text"), null);

// 2. Round-trip: blocks -> markdown -> blocks preserves meaning
const blocks: Block[] = [
  { id: "1", type: "h1", text: "Title" },
  { id: "2", type: "paragraph", text: "Hello **bold** and `code`" },
  { id: "3", type: "todo", text: "Buy milk", checked: false },
  { id: "4", type: "todo", text: "Done", checked: true },
  { id: "5", type: "bullet", text: "a" },
  { id: "6", type: "numbered", text: "one" },
  { id: "7", type: "quote", text: "wise words" },
  { id: "8", type: "code", text: "print(1)", language: "python" },
  { id: "9", type: "divider", text: "" },
  { id: "10", type: "table", text: "", table: { headers: ["A", "B"], rows: [["1", "2"]] } },
];
const md = blocksToMarkdown("Doc", blocks);
eq("export-has-title", md.startsWith("# Doc\n"), true);
const stored = blocksToMarkdown("Doc", blocks, false);
const back = markdownToBlocks(stored, "Doc");
eq("rt-length", back.length, blocks.length);
eq("rt-h1", [back[0].type, back[0].text], ["h1", "Title"]);
eq("rt-todo-unchecked", [back[2].type, back[2].checked], ["todo", false]);
eq("rt-todo-checked", [back[3].type, back[3].checked], ["todo", true]);
eq("rt-code", [back[7].type, back[7].language, back[7].text], ["code", "python", "print(1)"]);
const wrappedCode: Block = { id: "wrapped", type: "code", language: "bash", wrap: true, text: "  echo hello\n  echo world" };
const mainWrappedMarkdown = blocksToMarkdown("Doc", [wrappedCode], false);
const aerWrappedMarkdown = aerBlocksToMarkdown([wrappedCode]);
const readWrap = ({ wrap, language, text }: Pick<Block, "wrap" | "language" | "text">) => [wrap, language, text];
eq("code-wrap-main-to-aer", readWrap(aerMarkdownToBlocks(mainWrappedMarkdown)[0]), readWrap(wrappedCode));
eq("code-wrap-aer-to-main", readWrap(markdownToBlocks(aerWrappedMarkdown)[0]), readWrap(wrappedCode));
eq("code-wrap-fence-paste", detectFencedCode(aerWrappedMarkdown), { language: "bash", wrap: true, code: wrappedCode.text });
eq("code-wrap-legacy-off", !!back[7].wrap, false);
eq("code-wrap-toggle-off", blocksToMarkdown("Doc", [{ ...wrappedCode, wrap: false }], false), "```bash\n  echo hello\n  echo world\n```\n");
eq("rt-table", [back[9].type, back[9].table?.headers, back[9].table?.rows], ["table", ["A", "B"], [["1", "2"]]]);
eq("rt-divider", back[8].type, "divider");

// 2b. Bookmark + image survive save → reload (no demotion to paragraphs)
const linkBlocks: Block[] = [
  { id: "b1", type: "bookmark", text: "GitHub - me/app", url: "https://github.com/me/app" },
  { id: "b2", type: "image", text: "pic", url: "https://example.com/a.png" },
  { id: "b3", type: "paragraph", text: "see [docs](https://example.com) here" },
  { id: "b4", type: "paragraph", text: "[GitHub - me/app](https://github.com/me/app)" },
];
const linkBack = markdownToBlocks(blocksToMarkdown("T", linkBlocks, false), "T");
eq("rt-bookmark", [linkBack[0].type, linkBack[0].text, linkBack[0].url], ["bookmark", "GitHub - me/app", "https://github.com/me/app"]);
eq("rt-image", [linkBack[1].type, linkBack[1].text, linkBack[1].url], ["image", "pic", "https://example.com/a.png"]);
eq("rt-inline-link-stays-para", linkBack[2].type, "paragraph");
eq("rt-mention-stays-para", [linkBack[3].type, linkBack[3].text], ["paragraph", "[GitHub - me/app](https://github.com/me/app)"]);

// Legacy body that still embeds the title must not duplicate it on load.
const legacy = markdownToBlocks("# Doc\n\n# Title", "Doc");
eq("legacy-strip", [legacy.length, legacy[0].type, legacy[0].text], [1, "h1", "Title"]);
const kept = markdownToBlocks("# Other\n\ntext", "Doc");
eq("title-kept-if-different", [kept.length, kept[0].text], [2, "Other"]);

// 3. Inline render escapes HTML but formats md
eq("inline-escape", renderInline("<script>").includes("&lt;script&gt;"), true);
eq("inline-bold", renderInline("a **b** c").includes("<strong>b</strong>"), true);
eq("inline-code", renderInline("a `b` c").includes("<code"), true);

// 4. Slash catalog
eq("slash-all", filterSlash("").length >= 20, true);
eq("slash-page-prefix-first", filterSlash("/pa")[0]?.id, "page");
eq("slash-page-exact", filterSlash("/page").map((item) => item.id), ["page"]);
eq("slash-page-excludes-midword-match", filterSlash("/pa").some((item) => item.id === "divider"), false);
eq("slash-h1", filterSlash("/h1").some((i) => i.title === "Heading 1"), true);
eq("slash-h2", filterSlash("/H2").some((i) => i.title === "Heading 2"), true);
eq("slash-code", filterSlash("/code").length >= 3, true);
eq("slash-todo", filterSlash("/todo").some((i) => i.title === "Todo"), true);
eq("slash-table", filterSlash("/table").some((i) => i.title === "Table"), true);
eq("slash-html", filterSlash("/html").some((i) => i.title === "HTML"), true);

// 5. URLs
eq("find-urls", findUrls("see https://example.com/a and http://x.io"), ["https://example.com/a", "http://x.io"]);
eq("domain", domainOf("https://www.example.com/p?q=1"), "example.com");
eq("paste-ask", decorateUrlPaste("https://example.com", "ask"), { mention: false, bookmark: false, suggest: true });
eq("paste-mention", decorateUrlPaste("https://example.com", "mention"), { mention: true, bookmark: false, suggest: false });
eq("paste-bookmark", decorateUrlPaste("https://example.com", "bookmark"), { mention: false, bookmark: true, suggest: false });
eq("paste-off", decorateUrlPaste("https://example.com", "off"), { mention: false, bookmark: false, suggest: false });
eq("paste-plain", decorateUrlPaste("https://example.com", "plain"), { mention: false, bookmark: false, suggest: false });
eq("paste-nonurl", decorateUrlPaste("hello world", "ask"), { mention: false, bookmark: false, suggest: false });

// 7. Wrap/unwrap formatting (powers ⌘B / ⌘I / ⌘E)
eq("wrap-sel", toggleWrap("hello world", 6, 11, "**"), { text: "hello **world**", start: 6, end: 15 });
eq("unwrap-sel", toggleWrap("hello **world**", 6, 15, "**"), { text: "hello world", start: 6, end: 11 });
eq("retoggle", toggleWrap("hello **world**", 6, 15, "**").text, "hello world");

// 15. Rich bridge (WYSIWYG surface ⇄ Markdown storage)
import { htmlToMarkdown, mdToHtml, escapeHtml } from "./src/lib/rich";
eq("rich-bold", htmlToMarkdown("<strong>x</strong>"), "**x**");
eq("rich-b", htmlToMarkdown("<b>x</b>"), "**x**");
eq("rich-italic", htmlToMarkdown("<em>x</em> and <i>y</i>"), "*x* and *y*");
eq("rich-u", htmlToMarkdown("<u>x</u>"), "<u>x</u>");
eq("rich-del", htmlToMarkdown("<del>x</del> and <s>y</s>"), "~~x~~ and ~~y~~");
eq("rich-code", htmlToMarkdown("<code>x</code>"), "`x`");
eq("rich-eq", htmlToMarkdown('<span data-math="1">E</span>'), "$E$");
eq("rich-color", htmlToMarkdown('<span style="color:#ef4444">r</span>'), '<span style="color:#ef4444">r</span>');
eq("rich-link", htmlToMarkdown('<a href="https://x.io">T</a>'), "[T](https://x.io)");
eq("rich-note-link-icon-is-decoration", htmlToMarkdown('<a href="noto://note/example"><i data-note-link-icon="" contenteditable="false"><span>🎯</span></i>Example</a>'), "[Example](noto://note/example)");
eq("rich-nested", htmlToMarkdown("<strong>a <em>b</em></strong>"), "**a *b***");
eq("rich-br", htmlToMarkdown("a<br>b"), "a\nb");
eq("rich-dollar-safe", htmlToMarkdown("costs $5 and $10"), "costs $5 and $10");
eq("rich-strip", htmlToMarkdown('<div class="x">a</div><script>evil()</script>'), "a\nevil()");
eq("rich-style-bold", htmlToMarkdown('<span style="font-weight: bold;">b</span>'), "**b**");
eq("rich-style-italic", htmlToMarkdown('<span style="font-style: italic;">i</span>'), "*i*");
eq("rich-style-mixed", htmlToMarkdown('<span style="font-weight: bold; color:#ef4444">x</span>'), '<span style="color:#ef4444">**x**</span>');
eq("rich-esc", escapeHtml("<b>&"), "&lt;b&gt;&amp;");
eq("rich-roundtrip", htmlToMarkdown(mdToHtml("Hello **bold** and `code` and $E$")), "Hello **bold** and `code` and $E$");

// 14. Inline formatting core (menu + shortcuts share this)
import { inlineWrap, clearInline } from "./src/lib/inline";
eq("iw-bold", inlineWrap("bold"), ["**", "**"]);
eq("iw-underline", inlineWrap("underline"), ["<u>", "</u>"]);
eq("iw-color", inlineWrap("color", "#ef4444"), [`<span style="color:#ef4444">`, "</span>"]);
eq("iw-color-noarg", inlineWrap("color"), null);
eq("clear-all", clearInline("a **b** and `c` and ~~d~~ and <u>e</u> and <span style=\"color:#ef4444\">f</span> and $g$", 0, 999).text, "a b and c and d and e and f and g");
eq("clear-range", clearInline("xx **b** yy", 3, 9), { text: "xx b yy", start: 3, end: 5 });
eq("render-u", renderInline("<u>hi</u>").includes("<u>hi</u>"), true);
eq("render-xss", renderInline(`<img src=x onerror="1">`).includes("<img"), false);
eq("render-span", renderInline(`<span style="color:#ef4444">r</span>`).includes(`<span style="color:#ef4444">`), true);
eq("render-span-evil", renderInline(`<span style="color:red;position:absolute">r</span>`).includes("<span style="), false);
eq("render-equation", renderInline(`$E=mc^2$`).includes("font-style: italic"), true);
eq("render-money-safe", renderInline(`costs $5 and $10 today`).includes("font-style: italic"), false);
eq("wrap-caret", toggleWrap("hi", 2, 2, "**"), { text: "hi****", start: 4, end: 4 });
eq("wrap-italic", toggleWrap("a b", 0, 1, "*"), { text: "*a* b", start: 0, end: 3 });
eq("wrap-code", toggleWrap("x = 1", 0, 5, "`"), { text: "`x = 1`", start: 0, end: 7 });

// 8. Settings defaults (incl. global quick-open)
import { DEFAULT_SETTINGS } from "./src/lib/types";
eq("global-default", DEFAULT_SETTINGS.globalShortcut, "Cmd+H");
eq("global-enabled", DEFAULT_SETTINGS.globalShortcutEnabled, true);
eq("autosave-default", DEFAULT_SETTINGS.autoSave, true);
eq("density-default", DEFAULT_SETTINGS.sidebarDensity, "compact");
eq("code-size-default", DEFAULT_SETTINGS.codeFontSize, 12);
eq("ui-scale-default", DEFAULT_SETTINGS.uiScale, 16);

// 9. Untitled migration: empty bodies count as empty, content does not
eq("empty-blank", isEffectivelyEmpty(""), true);
eq("empty-markers", isEffectivelyEmpty("# \n\n- [ ] \n---\n"), true);
eq("empty-fence", isEffectivelyEmpty("```\n```"), true);
eq("nonempty-text", isEffectivelyEmpty("hello"), false);
eq("nonempty-todo", isEffectivelyEmpty("- [ ] buy milk"), false);

// 11. Junk-note predicate (cleanup job)
import { isJunkNote } from "./src/lib/blocks";
eq("junk-empty", isJunkNote("", ""), true);
eq("junk-untitled-markers", isJunkNote("Untitled", "# \n- [ ] \n"), true);
eq("junk-keeps-draft", isJunkNote("Ideas", ""), false);
eq("junk-keeps-content", isJunkNote("", "hello"), false);

// 12. Icon system (global defaults + per-note resolution)
import { NOTE_ICONS, FAV_ICONS, resolveNoteIcon, tabIconId, sidebarIconId } from "./src/lib/noteIcons";
eq("note-icons-count", NOTE_ICONS.length >= 20, true);
eq("fav-icons-count", FAV_ICONS.length >= 8, true);
eq("icon-default", DEFAULT_SETTINGS.noteIcon, "apps");
eq("fav-default", DEFAULT_SETTINGS.favIcon, "heart");
eq("resolve-override", resolveNoteIcon("fire", "squares"), "fire");
eq("resolve-default", resolveNoteIcon(null, "dot"), "dot");
eq("resolve-bad-fallback", resolveNoteIcon("nope", "alsono"), "apps");
eq("placement-default", DEFAULT_SETTINGS.iconPlacement, "tabs");
eq("place-tabs", tabIconId("fire", "dot", "tabs"), "fire");
eq("place-tabs-dot", sidebarIconId("fire", "dot", "tabs"), null);
eq("place-both", [tabIconId("fire", "dot", "both"), sidebarIconId("fire", "dot", "both")], ["fire", "fire"]);
eq("place-side-tabs", tabIconId("fire", "dot", "sidebar"), "dot");

// 13. Link helpers (unfurl fallbacks + mention detection)
import { isBareUrl, siteHue, flipSiteTitle, amazonSlugTitle, faviconCandidates } from "./src/lib/urls";
eq("bare-yes", isBareUrl("https://ikea.com/a?b=1"), true);
eq("bare-no-text", isBareUrl("see https://ikea.com"), false);
eq("bare-no-md", isBareUrl("[a](https://ikea.com)"), false);
eq("hue-range", siteHue("ikea.com") >= 0 && siteHue("ikea.com") < 360, true);
eq("hue-stable", siteHue("ikea.com") === siteHue("ikea.com"), true);
eq("domain-strip", domainOf("https://www.amazon.in/dp/X?th=1"), "amazon.in");
eq("flip-github", flipSiteTitle("GitHub - prth1234/Noteworthy", "github.com"), "prth1234/Noteworthy - GitHub");
eq("flip-untouched", flipSiteTitle("Some Article - Blog Name", "example.com"), "Some Article - Blog Name");
eq("flip-amazon", flipSiteTitle("Amazon.in: Buy X Online", "amazon.in"), "Buy X Online - Amazon.in");
eq("flip-google", flipSiteTitle("Google Search", "google.com", "https://www.google.com/search?q=godrej+vanantara+how+is+it&sxsrf=abc"), "godrej vanantara how is it");
eq("amz-slug", amazonSlugTitle("https://www.amazon.in/Nestasia-PickSip40-1-2L-Lilac-Haze/dp/B0G4GP792C/ref=xyz?th=1"), "Nestasia PickSip40 1 2L Lilac Haze");
eq("amz-slug-short", amazonSlugTitle("https://www.amazon.in/dp/B0G4GP792C"), null);
eq("amz-flip-generic", flipSiteTitle("amazon.in", "amazon.in", "https://www.amazon.in/Nestasia-PickSip40-1-2L-Lilac-Haze/dp/B0G4GP792C"), "Nestasia PickSip40 1 2L Lilac Haze");
eq("amz-flip-captcha", flipSiteTitle("Sorry! Something went wrong!", "amazon.in", "https://www.amazon.in/dp/B0G4GP792C"), "amazon.in");
eq("amz-strip-suffix", flipSiteTitle("Trunativ Everyday Sweet - Amazon.in", "amazon.in", "https://www.amazon.in/dp/X"), "Trunativ Everyday Sweet");
eq("favicon-candidates-ikea", faviconCandidates("https://www.ikea.com/in/en/p/vihals-day-bed-123/"), [
  "https://www.ikea.com/favicon.ico",
  "https://www.google.com/s2/favicons?domain=www.ikea.com&sz=64",
]);
eq("favicon-candidates-explicit-dedup", faviconCandidates("https://www.flipkart.com/p/123", "https://www.flipkart.com/favicon.ico"), [
  "https://www.flipkart.com/favicon.ico",
  "https://www.google.com/s2/favicons?domain=www.flipkart.com&sz=64",
]);
eq("favicon-candidates-explicit-first", faviconCandidates("https://www.flipkart.com/p/123", "https://static-assets-web.flixcart.com/apple-touch-icon.png"), [
  "https://static-assets-web.flixcart.com/apple-touch-icon.png",
  "https://www.flipkart.com/favicon.ico",
  "https://www.google.com/s2/favicons?domain=www.flipkart.com&sz=64",
]);
eq("favicon-candidates-localhost-blocked", faviconCandidates("http://localhost:3000/test"), []);
eq("favicon-candidates-invalid", faviconCandidates("javascript:alert(1)"), []);

// 10. Paste detectors (tables / fenced code)
eq("fence", detectFencedCode("```python\nprint(1)\n```"), { language: "python", code: "print(1)" });
eq("fence-notext", detectFencedCode("```\ncode\n```"), { language: "text", code: "code" });
eq("fence-crlf", detectFencedCode("```js\r\nlet x = 1;\r\n```"), { language: "js", code: "let x = 1;" });
eq("fence-inline-no", detectFencedCode("use `x` here"), null);
eq("fence-prose-no", detectFencedCode("hello\nworld"), null);
eq("fence-multi-no", detectFencedCode("```python\na\n```\n\n### Heading\n\n```docker\nb\n```"), null);
{
  const multi = markdownToBlocks("```python\na\n```\n\n### **Technical Skills:**\n\n```docker\nb\n```");
  eq("multi-paste-count", multi.length, 3);
  eq("multi-paste-types", multi.map((b) => b.type), ["code", "h3", "code"]);
  eq("multi-paste-langs", [multi[0].language, multi[2].language], ["python", "docker"]);
}
eq("table", detectTable("| A | B |\n| --- | --- |\n| 1 | 2 |"), { headers: ["A", "B"], rows: [["1", "2"]] });
eq("table-multi", detectTable("| A | B |\n|:---|---:|\n| 1 | 2 |\n| 3 | 4 |")?.rows.length, 2);
eq("table-prose-no", detectTable("a | b"), null);
eq("table-single-col-no", detectTable("| A |\n| --- |\n| 1 |"), null);

// 6. Content requirements (original suite)
eq("themes>=15", THEMES.length >= 15, true);
eq("fonts>=30", FONTS.length >= 30, true);
eq("default-theme", THEMES[0].id, "light-graphite");
eq("default-font", FONTS[0].name, "System (SF Pro)");
eq("shortcuts-h1", SHORTCUTS.some((s) => s.id === "h1"), true);
eq("shortcuts-all", SHORTCUTS.length >= 15, true);

{
  const account = "account";
  const notes = ["first", "second", "third", "fourth"].map((id) => ({ id }));
  let history = recordNoteVisit(EMPTY_NOTE_HISTORY, account, "first");
  eq("history-first-back-is-empty", adjacentNoteVisit(history, -1, notes), { index: -1, noteId: null });
  history = recordNoteVisit({ ...history, index: -1 }, account, null);
  eq("history-no-back-from-empty", adjacentNoteVisit(history, -1, notes), null);
  eq("history-forward-from-empty", adjacentNoteVisit(history, 1, notes), { index: 0, noteId: "first" });
  history = recordNoteVisit({ ...history, index: 0 }, account, "first");
  history = recordNoteVisit(history, account, "second");
  history = recordNoteVisit(history, account, "third");
  eq("history-skip-deleted", adjacentNoteVisit(history, -1, notes.filter((note) => note.id !== "second")),
    { index: 0, noteId: "first" });
  history = recordNoteVisit({ ...history, index: 1 }, account, "second");
  eq("history-back-keeps-forward", adjacentNoteVisit(history, 1, notes), { index: 2, noteId: "third" });
  history = recordNoteVisit(history, account, "fourth");
  eq("history-new-visit-branches", history.visits, ["first", "second", "fourth"]);
  eq("history-reset-on-account-change", recordNoteVisit(history, "other-account", "third").visits, ["third"]);
  eq("history-clear-on-sign-out", recordNoteVisit(history, null, "fourth"), EMPTY_NOTE_HISTORY);
  for (let i = 0; i < 50; i++) history = recordNoteVisit(history, account, String(i));
  eq("history-bounded", history.visits, Array.from({ length: 20 }, (_, i) => String(i + 30)));
  eq("history-refresh-keeps-empty-view", activeNoteAfterRefresh({ notes, activeId: null }, notes), null);
  eq("history-refresh-uses-startup-default", activeNoteAfterRefresh({ notes: [], activeId: null }, notes), "first");
}

// 7. Prevent duplicate empty notes (no empties, one empty, many empties, rapid presses)
{
  const mk = (id: string, title = "", body = "", createdAt = 100, extra: Partial<EmptyCheckNote> = {}): EmptyCheckNote =>
    ({ id, title, body, tags: [], deletedAt: null, createdAt, ...extra });

  // Empty definition checks
  eq("empty-blank", isNoteEmpty(mk("a", "   ", "\n  ")), true);
  eq("empty-titled-no", isNoteEmpty(mk("a", "Hello", "")), false);
  eq("empty-body-no", isNoteEmpty(mk("a", "", "text")), false);
  eq("empty-image-no", isNoteEmpty(mk("a", "", "![](https://x.com/a.png)")), false);
  eq("empty-tagged-no", isNoteEmpty(mk("a", "", "", 100, { tags: ["t1"] })), false);
  eq("empty-trashed-no", isNoteEmpty(mk("a", "", "", 100, { deletedAt: 999 })), false);

  // 1) No empties -> creates 1 new note
  let seq = 0;
  const factory = () => mk(`new-${++seq}`, "", "", 500 + seq);
  const r1 = resolveNewNote([mk("n1", "Doc", "hi", 10)], "n1", factory);
  eq("new-none-count", r1.notes.length, 2);
  eq("new-none-reused", r1.reused, false);
  eq("new-none-target", r1.targetId, "new-1");

  // 2) One empty -> reuses it, leaves other notes untouched
  const oneEmpty = [mk("n1", "Doc", "hi", 10), mk("e1", "  ", "\n", 20)];
  const r2 = resolveNewNote(oneEmpty, "n1", factory);
  eq("new-one-count", r2.notes.length, 2);
  eq("new-one-reused", r2.reused, true);
  eq("new-one-target", r2.targetId, "e1");
  eq("new-one-wasActive", r2.wasActive, false);

  // 3) Many empties -> reuses the most recently created one, leaves rest alone
  const manyEmpties = [mk("e-old", "", "", 10), mk("n1", "Doc", "hi", 50), mk("e-newest", "", "", 90), mk("e-mid", "", "", 40)];
  const r3 = resolveNewNote(manyEmpties, "e-newest", factory);
  eq("new-many-count", r3.notes.length, 4);
  eq("new-many-target", r3.targetId, "e-newest");
  eq("new-many-wasActive", r3.wasActive, true);

  // 4) Fast repeated presses -> atomic check-and-create creates at most 1 note
  let stateNotes: EmptyCheckNote[] = [mk("n1", "Doc", "hi", 10)];
  let active: string | null = "n1";
  const ids: string[] = [];
  for (let i = 0; i < 5; i++) {
    const res = resolveNewNote(stateNotes, active, () => mk(`rapid-${++seq}`, "", "", 1000 + seq));
    stateNotes = res.notes;
    active = res.targetId;
    ids.push(res.targetId);
  }
  eq("new-rapid-count", stateNotes.length, 2);
  eq("new-rapid-same-id", new Set(ids).size, 1);
}

// 14. Durable sync queue (auto-queue, retry/error tracking, SQLite persistence, clear on success)
{
  const q: SyncQueueMap = new Map();
  enqueueSyncEntries(q, ["n1", "n2"], "upsert", 100);
  enqueueSyncEntries(q, ["__index__"], "index", 110);
  eq("syncq-enqueue-size", q.size, 3);
  eq("syncq-n1-op", q.get("n1")?.op, "upsert");

  // Failure increments retryCount and records lastError without dropping entries
  markSyncEntriesFailed(q, ["n1", "n2", "__index__"], "Drive update failed (503)");
  eq("syncq-retry-count", q.get("n1")?.retryCount, 1);
  eq("syncq-last-error", q.get("n1")?.lastError, "Drive update failed (503)");
  eq("syncq-keep-on-fail", q.size, 3);

  // Purge overrides upsert to delete
  enqueueSyncEntries(q, ["n2"], "delete", 120);
  eq("syncq-delete-op", q.get("n2")?.op, "delete");
  eq("syncq-delete-resets-retry", q.get("n2")?.retryCount, 0);

  // SQLite mock round-trip: survives restart
// 15. Search ranking (exact word / prefix / acronym beats scattered fuzzy & body)
{
  const tracker = { id: "a", title: "Release Tracker (Backup)", bodyText: "cc account details", tagNames: [], updatedAt: 900 };
  const exactWord = { id: "b", title: "Credit Card + CC", bodyText: "card numbers", tagNames: [], updatedAt: 100 };
  const scattered = { id: "c", title: "Make a Template for Reviews", bodyText: "matrix notes", tagNames: [], updatedAt: 900 };
  const wordPrefix = { id: "d", title: "System Architecture Matrix", bodyText: "regions", tagNames: [], updatedAt: 100 };
  const titlePrefix = { id: "e", title: "Alpha Access Code", bodyText: "123", tagNames: [], updatedAt: 100 };

  const ccHits = [tracker, exactWord]
    .map((n) => ({ id: n.id, hit: scoreNoteSearch(n, "Cc") }))
    .filter((x) => x.hit)
    .sort((a, b) => a.hit!.score - b.hit!.score);
  eq("search-word-top", ccHits[0]?.id, "b");

  const prefixHits = [scattered, wordPrefix]
    .map((n) => ({ id: n.id, hit: scoreNoteSearch(n, "matri") }))
    .filter((x) => x.hit)
    .sort((a, b) => a.hit!.score - b.hit!.score);
  eq("search-word-prefix-top", prefixHits[0]?.id, "d");

  const titlePrefixHits = [{ ...wordPrefix, bodyText: "alpha" }, titlePrefix]
    .map((n) => ({ id: n.id, hit: scoreNoteSearch(n, "alpha") }))
    .filter((x) => x.hit)
    .sort((a, b) => a.hit!.score - b.hit!.score);
  eq("search-title-prefix-top", titlePrefixHits[0]?.id, "e");

  const agNote = { id: "ag", title: "Antigravity Settings", bodyText: "Make voice -> Cmd + D", tagNames: [], updatedAt: 999 };
  eq("search-compact-hyphen", scoreNoteSearch(agNote, "anti-gravity") !== null, true);
  eq("search-compact-hyphen-full", scoreNoteSearch(agNote, "anti-gravity settings") !== null, true);
}

// 16. Multi-section Markdown with multiple headings, dividers, and tables
{
  const multiMd = [
    "## Section One",
    "",
    "| Key | Col A | Col B |",
    "| --- | --- | --- |",
    "| Row 1 | `val-a` | `val-b` |",
    "",
    "---",
    "",
    "## Section Two",
    "",
    "| Name | Col A | Col B |",
    "| --- | --- | --- |",
    "| Item 1 | `a` | `b` |",
  ].join("\n");
  const parsed = markdownToBlocks(multiMd);
  eq("multi-table-detect-null", detectTable(multiMd), null);
  eq("multi-table-types", parsed.map((b) => b.type), ["h2", "table", "divider", "h2", "table"]);
}

// 16. Multi-section Markdown with multiple headings, dividers, and tables
{
  const multiMd = [
    "## Section One",
    "",
    "| Key | Col A | Col B |",
    "| --- | --- | --- |",
    "| Row 1 | `val-a` | `val-b` |",
    "",
    "---",
    "",
    "## Section Two",
    "",
    "| Name | Col A | Col B |",
    "| --- | --- | --- |",
    "| Item 1 | `a` | `b` |",
  ].join("\n");
  const parsed = markdownToBlocks(multiMd);
  eq("multi-table-detect-null", detectTable(multiMd), null);
  eq("multi-table-types", parsed.map((b) => b.type), ["h2", "table", "divider", "h2", "table"]);
}

async function main() {
  const sqliteRows = new Map<string, { note_id: string; op: string; updated_at: number; retry_count: number; last_error: string | null }>();
  const mockDb = {
    execute: async (sql: string, bind: unknown[] = []) => {
      if (sql.startsWith("INSERT INTO sync_queue")) {
        const [note_id, op, updated_at, retry_count, last_error] = bind as [string, string, number, number, string | null];
        sqliteRows.set(note_id, { note_id, op, updated_at, retry_count, last_error });
      } else if (sql.startsWith("DELETE FROM sync_queue")) {
        sqliteRows.delete(bind[0] as string);
      }
    },
    select: async <T,>() => Array.from(sqliteRows.values()) as unknown as T,
  };
  await upsertSyncQueueSqlite(mockDb, Array.from(q.values()) as SyncQueueEntry[]);
  const restarted: SyncQueueMap = new Map();
  await loadSyncQueueSqlite(mockDb, restarted);
  eq("syncq-restart-size", restarted.size, 3);
  eq("syncq-restart-n2-op", restarted.get("n2")?.op, "delete");
  clearSyncEntries(restarted, ["n1", "n2", "__index__"]);
  eq("syncq-clear-empty", restarted.size, 0);

  // QuickSearch preference cache & precedence
  {
    const mem = new Map<string, string>();
    const storage = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => { mem.set(k, v); },
    };
    const notes = [{ id: "abc", title: "Home", icon: "rocket" }];
    const primary = resolvePrimaryActionNote(notes, "abc");
    eq("quick-primary-found", primary, { id: "abc", title: "Home", icon: "rocket" });
    eq("quick-primary-missing", resolvePrimaryActionNote(notes, "nope"), null);

    // Fallback to settings when dedicated quick-prefs cache is empty
    const fb = readQuickPrefsCache({ noteIcon: "dot", iconPlacement: "both" }, storage);
    eq("quick-prefs-fallback-icon", fb.preferences.noteIcon, "dot");
    eq("quick-prefs-fallback-placement", fb.preferences.iconPlacement, "both");

    // Dedicated quick-prefs cache overrides stale noto.v1 fallback
    const freshPrefs = pickQuickPreferences({ ...DEFAULT_SETTINGS, noteIcon: "dot", theme: "pure-dark", searchPrimaryNoteId: "abc" });
    writeQuickPrefsCache({ preferences: freshPrefs, primaryActionNote: primary }, storage);
    const cached = readQuickPrefsCache({ noteIcon: "apps", theme: "light-graphite" }, storage);
    eq("quick-prefs-dedicated-icon", cached.preferences.noteIcon, "dot");
    eq("quick-prefs-dedicated-theme", cached.preferences.theme, "pure-dark");
    eq("quick-prefs-dedicated-primary", cached.primaryActionNote, primary);

    // Corrupt JSON gracefully falls back without throwing
    mem.set(QUICK_PREFS_LS_KEY, "{broken");
    const recovered = readQuickPrefsCache({ noteIcon: "file" }, storage);
    eq("quick-prefs-corrupt-fallback", recovered.preferences.noteIcon, "file");
  }

  // Auto-save scheduler (debounce + maxWait + flush + cancel) & mid-upload revision guard
  {
    eq("autosave-constants", [AUTO_SAVE_DEBOUNCE_MS, AUTO_SAVE_MAX_WAIT_MS], [1500, 8000]);
    let clock = 1000;
    let nextTimerId = 1;
    const timers = new Map<number, { fireAt: number; fn: () => void }>();
    let fires = 0;
    const advanceTo = (target: number) => {
      clock = target;
      for (const [id, entry] of [...timers.entries()].sort((a, b) => a[1].fireAt - b[1].fireAt)) {
        if (entry.fireAt <= clock) {
          timers.delete(id);
          entry.fn();
        }
      }
    };
    const sched = createAutoSaveScheduler(
      () => { fires++; },
      {
        debounceMs: 1500,
        maxWaitMs: 8000,
        now: () => clock,
        setTimer: (fn, ms) => {
          const id = nextTimerId++;
          timers.set(id, { fireAt: clock + ms, fn });
          return id as unknown as ReturnType<typeof setTimeout>;
        },
        clearTimer: (id) => {
          timers.delete(id as unknown as number);
        },
      },
    );

    // 1) Normal trailing-edge debounce waits for 1.5s of quiet
    sched.schedule();
    eq("autosave-scheduled", sched.isScheduled(), true);
    advanceTo(2000); // +1000ms: another keystroke resets trailing timer
    sched.schedule();
    advanceTo(3400); // +1400ms since last keystroke: not yet fired
    eq("autosave-debounce-hold", fires, 0);
    advanceTo(3500); // +1500ms since last keystroke: fires once
    eq("autosave-debounce-fired", [fires, sched.isScheduled()], [1, false]);

    // 2) Continuous typing hits maxWait ceiling (8000ms) without waiting forever
    clock = 10_000;
    for (let step = 0; step < 8; step++) {
      sched.schedule();
      advanceTo(10_000 + (step + 1) * 900); // 900ms between keystrokes (< 1500ms debounce)
    }
    // At t = 17,200 (7200ms elapsed), still hasn't hit 8000ms maxWait
    eq("autosave-maxwait-before", fires, 1);
    sched.schedule(); // Remaining maxWait = 800ms (< 1500ms)
    advanceTo(18_000); // Exactly 8000ms since burst started at 10,000!
    eq("autosave-maxwait-checkpoint", [fires, sched.isScheduled()], [2, false]);

    // 3) Explicit flush fires immediately and clears timer; cancel drops pending timer
    clock = 20_000;
    sched.schedule();
    sched.flush();
    eq("autosave-flush-immediate", [fires, sched.isScheduled()], [3, false]);
    advanceTo(25_000);
    eq("autosave-flush-no-double", fires, 3);
    sched.schedule();
    sched.cancel();
    advanceTo(30_000);
    eq("autosave-cancel-silent", [fires, sched.isScheduled()], [3, false]);

    // 4) Mid-upload keystroke preservation invariant
    const qMap: SyncQueueMap = new Map();
    enqueueSyncEntries(qMap, ["note-a"], "upsert", 5000);
    const snapBeforeUpload = qMap.get("note-a")?.updatedAt;
    eq("autosave-confirm-unchanged", shouldConfirmSyncedEntry(qMap.get("note-a"), snapBeforeUpload), true);
    // Simulate a keystroke arriving during upload (even in the same millisecond!)
    enqueueSyncEntries(qMap, ["note-a"], "upsert", 5000);
    eq("autosave-preserve-mid-upload-edit", shouldConfirmSyncedEntry(qMap.get("note-a"), snapBeforeUpload), false);
    eq("autosave-missing-snap-safe", shouldConfirmSyncedEntry(qMap.get("note-a"), undefined), false);
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}
void main();
}
