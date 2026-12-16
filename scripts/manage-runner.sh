#!/usr/bin/env bash
set -euo pipefail

# Noteworthy Self-Hosted macOS Runner Manager
# Manages a repository-scoped GitHub Actions runner on Apple Silicon (arm64)
# as a persistent user LaunchAgent, plus hybrid local/cloud mode switching.

REPO="prth1234/Noteworthy"
RUNNER_NAME="${NOTEWORTHY_RUNNER_NAME:-macbook-m3pro-arm64}"
RUNNER_LABELS="self-hosted,macOS,ARM64,noteworthy-builder"
RUNNER_DIR="${NOTEWORTHY_RUNNER_DIR:-$HOME/.local/share/noteworthy-runner}"
LOG_DIR="$HOME/Library/Logs/noteworthy-runner"
PLIST_LABEL="com.noteworthy.github-runner"
PLIST_PATH="$HOME/Library/LaunchAgents/${PLIST_LABEL}.plist"

red()    { printf '\033[0;31m%s\033[0m\n' "$*"; }
green()  { printf '\033[0;32m%s\033[0m\n' "$*"; }
yellow() { printf '\033[0;33m%s\033[0m\n' "$*"; }
bold()   { printf '\033[1m%s\033[0m\n' "$*"; }

require_cmd() {
  if ! command -v "$1" >/dev/null 2>&1; then
    red "Missing required command: $1"
    exit 1
  fi
}

ensure_gh_auth() {
  require_cmd gh
  if ! gh auth status >/dev/null 2>&1; then
    red "GitHub CLI is not authenticated. Run: gh auth login"
    exit 1
  fi
}

ensure_arm64() {
  local arch
  arch="$(uname -m)"
  if [[ "$arch" != "arm64" ]]; then
    red "Expected Apple Silicon (arm64), detected: $arch"
    exit 1
  fi
}

ensure_rust_toolchain() {
  export PATH="$HOME/.cargo/bin:$PATH"
  if ! command -v rustup >/dev/null 2>&1; then
    bold "Installing Rust via rustup..."
    curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --no-modify-path
    export PATH="$HOME/.cargo/bin:$PATH"
  fi
  rustup toolchain install stable --profile minimal >/dev/null 2>&1 || rustup install stable
  rustup target add aarch64-apple-darwin x86_64-apple-darwin
  green "Rust ready: $(rustc --version)"
}

install_launchagent() {
  mkdir -p "$HOME/Library/LaunchAgents" "$LOG_DIR"
  local path_val="/opt/homebrew/bin:/usr/local/bin:$HOME/.cargo/bin:/usr/bin:/bin:/usr/sbin:/sbin"
  cat >"$PLIST_PATH" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${PLIST_LABEL}</string>
  <key>WorkingDirectory</key>
  <string>${RUNNER_DIR}</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>-lc</string>
    <string>exec "${RUNNER_DIR}/run.sh"</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>${path_val}</string>
    <key>HOME</key>
    <string>${HOME}</string>
    <key>CI</key>
    <string>true</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>ThrottleInterval</key>
  <integer>10</integer>
  <key>StandardOutPath</key>
  <string>${LOG_DIR}/stdout.log</string>
  <key>StandardErrorPath</key>
  <string>${LOG_DIR}/stderr.log</string>
</dict>
</plist>
EOF
  chmod 644 "$PLIST_PATH"
}

set_repo_var() {
  local name="$1" val="$2"
  if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
    gh variable set "$name" --repo "$REPO" --body "$val" >/dev/null 2>&1 || true
  fi
}

cmd_setup() {
  ensure_arm64
  ensure_gh_auth
  require_cmd curl
  require_cmd tar
  require_cmd node
  require_cmd npm

  bold "1/5 Checking Apple Silicon & Rust toolchain..."
  ensure_rust_toolchain

  bold "2/5 Fetching latest GitHub Actions runner (osx-arm64)..."
  mkdir -p "$RUNNER_DIR" "$LOG_DIR"
  if [[ ! -x "$RUNNER_DIR/config.sh" ]]; then
    local version tar_url tar_file
    version="$(gh api repos/actions/runner/releases/latest --jq '.tag_name' | sed 's/^v//')"
    tar_url="https://github.com/actions/runner/releases/download/v${version}/actions-runner-osx-arm64-${version}.tar.gz"
    tar_file="$(mktemp -t actions-runner-XXXXXX.tar.gz)"
    curl -fsSL "$tar_url" -o "$tar_file"
    tar xzf "$tar_file" -C "$RUNNER_DIR"
    rm -f "$tar_file"
    green "Installed actions/runner v${version} into $RUNNER_DIR"
  else
    green "Runner binaries already present in $RUNNER_DIR"
  fi

  bold "3/5 Registering repository-scoped runner ($RUNNER_NAME)..."
  if [[ ! -f "$RUNNER_DIR/.runner" ]]; then
    local reg_token
    reg_token="$(gh api -X POST "repos/${REPO}/actions/runners/registration-token" --jq '.token')"
    (
      cd "$RUNNER_DIR"
      ./config.sh \
        --url "https://github.com/${REPO}" \
        --token "$reg_token" \
        --name "$RUNNER_NAME" \
        --labels "$RUNNER_LABELS" \
        --work "_work" \
        --replace \
        --unattended
    )
    green "Registered runner '$RUNNER_NAME' with labels: $RUNNER_LABELS"
  else
    green "Runner already configured ($RUNNER_DIR/.runner exists)"
  fi

  bold "4/5 Installing persistent LaunchAgent ($PLIST_LABEL)..."
  install_launchagent
  cmd_start

  bold "5/5 Initializing repository runner mode & availability..."
  set_repo_var "RUNNER_MODE" "auto"
  set_repo_var "RUNNER_AVAILABLE" "true"
  echo ""
  green "Setup complete! Local M3 Pro runner is online and registered."
  yellow "Optional (recommended for instant sleep/offline detection in 'auto' mode):"
  echo "  Create a fine-grained PAT with 'Administration: Read' on ${REPO} and run:"
  echo "  gh secret set RUNNER_CHECK_TOKEN --repo ${REPO}"
}

