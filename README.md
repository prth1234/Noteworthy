<div align="center">
  <img src="docs/assets/logo.png" alt="Noteworthy" width="88" />
  <h1>Noteworthy</h1>
  <p><b>Your notes. Your Google Drive. Instant on every Mac.</b></p>
  <p>A fast, minimal Markdown workspace for macOS — backed by your own Google Drive, cached locally in SQLite for zero-latency speed.</p>

  <p>
    <a href="https://github.com/prth1234/Noteworthy/actions/workflows/release.yml" title="GitHub Actions macOS DMG build status">
      <img src="https://img.shields.io/github/actions/workflow/status/prth1234/Noteworthy/release.yml?branch=main&label=macOS%20DMG&style=flat-square" alt="macOS DMG build status" />
    </a>
    <a href="https://github.com/prth1234/Noteworthy/releases/tag/latest" title="Latest universal macOS release">
      <img src="https://img.shields.io/github/v/release/prth1234/Noteworthy?include_prereleases&label=release&style=flat-square" alt="Latest release" />
    </a>
    <a href="https://github.com/prth1234/Noteworthy/commits/main" title="Latest commit on main">
      <img src="https://img.shields.io/github/last-commit/prth1234/Noteworthy?style=flat-square" alt="Last commit" />
    </a>
  </p>

  <p>
    <a href="#download-macos-universal" title="Jump to universal DMG downloads">
      <img src="docs/assets/nav-download.svg" alt="Download DMG" />
    </a>
    <a href="#your-google-drive-zero-lock-in" title="Jump to Google Drive sync overview">
      <img src="docs/assets/nav-sync.svg" alt="Google Drive sync" />
    </a>
    <a href="#highlights" title="Jump to editor and workspace highlights">
      <img src="docs/assets/nav-features.svg" alt="Highlights" />
    </a>
    <a href="#run-locally" title="Jump to local development and install commands">
      <img src="docs/assets/nav-run.svg" alt="Run locally" />
    </a>
    <a href="docs/index.html" title="Open the interactive Noteworthy project page">
      <img src="docs/assets/nav-site.svg" alt="Project page" />
    </a>
  </p>

  <br/>
  <img src="docs/assets/screenshot-editor.png" alt="Noteworthy — Markdown workspace on macOS" width="100%" />
</div>

<br/>

Notion-style `/` blocks, Markdown shortcuts, spreadsheet-style tables, cross-block selection, inline copy chips, note locking (`Cmd+E`), and minimal hover-only code blocks — without cloud lock-in. Sign in once with Google and pick up where you left off on any Mac. Built with **Tauri 2**, **React 19**, **@openai/apps-sdk-ui**, **Tailwind CSS v4**, and **SQLite FTS5**.

<p align="center">
  <a href="src/components/Editor.tsx" title="Open the block Markdown editor implementation">
    <img src="docs/assets/card-editor.svg" alt="Block Markdown editor module" width="46%" />
  </a>
  <a href="src/lib/driveSync.ts" title="Open the Google Drive appDataFolder sync engine">
    <img src="docs/assets/card-sync.svg" alt="Google Drive ground truth sync module" width="46%" />
  </a>
  <a href="aer" title="Open the lightweight Noteworthy Aer companion app">
    <img src="docs/assets/card-aer.svg" alt="Noteworthy Aer companion app" width="46%" />
  </a>
  <a href="src/lib/shortcuts.ts" title="Open the keyboard shortcut registry">
    <img src="docs/assets/card-shortcuts.svg" alt="Keyboard-first workspace shortcuts" width="46%" />
  </a>
</p>

## Your Google Drive. Zero Lock-In.

Most note apps trap your writing on their servers and charge you to sync across devices. Noteworthy flips that:

