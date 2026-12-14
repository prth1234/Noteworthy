import { emitTo, listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

import { createDesktopSearch } from "./desktopSearchBridge";

export type { QuickAction } from "./desktopSearchBridge";

export const {
  isQuickWindow,
  listenWorkspace,
  serveQuickSearch,
  requestQuickSearch,
  connectQuickSearch,
  hideQuickSearch,
  quickAction,
  backgroundWorkspace,
} = createDesktopSearch({ emitTo, listen, invoke, getCurrentWindow });
