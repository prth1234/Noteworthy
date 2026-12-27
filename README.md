<div align="center">
  <h1>
    <a href="https://github.com/prth1234/Noteworthy" title="Open the Noteworthy repository"><img src="docs/assets/logo.png" alt="Noteworthy app icon" width="56" align="absmiddle" /></a>&nbsp;&nbsp;Noteworthy
  </h1>
  <p><b>Your notes. Your Google Drive. Instant on every Mac.</b></p>
  <p>A Markdown workspace for macOS — block editing, keyboard-first search, and your own Google Drive, cached locally in SQLite.</p>

  <p>
    <a href="https://github.com/prth1234/Noteworthy/actions/workflows/release.yml" title="GitHub Actions macOS DMG build status">
      <img src="https://img.shields.io/github/actions/workflow/status/prth1234/Noteworthy/release.yml?branch=main&label=macOS%20DMG&style=flat-square&labelColor=b30521&color=ffffff" alt="macOS DMG build status" />
    </a>
    <a href="https://github.com/prth1234/Noteworthy/releases/tag/latest" title="Latest universal macOS release">
      <img src="https://img.shields.io/github/v/release/prth1234/Noteworthy?include_prereleases&label=release&style=flat-square&labelColor=b30521&color=ffffff" alt="Latest release" />
    </a>
    <a href="https://github.com/prth1234/Noteworthy/commits/main" title="Latest commit on main">
      <img src="https://img.shields.io/github/last-commit/prth1234/Noteworthy?style=flat-square&labelColor=b30521&color=ffffff" alt="Last commit" />
    </a>
  </p>

  <p>
    <a href="#download-macos-universal" title="Jump to universal DMG downloads">
      <img src="docs/assets/nav-download.svg?v=2" alt="Jump to download DMG" />
    </a>
    <a href="#your-google-drive-zero-lock-in" title="Jump to Google Drive sync overview">
      <img src="docs/assets/nav-sync.svg?v=2" alt="Jump to Google Drive sync" />
    </a>
    <a href="#highlights" title="Jump to workspace highlights">
      <img src="docs/assets/nav-features.svg?v=2" alt="Jump to highlights" />
    </a>
    <a href="#run-locally" title="Jump to local development and install commands">
      <img src="docs/assets/nav-run.svg?v=2" alt="Jump to run locally" />
    </a>
    <a href="docs/index.html" title="Open the interactive Noteworthy project page">
      <img src="docs/assets/nav-site.svg?v=2" alt="Open the project page" />
    </a>
  </p>

  <br/>
  <a href="docs/index.html#inside/editor" title="Open the screenshot gallery on the project page">
    <img src="docs/assets/screenshot-editor.png" alt="Noteworthy’s Dark Graphite editor showing tabs, a release checklist, a table, and a quote" width="100%" />
  </a>
</div>

<br/>

A block Markdown editor with a 28-entry `/` menu, 18 block types, Markdown shortcuts, tables, unified cross-block selection, inline copy chips, and read-only note locking (`Cmd+L`) — without cloud lock-in. Sign in once with Google and pick up your notes on any Mac. Built with **Tauri 2**, **React 19**, **@openai/apps-sdk-ui**, **Tailwind CSS v4**, and **SQLite FTS5**.

<p align="center">
  <a href="src/components/Editor.tsx" title="Open the block Markdown editor implementation">
    <img src="docs/assets/card-editor.svg" alt="Block Markdown editor: 28 slash commands, 18 block types, tables, inline copy chips, and read-only note locking" width="46%" />
  </a>
  <a href="src/lib/driveSync.ts" title="Open the Google Drive appDataFolder sync engine">
    <img src="docs/assets/card-sync.svg" alt="Google Drive ground truth: appDataFolder manifest, per-note JSON, SQLite cache, and sync queue" width="46%" />
  </a>
  <a href="aer" title="Open the lightweight Noteworthy Aer companion app">
    <img src="docs/assets/card-aer.svg" alt="Noteworthy Aer companion: 12.8 MB universal app, 71.6 percent smaller, sharing the same cache and Google sign-in" width="46%" />
  </a>
  <a href="src/lib/shortcuts.ts" title="Open the keyboard shortcut registry">
    <img src="docs/assets/card-shortcuts.svg" alt="Keyboard-first workspace: Cmd+K search, Cmd+L lock, Cmd+H quick open, Cmd+1-9 jumps, and 39 shortcuts" width="46%" />
  </a>
</p>

