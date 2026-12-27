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

### 3. Design System Squiggle — Fresh & Playful Every Release
The Release Notes modal (`src/lib/releaseNotes.ts` + `src/components/ReleaseNotes.css`, shared by both Noteworthy and Noteworthy Aer) **must** use **Design System Squiggle** (`docs/vendor/squiggle-ui.css` and `docs/vendor/squiggle-fonts.css`):
- **Core tokens**: Cream `#f9f4eb`, White `#ffffff`, Squiggle Yellow `#ffe32e`, Ink `#111111`, plus playful pastels (`#fef280` lemon, `#fcdca6` peach, `#ffd2f3` pink, `#e5daf6` violet) and bouncy motion (`cubic-bezier(.34, 1.64, .64, 1)`).
- **Signature elements**: Curvy/wavy organic shapes (not a plain rectangular box), yellow wavy underlines, curvy wave dividers, mono uppercase pill badges, bouncy yellow pill buttons, and playful minimal SVG doodles/illustrations.
- **Make every release unique**: On each new release, lightly remix the Squiggle composition—vary the curvy wave shape, pastel accent color, header doodle/illustration, or tilted version sticker—so users get a fun, fresh card every time they update.
- **Keep it clean & lightweight**: No heavy grey borders, no extra npm packages, pure CSS + inline SVG only, and verify both Noteworthy (`npm run build`) and Aer (`cd aer && npm run build`) plus `make validate` and `node --test scripts/prepare-release-notes.test.mjs`.