cmd_start() {
  if [[ ! -f "$PLIST_PATH" ]]; then
    red "LaunchAgent not installed. Run: $0 setup"
    exit 1
  fi
  local uid
  uid="$(id -u)"
  launchctl bootout "gui/${uid}/${PLIST_LABEL}" >/dev/null 2>&1 || true
  launchctl bootstrap "gui/${uid}" "$PLIST_PATH"
  launchctl kickstart -k "gui/${uid}/${PLIST_LABEL}" >/dev/null 2>&1 || true
  set_repo_var "RUNNER_AVAILABLE" "true"
  green "Runner started ($PLIST_LABEL)."
}

cmd_stop() {
  local uid
  uid="$(id -u)"
  launchctl bootout "gui/${uid}/${PLIST_LABEL}" >/dev/null 2>&1 || true
  set_repo_var "RUNNER_AVAILABLE" "false"
  yellow "Runner stopped ($PLIST_LABEL). Cloud fallback will handle builds."
}

cmd_restart() {
  cmd_stop
  sleep 1
  cmd_start
}

cmd_status() {
  export PATH="$HOME/.cargo/bin:$PATH"
  local uid
  uid="$(id -u)"
  bold "=== Local Runner Service ==="
  if launchctl print "gui/${uid}/${PLIST_LABEL}" >/dev/null 2>&1; then
    green "LaunchAgent: loaded ($PLIST_LABEL)"
  else
    yellow "LaunchAgent: not loaded"
  fi
  if pgrep -f "$RUNNER_DIR/bin/Runner.Listener" >/dev/null 2>&1; then
    green "Listener process: running"
  else
    yellow "Listener process: stopped"
  fi

  bold "=== Toolchain ==="
  echo "Arch: $(uname -m) | macOS: $(sw_vers -productVersion)"
  echo "Node: $(node -v 2>/dev/null || echo 'missing') | npm: $(npm -v 2>/dev/null || echo 'missing')"
  echo "Rust: $(rustc --version 2>/dev/null || echo 'missing')"

  if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
    bold "=== GitHub Runner Status ($REPO) ==="
    gh api "repos/${REPO}/actions/runners" \
      --jq '.runners[] | "\(.name): status=\(.status), busy=\(.busy), labels=\([.labels[].name] | join(","))"' 2>/dev/null || echo "No runners registered or insufficient API access"
    local mode avail
    mode="$(gh variable get RUNNER_MODE --repo "$REPO" 2>/dev/null || echo 'auto (default)')"
    avail="$(gh variable get RUNNER_AVAILABLE --repo "$REPO" 2>/dev/null || echo 'unset')"
    echo "Repo RUNNER_MODE: $mode | RUNNER_AVAILABLE: $avail"
  fi
}

cmd_logs() {
  mkdir -p "$LOG_DIR"
  touch "$LOG_DIR/stdout.log" "$LOG_DIR/stderr.log"
  if [[ "${1:-}" == "-f" || "${1:-}" == "--follow" ]]; then
    tail -n 50 -f "$LOG_DIR/stdout.log" "$LOG_DIR/stderr.log"
  else
    bold "=== stdout.log (last 40 lines) ==="
    tail -n 40 "$LOG_DIR/stdout.log"
    bold "=== stderr.log (last 20 lines) ==="
    tail -n 20 "$LOG_DIR/stderr.log"
  fi
}

cmd_mode() {
  ensure_gh_auth
  local mode="${1:-}"
  if [[ -z "$mode" ]]; then
    gh variable get RUNNER_MODE --repo "$REPO" 2>/dev/null || echo "auto"
    return
  fi
  case "$mode" in
    auto|local|cloud)
      gh variable set RUNNER_MODE --repo "$REPO" --body "$mode"
      green "Set repository RUNNER_MODE=$mode"
      ;;
    *)
      red "Invalid mode '$mode'. Use: auto | local | cloud"
      exit 1
      ;;
  esac
}

