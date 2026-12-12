<div align="center">
  <img src="docs/assets/logo.png" alt="Noteworthy" width="88" />
  <h1>Noteworthy</h1>
  <p>A fast, minimal, local-first Markdown notes app for macOS.</p>
  <br/>
  <img src="docs/assets/screenshot-editor.png" alt="Noteworthy — local-first Markdown workspace on macOS" width="100%" />
</div>

<br/>

Notion-style `/` blocks, Markdown shortcuts, spreadsheet-style tables, cross-block selection, and minimal hover-only code blocks — without the heaviness. Built with **Tauri 2**, **React 19**, **@openai/apps-sdk-ui**, **Tailwind CSS v4**, and **SQLite FTS5**. Offline-first.

## Download (macOS Universal)

Updated automatically on every push to `main` (Apple Silicon & Intel):

- **[Noteworthy.dmg](https://github.com/prth1234/Noteworthy/releases/download/latest/Noteworthy.dmg)** — Full app (themes, tabs, settings, global search)
- **[Noteworthy-Aer.dmg](https://github.com/prth1234/Noteworthy/releases/download/latest/Noteworthy-Aer.dmg)** — Lightweight companion sharing the same local database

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
<summary><b>Sync roadmap (Phase 6)</b></summary>

<br/>

Goal: same build on all Macs, one centralized note library, local-first.

- Each Mac keeps its local SQLite copy (already the source of truth here).
- Additive schema change only: `notes.rev` (Lamport clock), `notes.updated_by` (device id), `notes.deleted` (tombstone), plus an `outbox` op-log table.
- Sync layer: `Local SQLite -> Sync Layer -> Central DB -> other Macs`.
- Offline edits queue in `outbox`, flush on reconnect (last-writer-wins per field with tombstones; conflicts surface side-by-side in the editor for manual merge).
- Notes stay Markdown-portable throughout; sync transports Markdown plus metadata.

</details>