## Your Google Drive. Zero Lock-In.

Most note apps keep your writing on their servers and charge for sync across devices. Noteworthy keeps your notes in your own Google Drive:

- **Google sign-in** — Open Noteworthy on a new Mac, sign in with Google, and your workspace is there. No extra accounts, no third-party sync servers, and no sync subscription.
- **Google Drive as ground truth, SQLite for speed** — Notes live in your Drive `appDataFolder` as `noteworthy-index.json` plus individual `note-<id>.json` files. A visible `Noteworthy` folder also mirrors notes as Markdown `.md` files, while a local SQLite cache (`noto.db`) with FTS5 keeps note switching and search local.
- **Offline edits stay local first** — Edits save to the local library and queue in `sync_queue` until Google Drive is available, so you can keep working without a connection. Deleted notes stay in Trash for 24 hours before purging.
- **Two apps, one synced library** — **Noteworthy** and **Noteworthy Aer** share the same Google auth session (`google_auth.json`) and local cache (`noto.db`), so notes open in either app.

<p align="center">
  <a href="docs/index.html#sync/1" title="Open the interactive sync step-through on the project page">
    <img src="docs/assets/sync-flow.svg" alt="Sync flow: Editor UI to SQLite cache, driveSync.ts, and Google Drive appDataFolder" width="100%" />
  </a>
</p>

## Download (macOS Universal)

Built for Apple Silicon and Intel by the release workflow on app changes pushed to `main`:

