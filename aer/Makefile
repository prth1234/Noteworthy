.PHONY: dev build install stop open check

APP_NAME := Noteworthy Aer.app
BUNDLE := src-tauri/target/release/bundle/macos/$(APP_NAME)
DEST := /Applications/$(APP_NAME)

check:
	npx tsc --noEmit

dev:
	npm run tauri:dev

build:
	npm run tauri:build

stop:
	@pkill -x "noteworthy-lite" 2>/dev/null || true

open:
	@open "$(DEST)"

install: stop
	@if [ "$(REBUILD)" = "1" ] || [ ! -d "$(BUNDLE)" ]; then npm run tauri:build; fi
	@rm -rf "$(DEST)"
	@cp -R "$(BUNDLE)" "$(DEST)"
	@echo "✓ Installed $(DEST)"
	@if [ "$(OPEN)" = "1" ]; then open "$(DEST)"; fi
