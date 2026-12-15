import { emitTo, listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

import { createDesktopSearch } from "../../../src/lib/desktopSearchBridge";
import { isIOS } from "./platform";

export type { QuickAction } from "../../../src/lib/desktopSearchBridge";

const bridge = createDesktopSearch({ emitTo, listen, invoke, getCurrentWindow });

export const isQuickWindow = (): boolean => (isIOS() ? false : bridge.isQuickWindow());
export const listenWorkspace: typeof bridge.listenWorkspace = (event, handler) =>
  isIOS() ? () => {} : bridge.listenWorkspace(event, handler);
export const serveQuickSearch: typeof bridge.serveQuickSearch = (search) =>
  isIOS() ? () => {} : bridge.serveQuickSearch(search);
export const {
  requestQuickSearch,
  connectQuickSearch,
  hideQuickSearch,
  quickAction,
} = bridge;