cmd_release() {
  ensure_gh_auth
  local mode="${1:-auto}"
  case "$mode" in
    auto|local|cloud)
      local ref
      ref="$(git branch --show-current 2>/dev/null || echo main)"
      gh workflow run release.yml --repo "$REPO" --ref "$ref" -f "runner_mode=${mode}"
      green "Triggered release.yml on '${ref}' with runner_mode=${mode}"
      ;;
    *)
      red "Invalid runner_mode '$mode'. Use: auto | local | cloud"
      exit 1
      ;;
  esac
}

cmd_health() {
  export PATH="$HOME/.cargo/bin:$PATH"
  local failures=0
  bold "=== Runner Health Check ==="
  for cmd in node npm rustc cargo codesign xcrun gh; do
    if command -v "$cmd" >/dev/null 2>&1; then
      green "[ok] $cmd -> $(command -v "$cmd")"
    else
      red "[missing] $cmd"
      failures=$((failures + 1))
    fi
  done
  if command -v rustup >/dev/null 2>&1; then
    local targets
    targets="$(rustup target list --installed)"
    for t in aarch64-apple-darwin x86_64-apple-darwin; do
      if grep -qx "$t" <<<"$targets"; then
        green "[ok] rust target $t"
      else
        red "[missing] rust target $t"
        failures=$((failures + 1))
      fi
    done
  fi
  local free_gb
  free_gb="$(df -g "$HOME" | awk 'NR==2 {print $4}')"
  if [[ "${free_gb:-0}" -ge 10 ]]; then
    green "[ok] free disk space: ${free_gb} GB"
  else
    yellow "[warn] low disk space: ${free_gb:-?} GB (recommend >= 10 GB)"
  fi
  if [[ -f "$RUNNER_DIR/.runner" ]] && pgrep -f "$RUNNER_DIR/bin/Runner.Listener" >/dev/null 2>&1; then
    green "[ok] runner listener active"
  else
    yellow "[warn] runner listener not active"
  fi
  return "$failures"
}

cmd_clean_cache() {
  bold "Cleaning runner diagnostic logs and build outputs..."
  rm -rf "$RUNNER_DIR/_diag"/*.log 2>/dev/null || true
  local work_repo="$RUNNER_DIR/_work/Noteworthy/Noteworthy"
  if [[ -d "$work_repo" ]]; then
    rm -rf "$work_repo/out" "$work_repo/aer/out"
    if [[ "${1:-}" == "--all" ]]; then
      rm -rf "$work_repo/src-tauri/target" "$work_repo/aer/src-tauri/target" "$work_repo/node_modules" "$work_repo/aer/node_modules"
      yellow "Cleared all Cargo target/ and node_modules/ caches."
    else
      green "Cleaned out/ and _diag/ logs (kept target/ and node_modules/ caches)."
    fi
  fi
}

cmd_uninstall() {
  cmd_stop
  rm -f "$PLIST_PATH"
  if [[ -f "$RUNNER_DIR/.runner" ]] && command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
    local rem_token
    rem_token="$(gh api -X POST "repos/${REPO}/actions/runners/remove-token" --jq '.token' 2>/dev/null || true)"
    if [[ -n "$rem_token" ]]; then
      (cd "$RUNNER_DIR" && ./config.sh remove --token "$rem_token") || true
    fi
  fi
  rm -rf "$RUNNER_DIR"
  green "Uninstalled local runner and LaunchAgent."
}

usage() {
  cat <<EOF
Usage: $(basename "$0") <command> [args]

Commands:
  setup                 Install Rust targets, download/register runner, start LaunchAgent
  start                 Start local runner LaunchAgent and mark runner available
  stop                  Stop local runner LaunchAgent and mark runner unavailable
  restart               Restart local runner LaunchAgent
  status                Show service, toolchain, and GitHub runner status
  logs [-f|--follow]    Show or tail runner logs
  mode [auto|local|cloud]  Get or set default repository RUNNER_MODE
  release [auto|local|cloud]  Trigger release.yml workflow_dispatch
  health                Run local build environment & runner health checks
  clean-cache [--all]   Clean diag logs & outputs (--all also clears target/ & node_modules/)
  uninstall             Deregister runner, unload LaunchAgent, remove runner directory
EOF
}

case "${1:-}" in
  setup)       shift; cmd_setup "$@" ;;
  start)       shift; cmd_start "$@" ;;
  stop)        shift; cmd_stop "$@" ;;
  restart)     shift; cmd_restart "$@" ;;
  status)      shift; cmd_status "$@" ;;
  logs)        shift; cmd_logs "$@" ;;
  mode)        shift; cmd_mode "$@" ;;
  release)     shift; cmd_release "$@" ;;
  health)      shift; cmd_health "$@" ;;
  clean-cache) shift; cmd_clean_cache "$@" ;;
  uninstall)   shift; cmd_uninstall "$@" ;;
  -h|--help|"") usage ;;
  *) red "Unknown command: $1"; usage; exit 1 ;;
esac
