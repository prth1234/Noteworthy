---
description: Mandatory Design System Squiggle release notes and privacy rules for every commit and release
---

# Release Notes & Commit Rules

Follow [AGENTS.md](../../AGENTS.md) on every commit and release in this repository:

1. **Always write real, user-facing `Release-note:` trailers** (`Release-note:`, `Release-note-main:`, or `Release-note-aer:` in `Title — Plain-English summary.` format). Never leave generic subjects like `fixes` or reuse stale static notes.
2. **Never reveal internal details**: No file paths, code identifiers, APIs, Drive/SQLite/Tauri/Rust internals, CI details, or internal specifications—only user-facing benefits.
3. **Use Design System Squiggle** (`docs/vendor/squiggle-ui.css` & `docs/vendor/squiggle-fonts.css`) for the Release Notes modal (`src/lib/releaseNotes.ts` & `src/components/ReleaseNotes.css`):
   - Curvy, playful, non-boxy silhouette (wavy yellow/cream header, organic curves, bouncy yellow pill CTA, wavy underline, pastel accents, light SVG doodles).
   - Remix the shape, accent color, or doodle slightly on every release so each update feels unique and fun.
   - Keep it borderless, lightweight (pure CSS + inline SVG), and working in both Noteworthy and Noteworthy Aer.
4. **Verify before finishing**: Run `node --test scripts/prepare-release-notes.test.mjs`, `make validate`, `npm run build`, and `cd aer && npm run build`.