- **[Noteworthy.dmg](https://github.com/prth1234/Noteworthy/releases/download/latest/Noteworthy.dmg)** (~17.5 MB DMG; ~45.2 MB installed universal `.app`) — Full app with 16 themes, 31 fonts, optional tabs, block editor, settings, `Cmd+L` note locking, and `Cmd+H` global quick search.
- **[Noteworthy-Aer.dmg](https://github.com/prth1234/Noteworthy/releases/download/latest/Noteworthy-Aer.dmg)** (~8.6 MB DMG; ~12.8 MB installed universal `.app`, 71.6% smaller than Noteworthy's `.app`) — Lightweight Preact companion sharing the same Google Drive sync, auth session, and local cache.

<sub>All builds are published under the <a href="https://github.com/prth1234/Noteworthy/releases/tag/latest" title="View latest GitHub Release assets">latest release</a>. Sizes are decimal MB from the release artifacts, checked December 23, 2026; they change slightly between rebuilds.</sub>

<details>
<summary><b>Size comparison: Noteworthy vs. Noteworthy Aer</b></summary>

<br/>

| Metric | Noteworthy | Noteworthy Aer | Difference |
| :--- | :---: | :---: | :---: |
| Installed universal `.app` | ~45.2 MB | ~12.8 MB | 71.6% smaller (~32.4 MB saved, 3.5x) |
| Universal `.dmg` | ~17.5 MB | ~8.6 MB | 50.8% smaller (~8.9 MB saved, 2.0x) |

</details>

## Usage modes

<p align="center">
  <a href="docs/index.html#demo/blocks" title="Open the interactive workspace demo on the project page">
    <img src="docs/assets/modes-carousel.svg" alt="Three modes: Noteworthy full workspace, Noteworthy Aer companion, and Google Drive with SQLite cache" width="100%" />
  </a>
</p>

- **Mode 01 — Noteworthy (full workspace):** 16 curated themes, 31 font stacks, optional tab strip, configurable heading and font sizes, block editor with 18 block types, and `Cmd+H` global quick search (~45.2 MB universal `.app`).
- **Mode 02 — Noteworthy Aer (lightweight companion):** Preact UI sharing the same `noto.db` cache, Google sign-in, and block Markdown editor core (~12.8 MB universal `.app`, 71.6% smaller).
- **Mode 03 — Google Drive + SQLite cache:** Both apps share `google_auth.json` and `noto.db` in the data folder, keep pending edits in the local sync queue, and hydrate remote note bodies on demand.

## Highlights

- **Block Markdown editor** — `/` slash menu with 28 entries across Suggested, Basic blocks, Lists, Code, Content, and Productivity; headings, checklists (`[] ` / `Cmd+Enter`), callouts, quotes, tables, dividers, code blocks, bookmarks, images, HTML blocks, inline copy chips, and hover controls on code blocks.
- **Read-only note locking (`Cmd+L`)** — Freeze a note from the header lock icon or `...` menu so reference pages cannot be edited accidentally while keeping copy chips active. `Cmd+Shift+L` locks unlocked notes.
- **Unified cross-block selection** — Drag across paragraphs, lists, and tables with one continuous highlight; copy, cut, paste, format, or delete across blocks, with note-wide `Cmd+Z` undo.
- **Keyboard-first navigation** — `Cmd+K` search palette, `Cmd+H` global quick open, ``Cmd+\`` sidebar toggle (`Cmd+B` when no text is selected), `Cmd+1-9` quick note jump (hold `Cmd` to peek at numbers), `Cmd+N` new note, and `Cmd+,` settings.
- **16 themes and deep customization** — Light and dark palettes, configurable selection highlight color, opacity, and radius, custom note icons, sidebar density and selection style (`squiggle` or `highlight`), optional tabs, and adjustable code block height and wrapping.

## Themes & typography

<p align="center">
  <a href="docs/index.html#themes" title="Open the interactive theme preview on the project page">
    <img src="docs/assets/theme-palette.svg" alt="All 16 Noteworthy themes with sidebar, canvas, elevated, code, and text color swatches" width="100%" />
  </a>
</p>

- **16 curated themes** — 11 light themes (Light Graphite, Pure Light, Sepia, Warm Paper, Slate, Nord Light, Solarized Light, Forest, Ocean, Rosé, Monochrome) and 5 dark themes (Dark Graphite, Pure Dark, Midnight, Nord Dark, Solarized Dark).
- **31 font stacks** — system SF Pro and SF Mono plus sans, serif, monospace, and writing stacks; Google-hosted families load when selected.
- **Per-page typography** — heading and body font sizes, line height, editor width, font family overrides, and per-block code sizing.

## Settings & Customization

<p align="center">
  <a href="docs/index.html#themes" title="Open theme previews on the project page">
    <img src="docs/assets/screenshot-settings-themes.png" alt="Noteworthy Settings showing 16 themes and typography options" width="48%" />
  </a>
  <a href="docs/index.html#themes" title="Open theme previews on the project page">
    <img src="docs/assets/screenshot-settings-customize.png" alt="Noteworthy Settings showing highlight color, opacity, and icon customization" width="48%" />
  </a>
</p>

## Architecture

<div align="center">
  <a href="docs/index.html#reference" title="Open the reference explorer on the project page">
    <img src="docs/assets/architecture.svg" alt="Noteworthy architecture: React 19 frontend and Tauri 2 Rust native shell" width="100%" />
  </a>
</div>

<details>
<summary><b>Source tree &amp; module breakdown</b></summary>

<br/>

```
macOS .app (Tauri 2)
├── src/ — React 19 + TypeScript + Tailwind v4 + @openai/apps-sdk-ui
│   ├── components/ — Sidebar, Tabs, Editor, SearchPalette, QuickSearch, SettingsDialog,
│   │                 FindInNoteBar, FormatMenu, LinkPreview, ReleaseNotes, GoogleLoginScreen
│   ├── lib/blocks.ts — block model ↔ Markdown serializer
│   ├── lib/driveSync.ts — Google PKCE OAuth 2.0, appDataFolder sync, visible Markdown mirror
│   ├── lib/store.ts + lib/syncQueue.ts — SQLite cache, Drive reconciliation, sync queue
│   ├── lib/search.ts — note search scoring and snippets
│   ├── lib/slash.tsx — 28-entry slash command catalog
│   └── lib/themes.ts, lib/fonts.ts, lib/shortcuts.ts — 16 themes, 31 fonts, 39 shortcuts
├── aer/ — Noteworthy Aer (Preact + Tauri 2 lightweight companion)
└── src-tauri/ — SQLite + FTS5, Google OAuth loopback, global shortcuts, updater
```

</details>

## Release notes

In a fresh clone, run `git config --local core.hooksPath .githooks` once. New commit subjects, including those created by `acp`, then get the next `V1.xxx:` prefix automatically.

The release workflow collects highlights since the last published build and puts them in both apps and on GitHub. Each app shows its current version’s highlights once after sign-in.

- Use `Release-note:` in a commit body for a short highlight. An em dash followed by a sentence adds detail.
- Use `Release-note-main:` or `Release-note-aer:` for a change specific to one edition.
- Descriptive `feat:` and `fix:` subjects are used when a commit has no trailer. Use scopes such as `fix(ci):` for changes users do not need to see.

## Run locally

<p align="center">
  <a href="docs/index.html#run" title="Open the commands and captured terminal output on the project page">
    <img src="docs/assets/terminal-demo.svg" alt="Terminal running make validate and make check TS=1, reporting 207 passed, 0 failed and TypeScript OK" width="100%" />
  </a>
</p>

```bash
npm install
make dev                         # Tauri desktop dev mode
make web                         # browser-only Vite dev server (opens browser)
make validate && make check TS=1 # 207 validation checks + TypeScript check
make install REBUILD=1 OPEN=1    # build, install /Applications/Noteworthy.app, launch
```

<details>
<summary><b>Build &amp; install Noteworthy Aer locally</b></summary>

<br/>

```bash
cd aer
npm install
make install REBUILD=1 OPEN=1   # builds & installs /Applications/Noteworthy Aer.app
```

</details>

<details>
<summary><b>Google OAuth environment variables (local &amp; CI)</b></summary>

<br/>

To build with Google Drive sign-in enabled locally, create `.env` and `aer/.env` (both gitignored) with your Desktop OAuth credentials:

```env
VITE_GOOGLE_CLIENT_ID=your-client-id.apps.googleusercontent.com
VITE_GOOGLE_CLIENT_SECRET=your-client-secret
```

For GitHub Actions builds, add `VITE_GOOGLE_CLIENT_ID` and `VITE_GOOGLE_CLIENT_SECRET` as Repository secrets.

</details>

<details>
<summary><b>macOS universal app build (Tauri + Rust)</b></summary>

<br/>

Requires Rust (Apple Silicon and Intel supported via universal build):

```bash
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
rustup target add aarch64-apple-darwin x86_64-apple-darwin
npm run tauri:dev    # dev .app
npm run tauri:build  # Noteworthy.app / Noteworthy.dmg
```

Install the same `.app` or `.dmg` on every Mac — one build, all machines.

</details>

<details>
<summary><b>How Google Drive sync works</b></summary>

<br/>

- **Ground truth:** Your Google Drive `appDataFolder` stores a lightweight `noteworthy-index.json` manifest plus individual `note-<id>.json` files. A visible `Noteworthy` folder in Drive also mirrors notes as Markdown `.md` files so your writing is readable outside the app.
- **Local cache and pending saves:** `noto.db` (SQLite + FTS5) caches notes and search locally so switching pages and `Cmd+K` search stay local. Pending edits are queued in `sync_queue` and kept locally until saved to Google Drive. The browser build uses IndexedDB and local storage instead of SQLite.
- **Shared across apps:** Both **Noteworthy** and **Noteworthy Aer** read and write the same Google auth session (`google_auth.json`) and local SQLite cache (`noto.db`). On startup and focus, cached notes load from `noto.db`; uncached remote note bodies hydrate on demand.

</details>

## Project page

Open [`docs/index.html`](docs/index.html) for the self-contained project page: screenshot gallery, live `/` slash, search, and offline-queue demos, a sync step-through, reference explorer, 16-theme preview, copyable commands, and terminal replay. It uses inline styles, scripts, and SVG with embedded local screenshots — no build step and no external dependencies.

## Noteworthy Web

[Open Noteworthy Web](https://prth1234.github.io/Noteworthy/). The same editor runs in the browser. The browser saves notes, settings and pending sync changes locally, and can reopen offline after its first online visit. Use your browser's install menu or Safari's **Add to Home Screen** to install it. For changes needed on another device, connect Google Drive under **Settings → Data**. A web session may ask you to reconnect when its Google access expires.

For development, run `npm ci` and `npm run dev`. To host it yourself, run `npm run build` and serve `dist/` over HTTPS. Set `VITE_WEB_BASE` for a subdirectory such as `/Noteworthy/`. GitHub Pages sets this path in the deployment workflow.

To enable Google Drive sync, create an OAuth **Web application** client in the same Google Cloud project as the Mac and iOS apps. Enable the Drive API and configure the project's Google Auth consent screen for the intended audience. Add `https://prth1234.github.io` under **Authorized JavaScript origins**, and leave **Authorized redirect URIs** empty for the popup flow. Add `http://localhost:1420` for Vite development if needed. Supply the public client ID as `VITE_GOOGLE_CLIENT_ID` at build time, or as a GitHub Actions repository variable for GitHub Pages. The web build has no client secret.

On the web, **⌘K**, **⌘S**, and **⌘L** work when the browser passes the keys to the app. **⌘⌥K** and **⌘⌥L** are available for search and locking when the browser reserves those keys. Use **Ctrl** and **Alt** on Windows and Linux. Browser tab and window commands keep their standard shortcuts.
