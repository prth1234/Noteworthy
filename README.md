<div align="center">
  <img src="docs/assets/logo.png" alt="Noteworthy" width="88" />
  <h1>Noteworthy</h1>
  <p><b>Your notes. Your Google Drive. Instant on every Mac.</b></p>
  <p>A fast, minimal Markdown workspace for macOS — backed by your own Google Drive, cached locally for zero-latency speed.</p>
  <br/>
  <img src="docs/assets/screenshot-editor.png" alt="Noteworthy — local-first Markdown workspace on macOS" width="100%" />
</div>

<br/>

Notion-style `/` blocks, Markdown shortcuts, spreadsheet-style tables, cross-block selection, and minimal hover-only code blocks — without the bloat or cloud lock-in. Sign in once with Google and pick up where you left off on any Mac, online or offline. Built with **Tauri 2**, **React 19**, **@openai/apps-sdk-ui**, **Tailwind CSS v4**, and **SQLite FTS5**.

## Your Google Drive. Zero Lock-In.

Most note apps trap your writing on their servers and charge you to sync across devices. Noteworthy flips that:

- **1-click Google sign-in** — Open Noteworthy on a new Mac, sign in with Google, and your entire workspace is right there. No extra accounts, no third-party servers, no sync subscriptions.
- **Google Drive as ground truth, SQLite for speed** — Your notes live safely in your own Google Drive (`appDataFolder`), while a local SQLite cache makes every page switch, search, and edit instantaneous — even offline.
- **Instant navigation, zero blocking** — Switching notes never waits on the network. Cached notes open in `<1ms`, and new remote notes stream in seamlessly in the background.
- **Two apps, one synced library** — Switch effortlessly between **Noteworthy** (the full workspace) and **Noteworthy Aer** (the ultra-lightweight companion) — both share the same Google session and local cache.

## Download (macOS Universal)

Updated automatically on every push to `main` (Apple Silicon & Intel):

- **[Noteworthy.dmg](https://github.com/prth1234/Noteworthy/releases/download/latest/Noteworthy.dmg)** — Full app (themes, tabs, settings, global search)
- **[Noteworthy-Aer.dmg](https://github.com/prth1234/Noteworthy/releases/download/latest/Noteworthy-Aer.dmg)** — Ultra-lightweight companion (**~74% smaller** `.app`, **~86% lighter** frontend bundle) sharing the same Google Drive sync & local cache

| Metric | Noteworthy | Noteworthy Aer | Lighter by |
| :--- | :---: | :---: | :---: |
| **Installed `.app`** | 17 MB | 4.5 MB | **~73.5%** |
| **Universal `.dmg`** | 12.1 MB | 5.78 MB | **~52.2%** |
| **Frontend bundle** | 924 KB | 128 KB | **~86.1%** |

<sub>All builds are published under the <a href="https://github.com/prth1234/Noteworthy/releases/tag/latest">latest release</a>.</sub>

## Highlights

- **Block Markdown editor** — `/` slash menu, headings, checklists, callouts, quotes, inline tables, and transparent bordered code blocks with hover-only language, height, wrap, and copy controls.
- **Unified cross-block selection** — Drag across paragraphs, lists, and tables with a single continuous highlight; copy, cut, paste, format, or delete across blocks.
- **Keyboard-first navigation** — `⌘K` command & FTS5 search palette, `⌘B` sidebar toggle, `⌘1–9` quick note jump (hold `⌘` to peek numbers), `⌘N` new note, and `⌘,` settings.
- **16 curated themes & deep customization** — Light and dark palettes, optional tabs bar, configurable selection highlight color/opacity/radius, custom note icons, and adjustable code block heights.

## Settings & Customization

<table>
  <tr>
    <td><img src="docs/assets/screenshot-settings-themes.png" alt="Noteworthy Settings — 16 Themes & Typography" width="100%" /></td>
    <td><img src="docs/assets/screenshot-settings-customize.png" alt="Noteworthy Settings — Highlight & Icon Customization" width="100%" /></td>
  </tr>
</table>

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
│   ├── Sidebar · Tabs · Block editor · Cmd+K search · Settings
│   ├── lib/blocks   — block model <-> Markdown serializer
│   ├── lib/slash    — / command catalog
│   ├── lib/store    — persistence (SQLite in Tauri, localStorage fallback)
│   └── lib/themes, lib/fonts, lib/shortcuts, lib/urls, lib/noteIcons
└── Rust shell (src-tauri/) — SQLite + FTS5, filesystem, macOS APIs
```

</details>

## Run locally

```bash
npm install
make dev                        # Tauri desktop dev mode
make start                      # web preview (Vite)
make install REBUILD=1 OPEN=1   # build, install to /Applications/Noteworthy.app & launch
```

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
- **Local cache & offline outbox:** `noto.db` (SQLite + FTS5) caches notes locally so switching pages and `⌘K` search stay instantaneous. Edits while offline queue locally and sync automatically when you're back online.
- **Shared across apps:** Both **Noteworthy** and **Noteworthy Aer** read and write the same shared Google auth session and local SQLite cache.

</details>