- **1-click Google sign-in** — Open Noteworthy on a new Mac, sign in with Google, and your entire workspace is right there. No extra accounts, no third-party servers, no sync subscriptions.
- **Google Drive as ground truth, SQLite for speed** — Your notes live safely in your own Google Drive (`appDataFolder`), while a local SQLite cache (`noto.db`) speeds up page switches and search.
- **Instant navigation, zero blocking** — Switching notes never waits on the network. Cached notes open in `<1ms`, and uncached remote notes open immediately with a minimal loading indicator while streaming in.
- **Two apps, one synced library** — Switch effortlessly between **Noteworthy** (the full workspace) and **Noteworthy Aer** (the ultra-lightweight companion) — both share the same Google session and local cache.

<p align="center">
  <img src="docs/assets/sync-flow.svg" alt="Animated flow from Editor UI to SQLite noto.db cache, driveSync.ts, and Google Drive appDataFolder" width="100%" />
</p>

## Download (macOS Universal)

Updated automatically on every push to `main` (Apple Silicon & Intel):

- **[Noteworthy.dmg](https://github.com/prth1234/Noteworthy/releases/download/latest/Noteworthy.dmg)** (12.1 MB DMG / 35.2 MB universal `.app`) — Full app (16 themes, tabs, settings, configurable heading size, `Cmd+H` global quick search)
- **[Noteworthy-Aer.dmg](https://github.com/prth1234/Noteworthy/releases/download/latest/Noteworthy-Aer.dmg)** (5.78 MB DMG / 9.2 MB universal `.app`) — Ultra-lightweight companion (**73.74% smaller** `.app` — **25.95 MB saved**, **3.81x** smaller, **~86.1% lighter** frontend bundle) sharing the same Google Drive sync & local cache

<sub>All builds are published under the <a href="https://github.com/prth1234/Noteworthy/releases/tag/latest" title="View latest GitHub Release assets">latest release</a>.</sub>

<details>
<summary><b>Size comparison: Noteworthy vs. Noteworthy Aer</b></summary>

<br/>

| Metric | Noteworthy | Noteworthy Aer | Difference |
| :--- | :---: | :---: | :---: |
| Installed universal `.app` | 35.2 MB | 9.2 MB | 73.74% smaller (25.95 MB saved, 3.81x) |
| Universal `.dmg` | 12.1 MB | 5.78 MB | ~52.2% smaller |
| Frontend bundle (`dist/`) | 924 KB | 128 KB | ~86.1% lighter |

</details>

## Usage modes

<p align="center">
  <img src="docs/assets/modes-carousel.svg" alt="Cycling through Noteworthy full workspace, Noteworthy Aer companion, and Google Drive sync" width="100%" />
</p>

- **Mode 01 — Noteworthy (full workspace):** 16 curated themes, optional tab strip, configurable heading and font sizes, link icon picker, and `Cmd+H` global quick search (`35.2 MB` universal `.app`).
- **Mode 02 — Noteworthy Aer (lightweight companion):** Preact-based `9.2 MB` universal `.app` (`128 KB` frontend bundle, `3.81x` smaller) with resizable sidebar, `Cmd+`/`Cmd-` zoom, and full editor parity.
- **Mode 03 — Google Drive + SQLite cache:** Both apps share `~/Library/Application Support/com.noto.notes/google_auth.json` and `noto.db`, so edits stay synced across apps and Macs.

## Highlights

- **Block Markdown editor** — `/` slash menu anywhere in a block, headings, checklists (`[] ` / `Cmd+Enter`), callouts, quotes, rich inline table cells, inline copy chips, and transparent bordered code blocks with hover-only language, height, wrap, and copy controls.
- **Read-only note locking (`Cmd+E`)** — Freeze a note from the header lock icon or `...` menu so reference pages cannot be edited accidentally while keeping copy chips active.
- **Unified cross-block selection** — Drag across paragraphs, lists, and tables with a single continuous highlight; copy, cut, paste, format, or delete across blocks, with note-wide `Cmd+Z` undo.
- **Keyboard-first navigation** — `Cmd+K` command & FTS5 search palette, `Cmd+H` global quick-open, `Cmd+B` sidebar toggle, `Cmd+1-9` quick note jump (hold `Cmd` to peek numbers), `Cmd+N` new note, and `Cmd+,` settings.
- **16 curated themes & deep customization** — Light and dark palettes, optional tabs bar, configurable selection highlight color/opacity/radius, custom note icons, and adjustable code block heights.

## Settings & Customization

<p align="center">
  <img src="docs/assets/screenshot-settings-themes.png" alt="Noteworthy Settings — 16 Themes and Typography" width="48%" />
  <img src="docs/assets/screenshot-settings-customize.png" alt="Noteworthy Settings — Highlight and Icon Customization" width="48%" />
</p>

## Architecture

<div align="center">
  <img src="docs/assets/architecture.svg" alt="React frontend and Tauri Rust shell architecture" width="100%" />
</div>

<details>
<summary><b>Source tree &amp; module breakdown</b></summary>

<br/>

```
macOS .app (Tauri 2)
├── React 19 + TypeScript + Tailwind v4 + @openai/apps-sdk-ui  (src/)
│   ├── Sidebar · Tabs · Block editor · Cmd+K search · Settings · GoogleLoginScreen
│   ├── lib/blocks   — block model <-> Markdown serializer
│   ├── lib/driveSync — Google PKCE OAuth 2.0 + appDataFolder 2-tier sync
│   ├── lib/slash    — / command catalog
│   ├── lib/store    — SQLite cache + Drive ground-truth sync + undo history
│   └── lib/themes, lib/fonts, lib/shortcuts, lib/urls, lib/noteIcons
├── aer/ — Noteworthy Aer (Preact + Tauri 2 lightweight companion)
└── Rust shell (src-tauri/) — SQLite + FTS5, Google OAuth loopback, global shortcuts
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
  <img src="docs/assets/terminal-demo.svg" alt="Terminal running make validate and make check TS=1 with 155 passed checks" width="100%" />
</p>

```bash
npm install
make dev                        # Tauri desktop dev mode
make start                      # web preview (Vite)
make validate && make check TS=1 # 155 validation checks + TypeScript check
make install REBUILD=1 OPEN=1   # build, install to /Applications/Noteworthy.app & launch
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

- **Ground truth:** Your Google Drive `appDataFolder` stores a lightweight `noteworthy-index.json` manifest plus individual `note-<id>.json` files — keeping your regular Drive UI completely clutter-free.
- **Local cache and pending saves:** `noto.db` (SQLite + FTS5) caches notes locally so switching pages and `Cmd+K` search stay instantaneous. Pending edits are kept locally until saved to Google Drive.
- **Shared across apps:** Both **Noteworthy** and **Noteworthy Aer** read and write the same shared Google auth session (`google_auth.json`) and local SQLite cache (`noto.db`).

</details>

## Noteworthy Web

[Open Noteworthy Web](https://prth1234.github.io/Noteworthy/). The same editor runs in the browser. The browser saves notes, settings and pending sync changes locally, and can reopen offline after its first online visit. Use your browser's install menu or Safari's **Add to Home Screen** to install it. For changes needed on another device, connect Google Drive under **Settings → Data**. A web session may ask you to reconnect when its Google access expires.

For development, run `npm ci` and `npm run dev`. To host it yourself, run `npm run build` and serve `dist/` over HTTPS. Set `VITE_WEB_BASE` for a subdirectory such as `/Noteworthy/`. GitHub Pages sets this path in the deployment workflow.

To enable Google Drive sync, create an OAuth **Web application** client in the same Google Cloud project as the Mac and iOS apps. Enable the Drive API and configure the project's Google Auth consent screen for the intended audience. Add `https://prth1234.github.io` under **Authorized JavaScript origins**, and leave **Authorized redirect URIs** empty for the popup flow. Add `http://localhost:1420` for Vite development if needed. Supply the public client ID as `VITE_GOOGLE_CLIENT_ID` at build time, or as a GitHub Actions repository variable for GitHub Pages. The web build has no client secret.

On the web, **⌘K**, **⌘S**, and **⌘L** work when the browser passes the keys to the app. **⌘⌥K** and **⌘⌥L** are available for search and locking when the browser reserves those keys. Use **Ctrl** and **Alt** on Windows and Linux. Browser tab and window commands keep their standard shortcuts.
