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
      const msg = e instanceof Error ? e.message : typeof e === "string" ? e : "Update check failed";
      if (!silent) {
        setStatus("error");
        setError(msg);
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
      setError(e instanceof Error ? e.message : typeof e === "string" ? e : "Update install failed");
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
