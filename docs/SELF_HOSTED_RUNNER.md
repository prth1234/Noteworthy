# Self-Hosted macOS CI/CD Runner

Noteworthy uses a hybrid CI/CD pipeline in [`.github/workflows/release.yml`](../.github/workflows/release.yml) that routes macOS builds to your local Apple Silicon MacBook Pro (M3 Pro) when online and idle, with automatic fallback to GitHub-hosted `macos-latest` runners when offline or busy.

## Architecture

```text
GitHub Push / Tag / workflow_dispatch
  │
  ▼
prepare (ubuntu-latest)
  ├── Generate release notes & version
  └── Select runner (auto | local | cloud)
        │
        ├── local ──▶ build-local (self-hosted, macOS, ARM64, noteworthy-builder)
        │               ├── Sequential: Noteworthy → upload Noteworthy-macOS-DMG
        │               └── Sequential: Noteworthy Aer → upload Noteworthy-Aer-macOS-DMG
        │
        └── cloud ──▶ build-noteworthy-cloud (macos-latest) ─┐
                  └── build-aer-cloud (macos-latest) ───────┴─▶ release (ubuntu-latest)
                                                                  └── Publish GitHub Release & updater manifests
```

### Why sequential local builds?

On a single M3 Pro (18 GB RAM, 11 cores), building Noteworthy and Aer sequentially inside `build-local` avoids CPU/RAM contention and Cargo lock contention while reusing persistent `node_modules/` and `src-tauri/target/` caches. On GitHub-hosted cloud runners, the two apps build in parallel across separate VMs.

### Selective app builds

On `main` pushes, `prepare` compares the previous release manifests with the current commit and only builds the apps whose inputs changed. Noteworthy rebuilds for root app changes; Aer rebuilds for `aer/**` changes plus the small set of shared root files it imports (`src/lib/*`, release-note assets/stylesheet, `desktop.rs`, and the menu icon license). Tag pushes and manual dispatches always build both apps, and the rolling `latest` release keeps the previous assets and manifest for any skipped app intact.

The `build-local` and cloud build jobs receive these flags as `build_noteworthy` / `build_aer` outputs and skip the unaffected build, packaging, upload, and cloud job entirely.

### Why `prepare` handles fallback

GitHub Actions does not fall back automatically when multiple labels are passed to `runs-on`. Instead, the `prepare` job inspects `runner_mode` (`workflow_dispatch` input or `RUNNER_MODE` repo variable) and checks runner availability before scheduling **exclusively** either `build-local` or the `*-cloud` jobs. This guarantees zero duplicate builds, zero artifact conflicts, and zero duplicate releases.

---

## One-Time Setup

Prerequisites:
- Apple Silicon Mac (`arm64`)
- `gh` CLI authenticated (`gh auth login`)
- Node.js & npm installed

Run the automated setup script from the repository root:

```bash
./scripts/manage-runner.sh setup
```

What `setup` does:
1. Installs Rust via `rustup` (if missing) and adds `aarch64-apple-darwin` + `x86_64-apple-darwin` targets.
2. Downloads the latest `actions/runner` (`osx-arm64`) into `~/.local/share/noteworthy-runner`.
3. Registers a repository-scoped runner (`macbook-m3pro-arm64`) with labels `self-hosted,macOS,ARM64,noteworthy-builder`.
4. Installs and starts a user LaunchAgent (`~/Library/LaunchAgents/com.noteworthy.github-runner.plist`) that starts on login and logs to `~/Library/Logs/noteworthy-runner/`.
5. Sets repository variables `RUNNER_MODE=auto` and `RUNNER_AVAILABLE=true`.

### Recommended: Live Sleep/Offline Detection (`RUNNER_CHECK_TOKEN`)

`GITHUB_TOKEN` cannot read `/repos/{owner}/{repo}/actions/runners` directly. Without `RUNNER_CHECK_TOKEN`, `auto` mode uses the `RUNNER_AVAILABLE` repository variable (updated by `manage-runner.sh start`/`stop`).

