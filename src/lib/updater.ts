import { useCallback, useEffect, useState } from "react";
import type { Update } from "@tauri-apps/plugin-updater";
import { isTauri } from "./utils";
import { isIOS } from "./platform";

export type UpdateStatus = "idle" | "checking" | "available" | "downloading" | "up-to-date" | "error";

export interface UpdaterState {
  status: UpdateStatus;
  version: string | null;
  progress: number | null;
  error: string | null;
  checkNow: (silent?: boolean) => Promise<Update | null>;
  installNow: () => Promise<void>;
}

export function formatUpdaterError(err: unknown, action: "check" | "install"): string {
  const raw = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  const lower = raw.toLowerCase();
  const offline = typeof navigator !== "undefined" && navigator.onLine === false;
  if (offline || /error sending request|network|dns|failed to fetch|connection|unreachable|offline/.test(lower)) {
    return action === "check"
      ? "Couldn’t reach updates. Check your internet connection."
      : "Download failed. Check your internet connection.";
  }
  if (/timed? ?out|timeout/.test(lower)) {
    return action === "check"
      ? "Update check timed out. Please try again."
      : "Update download timed out. Please try again.";
  }
  if (/signature|verify|checksum|invalid/.test(lower)) {
    return "Update couldn’t be verified. Please try again later.";
  }
  if (/https?:\/\/|status code|\b[45]\d{2}\b/.test(lower)) {
    return action === "check"
      ? "Update service is unavailable right now."
      : "Couldn’t download the update right now.";
  }
  const clean = raw.trim();
  return clean && clean.length <= 72
    ? clean
    : action === "check"
      ? "Update check failed. Please try again."
      : "Update install failed. Please try again.";
}

export function useUpdater(): UpdaterState {
  const [status, setStatus] = useState<UpdateStatus>("idle");
  const [updateObj, setUpdateObj] = useState<Update | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const checkNow = useCallback(async (silent = false): Promise<Update | null> => {
    if (!isTauri() || isIOS()) return null;
    if (!silent) {
      setStatus("checking");
      setError(null);
    }
    try {
      const { check } = await import("@tauri-apps/plugin-updater");
      const update = await check();
      if (update) {
        setUpdateObj(update);
        setStatus("available");
        return update;
      }
      setUpdateObj(null);
      if (!silent) setStatus("up-to-date");
      return null;
    } catch (e) {
      if (!silent) {
        setStatus("error");
        setError(formatUpdaterError(e, "check"));
      }
      return null;
    }
  }, []);

  const installNow = useCallback(async () => {
    if (!isTauri() || isIOS()) return;
    let target = updateObj;
    if (!target) {
      target = await checkNow(false);
    }
    if (!target) return;
    setStatus("downloading");
    setProgress(0);
    setError(null);
    try {
      let downloaded = 0;
      let total = 0;
      await target.downloadAndInstall((ev) => {
        if (ev.event === "Started") {
          total = ev.data.contentLength ?? 0;
        } else if (ev.event === "Progress") {
          downloaded += ev.data.chunkLength;
          if (total > 0) setProgress(Math.min(100, Math.round((downloaded / total) * 100)));
        } else if (ev.event === "Finished") {
          setProgress(100);
        }
      });
      const { relaunch } = await import("@tauri-apps/plugin-process");
      await relaunch();
    } catch (e) {
      setStatus("error");
      setError(formatUpdaterError(e, "install"));
    }
  }, [updateObj, checkNow]);

  useEffect(() => {
    if (!isTauri() || isIOS()) return;
    const t = setTimeout(() => { void checkNow(true); }, 4000);
    return () => clearTimeout(t);
  }, [checkNow]);

  return {
    status,
    version: updateObj?.version ?? null,
    progress,
    error,
    checkNow,
    installNow,
  };
}
