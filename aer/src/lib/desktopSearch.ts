import { emitTo, listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

import { createDesktopSearch } from "../../../src/lib/desktopSearchBridge";

export type { QuickAction } from "../../../src/lib/desktopSearchBridge";

export const {
  isQuickWindow,
  listenWorkspace,
  serveQuickSearch,
  requestQuickSearch,
  connectQuickSearch,
  hideQuickSearch,
  quickAction,
} = createDesktopSearch({ emitTo, listen, invoke, getCurrentWindow });