To enable **live API detection** (handles Mac sleep, lid closed, or unexpected power loss):
1. Create a GitHub fine-grained Personal Access Token scoped **only** to `prth1234/Noteworthy` with **Repository permissions → Administration: Read-only**.
2. Save it as a repository secret:
   ```bash
   gh secret set RUNNER_CHECK_TOKEN --repo prth1234/Noteworthy
   ```

---

## Local vs Cloud Quick Guide

With `RUNNER_MODE=auto` and `RUNNER_CHECK_TOKEN` set, **just push to `main`** — no script is needed before pushing.

### When you want **Local** (your MacBook M3 Pro)
- **Normal flow:** Keep your Mac awake and online, then push to `main`. `auto` mode routes to `build-local` automatically.
- **Force local for all pushes** (never fall back to cloud):
  ```bash
  ./scripts/manage-runner.sh mode local
  ```
- **One-off manual release on local:**
  ```bash
  ./scripts/manage-runner.sh release local
  ```

### When you want **Cloud** (GitHub-hosted macOS runners)
- **Automatic:** Sleep/close your Mac or go offline — `auto` mode detects it via `RUNNER_CHECK_TOKEN` and falls back to cloud automatically.
- **Pause local while your Mac stays awake:**
  ```bash
  ./scripts/manage-runner.sh stop    # pushes fall back to cloud
  ./scripts/manage-runner.sh start   # pushes use your Mac again
  ```
- **Switch default to cloud for all pushes:**
  ```bash
  ./scripts/manage-runner.sh mode cloud
  ./scripts/manage-runner.sh mode auto   # switch back to smart auto-switching
  ```
- **One-off manual release on cloud:**
  ```bash
  ./scripts/manage-runner.sh release cloud
  ```

---

## Runner Management Commands

```bash
./scripts/manage-runner.sh <command>
```

| Command | Description |
| --- | --- |
| `setup` | Install Rust targets, download/register runner, start LaunchAgent |
| `start` | Start LaunchAgent and set `RUNNER_AVAILABLE=true` |
| `stop` | Stop LaunchAgent and set `RUNNER_AVAILABLE=false` (routes `auto` to cloud) |
| `restart` | Restart LaunchAgent |
| `status` | Show LaunchAgent, listener process, toolchains, and GitHub runner status |
| `logs [-f]` | View or tail runner `stdout.log` and `stderr.log` |
| `mode [auto\|local\|cloud]` | Get or set repository `RUNNER_MODE` default for push builds |
| `release [auto\|local\|cloud]` | Trigger `release.yml` via `workflow_dispatch` |
| `health` | Verify `node`, `npm`, `rustc`, `cargo`, targets, disk space, and listener |
| `clean-cache [--all]` | Clean `_diag` logs and `out/` (`--all` also wipes `target/` and `node_modules/`) |
| `uninstall` | Deregister runner, unload LaunchAgent, and remove `~/.local/share/noteworthy-runner` |

---

## Security & Reliability

`prth1234/Noteworthy` is a **public** repository. To protect your personal Mac:
- **No PR or fork execution**: `release.yml` has no `pull_request` / `pull_request_target` triggers, and both `prepare` and `build-local` enforce `github.repository == 'prth1234/Noteworthy' && github.event_name != 'pull_request' && github.event_name != 'pull_request_target'`.
- **Recommendation in GitHub Settings**: In **Settings → Actions → General**, set **Fork pull request workflows from outside collaborators** to *Require approval for all outside collaborators*.
- **Filesystem isolation**: Runner workdir is isolated under `~/.local/share/noteworthy-runner/_work`, separate from your personal checkout.
- **No committed secrets**: Registration tokens are fetched ephemerally via `gh api` during `setup` and never written to the repo.
- **Clean workspace across cached runs**: `build-local` preserves `node_modules/` and `target/` caches (`clean: false`) while resetting `tauri.conf.json` and `out/` before and after every build.

---

## Rollback

To immediately revert to 100% GitHub-hosted cloud builds without touching any files:

```bash
./scripts/manage-runner.sh mode cloud
```

To completely remove the local runner from your Mac and GitHub:

```bash
./scripts/manage-runner.sh uninstall
```
