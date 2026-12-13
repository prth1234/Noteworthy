.DEFAULT_GOAL := help

SCRIPT := ./noto

# Optional flags you can pass on the command line:
#   make dev WEB=1 OPEN=1 PORT=1420
#   make build UNIVERSAL=1 INSTALL=1 OPEN=1
#   make open BUILD=1
#   make check TS=1
#   make clean ALL=1
#   make dev ARGS="--no-watch"

DEV_FLAGS := \
	$(if $(WEB),--web) \
	$(if $(OPEN),--open) \
	$(if $(RELEASE),--release) \
	$(if $(NO_WATCH),--no-watch) \
	$(if $(PORT),--port $(PORT))

OPEN_FLAGS := \
	$(if $(BUILD),--build) \
	$(if $(INSTALLED),--installed) \
	$(if $(LOCAL),--local) \
	$(if $(DMG),--dmg) \
	$(if $(WEB),--web) \
	$(if $(NEW),--new)

BUILD_FLAGS := \
	$(if $(WEB),--web) \
	$(if $(UNIVERSAL),--universal) \
	$(if $(DEBUG),--debug) \
	$(if $(APP),--app) \
	$(if $(DMG),--dmg) \
	$(if $(TARGET),--target $(TARGET)) \
	$(if $(OPEN),--open) \
	$(if $(INSTALL),--install)

INSTALL_FLAGS := \
	$(if $(REBUILD),--rebuild) \
	$(if $(UNIVERSAL),--universal) \
	$(if $(OPEN),--open)

PREVIEW_FLAGS := \
	$(if $(PORT),--port $(PORT)) \
	$(if $(OPEN),--open)

CHECK_FLAGS := \
	$(if $(TS),--ts) \
	$(if $(RUST),--rust)

SETUP_FLAGS := \
	$(if $(UNIVERSAL),--universal)

DB_FLAGS := \
	$(if $(SQL),--shell) \
	$(if $(BACKUP),--backup) \
	$(if $(RESET),--reset) \
	$(if $(FORCE),--force)

STOP_FLAGS := \
	$(if $(APP),--app) \
	$(if $(DEV),--dev)

CLEAN_FLAGS := \
	$(if $(DIST),--dist) \
	$(if $(RUST),--rust) \
	$(if $(DEPS),--deps) \
	$(if $(ALL),--all)

.PHONY: help start dev web open build build-all build-universal install install-all uninstall preview validate check setup doctor db stop clean

help: ## Show all make targets and flag examples
	@echo ""
	@echo "Noteworthy (Noto) — Make targets"
	@echo ""
	@grep -E '^[a-zA-Z0-9_-]+:.*?## .*$$' $(MAKEFILE_LIST) | \
		awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-18s\033[0m %s\n", $$1, $$2}'
	@echo ""
	@echo "Examples with flags:"
	@echo "  make start                          # Tauri desktop app (dev)"
	@echo "  make web                            # Browser-only preview (opens browser)"
	@echo "  make dev WEB=1 PORT=3000 OPEN=1     # Web dev on custom port"
	@echo "  make open BUILD=1                   # Open .app (builds first if missing)"
	@echo "  make build UNIVERSAL=1 INSTALL=1    # Universal .app + copy to /Applications"
	@echo "  make install REBUILD=1 OPEN=1       # Rebuild, install & launch"
	@echo "  make check TS=1                     # TypeScript check only"
	@echo "  make db SQL=1                       # Open sqlite3 shell on noto.db"
	@echo "  make clean ALL=1                    # Clean dist, Rust target & node_modules"
	@echo "  ./noto help                         # Full CLI flag reference"
	@echo ""

start: dev ## Alias for 'dev' — start the app

dev: ## Start app in dev mode (WEB=1 OPEN=1 PORT=... RELEASE=1 NO_WATCH=1)
	@$(SCRIPT) dev $(DEV_FLAGS) $(ARGS)

web: ## Start web-only Vite dev server and open browser
	@$(SCRIPT) dev --web --open $(if $(PORT),--port $(PORT)) $(ARGS)

open: ## Open built Noteworthy.app (BUILD=1 INSTALLED=1 LOCAL=1 DMG=1 WEB=1 NEW=1)
	@$(SCRIPT) open $(OPEN_FLAGS) $(ARGS)

build: ## Build app bundle (UNIVERSAL=1 WEB=1 APP=1 DMG=1 DEBUG=1 OPEN=1 INSTALL=1)
	@$(SCRIPT) build $(BUILD_FLAGS) $(ARGS)

build-all: ## Build Noteworthy and Noteworthy Aer in parallel (UNIVERSAL=1 DMG=1)
	@if [ -z "$$TAURI_SIGNING_PRIVATE_KEY" ] && [ -f "$$HOME/.tauri/noteworthy.key" ]; then export TAURI_SIGNING_PRIVATE_KEY="$$HOME/.tauri/noteworthy.key"; fi; \
	$(SCRIPT) build $(BUILD_FLAGS) $(ARGS) & \
	p1=$$!; \
	(cd aer && npx tauri build $(if $(UNIVERSAL),--target universal-apple-darwin) $(if $(DMG),--bundles dmg)) & \
	p2=$$!; \
	wait $$p1 && wait $$p2

build-universal: ## Build universal macOS .app + .dmg (Apple Silicon + Intel)
	@$(SCRIPT) build --universal $(ARGS)

install: ## Install Noteworthy.app to /Applications (REBUILD=1 UNIVERSAL=1 OPEN=1)
	@$(SCRIPT) install $(INSTALL_FLAGS) $(ARGS)

install-all: ## Build and install both Noteworthy.app and Noteworthy Aer.app in parallel
	@$(MAKE) build-all UNIVERSAL=$(UNIVERSAL) && \
	rm -rf "/Applications/Noteworthy.app" "/Applications/Noteworthy Aer.app" && \
	cp -R "src-tauri/target/$(if $(UNIVERSAL),universal-apple-darwin/)release/bundle/macos/Noteworthy.app" "/Applications/Noteworthy.app" & \
	cp -R "aer/src-tauri/target/$(if $(UNIVERSAL),universal-apple-darwin/)release/bundle/macos/Noteworthy Aer.app" "/Applications/Noteworthy Aer.app" & \
	wait

uninstall: ## Remove Noteworthy.app from /Applications
	@$(SCRIPT) uninstall

preview: ## Build frontend and serve with Vite preview (PORT=... OPEN=1)
	@$(SCRIPT) preview $(PREVIEW_FLAGS) $(ARGS)

validate: ## Run validation suite (npm run validate)
	@$(SCRIPT) validate

check: ## Run TypeScript + Rust checks (TS=1 RUST=1)
	@$(SCRIPT) check $(CHECK_FLAGS)

setup: ## Install npm deps (UNIVERSAL=1 adds macOS Rust targets)
	@$(SCRIPT) setup $(SETUP_FLAGS)

doctor: ## Check toolchains, bundles, and SQLite DB status
	@$(SCRIPT) doctor

db: ## Inspect/manage local SQLite DB (SQL=1 BACKUP=1 RESET=1 FORCE=1)
	@$(SCRIPT) db $(DB_FLAGS)

stop: ## Stop running app and/or dev server (APP=1 DEV=1)
	@$(SCRIPT) stop $(STOP_FLAGS)

clean: ## Clean build artifacts (DIST=1 RUST=1 DEPS=1 ALL=1)
	@$(SCRIPT) clean $(CLEAN_FLAGS)
