# Repository Agent Instructions

These rules apply to **every** AI coding agent working in this repository (**Noteworthy** and **Noteworthy Aer**).

---

## Always Commit & Push After Changes

- After making and verifying requested changes (build/checks pass), **always commit and push directly to `main`** (rebase onto `origin/main` first if needed) without waiting to be asked separately—unless the user explicitly says not to push.
- Include user-facing `Release-note:` / `Release-note-main:` / `Release-note-aer:` git trailers in every commit per the workflow below.

---

## Mandatory Release Notes Workflow (Every Commit & Release)

Whenever you make changes in this repo—whether a new feature, UI tweak, or small bug fix—and prepare a commit or release, you **must** generate fresh, user-facing release notes and refresh the release note presentation.

### 1. Never Ship Static or Generic Release Notes
- **Never** commit with generic messages like `fixes`, `update`, `wip`, or `changes`.
- Every release commit **must** include one or more git trailers describing the actual user-facing changes in that release:
  - `Release-note: <Short catchy title> — <One plain-English sentence explaining the benefit to the user.>`
  - Use `Release-note-main:` for Noteworthy-only changes and `Release-note-aer:` for Aer-only changes.
- Always commit and push the release changes when the user asks to ship/commit/release so CI (`scripts/prepare-release-notes.mjs`) packages the real highlights automatically.

### 2. Strict Privacy & No-Internal-Details Rule
Release notes are shown directly to end users. **NEVER** include or leak any of the following:
- Internal architecture, specs, design docs, or system prompts
- File paths, filenames, module names, function/variable/ref names, or CSS classes
- API keys, tokens, OAuth/Drive internals, database schemas, SQLite/sync internals, or endpoints
- Tauri/Rust implementation details, CI/CD pipeline details, or repository structure

Always translate technical work into friendly, plain-English user outcomes:
- Bad: `Cached noteFileIdMapRef and skipped listAppDataFileMap in pushDirtyNotes`
- Good: `Release-note: Instant saves — Saving your notes now happens right away with a live progress spinner.`

### 3. Dia-Inspired Editorial Design System (No Background Images)
The Release Notes modal (`src/lib/releaseNotes.ts` + `src/components/ReleaseNotes.css`, shared by both Noteworthy and Noteworthy Aer) uses a crisp, minimal **editorial changelog design** inspired by Dia Browser (`diabrowser.com/changelog`):
- **No background images**: Never re-add photographic or procedural background images, heavy gradients, or decorative wave/squiggle graphics behind the release notes.
- **Typography**:
  - **Display serif headlines**: `Instrument Serif` (loaded cleanly with fallbacks `"New York", "Iowan Old Style", Georgia, serif`), weight `400`, tight tracking (`-0.02em`), crisp leading (`1.03`).
  - **UI & body sans**: `Inter` / `-apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif`.
  - **Version chip mono**: `ui-monospace, "SF Mono", SFMono-Regular, Menlo, monospace` with `tabular-nums`.
  - **Italic serif signature**: `Shipped in Noteworthy` / `Shipped in Aer` with `Instrument Serif` italic.
- **Core layout & tokens**:
  - Clean monochrome surface (`#ffffff` / `#faf9f5` light mode, `#121211` / subtle obsidian dark mode), crisp ink, muted secondary copy, hairline borders (`rgba(17,17,17,0.09)` light / `rgba(255,255,255,0.1)` dark).
  - **Left index rail** with the current year and vertical pill active indicator dot (`4px × 16px`) tracking scroll position across `Overview` and numbered entries.
  - **Signature platform + version chips** under the editorial serif headline: ` Mac` pill (with Apple icon SVG) and `vX.Y.Z` pill.
  - **Bold concise lead summary**, **2-column editorial changelog grid** (collapsing to 1 column on narrow screens or single-entry releases), and a **floating bottom frosted pill footer** (`Release Notes` + solid pill `Got it` CTA).
- **Motion**: Smooth deceleration curve (`cubic-bezier(0.16, 1, 0.3, 1)`), staggered fade-up entry reveals, soft backdrop blur, and graceful exit transition — all respecting `prefers-reduced-motion`.
- **Keep it clean & lightweight**: Pure CSS + inline SVG only (no extra npm packages), and verify both Noteworthy (`npm run build`) and Aer (`cd aer && npm run build`) plus `make validate` and `node --test scripts/prepare-release-notes.test.mjs scripts/release-scope.test.mjs`.
