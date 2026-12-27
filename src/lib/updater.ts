import { useCallback, useEffect, useRef, useState } from "react";
import type { Update } from "@tauri-apps/plugin-updater";
import { isTauri } from "./utils";
import { isIOS } from "./platform";

const CHECK_TIMEOUT_MS = 30_000;
const CHECK_RETRY_DELAY_MS = 800;
const DOWNLOAD_STALL_MS = 25_000;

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
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return action === "check"
      ? "You appear to be offline. Check your internet connection."
      : "Download failed. Check your internet connection.";
  }
  if (/timed? ?out|timeout/.test(lower)) {
    return action === "check"
      ? "Update check timed out. Please try again."
      : "Update download timed out. Please try again.";
  }
  if (/dns|no such host|failed to lookup/.test(lower)) {
    return action === "check"
      ? "Couldn’t resolve the update server. Check your DNS or network."
      : "Couldn’t resolve the download server. Check your DNS or network.";
  }
  if (/signature|verify|checksum|invalid/.test(lower)) {
    return "Update couldn’t be verified. Please try again later.";
  }
  if (/tls|ssl|certificate|handshake/.test(lower)) {
    return "Secure connection to updates failed. Please try again.";
  }
  if (/error sending request|network|failed to fetch|connection|unreachable|reset/.test(lower)) {
    return action === "check"
      ? "Couldn’t reach updates right now (connection interrupted). Please try again."
      : "Download was interrupted. Please try again.";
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
  const checkingRef = useRef(false);
  const installingRef = useRef(false);

  const checkNow = useCallback(async (silent = false): Promise<Update | null> => {
    if (!isTauri() || isIOS()) return null;
    if (checkingRef.current || installingRef.current) return null;
    checkingRef.current = true;
    if (!silent) {
      setStatus("checking");
      setError(null);
    }
    try {
      const { check } = await import("@tauri-apps/plugin-updater");
      const attempt = () => Promise.race([
        check({ timeout: CHECK_TIMEOUT_MS }),
        new Promise<never>((_, reject) => {
          setTimeout(() => reject(new Error("Request timed out")), CHECK_TIMEOUT_MS + 1000);
        }),
      ]);
      let update: Update | null;
      try {
        update = await attempt();
      } catch {
        await new Promise((r) => setTimeout(r, CHECK_RETRY_DELAY_MS));
        update = await attempt();
      }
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
    } finally {
      checkingRef.current = false;
    }
  }, []);

  const installNow = useCallback(async () => {
    if (!isTauri() || isIOS() || installingRef.current) return;
    let target = updateObj;
    if (!target) {
      target = await checkNow(false);
    }
    if (!target) return;
    installingRef.current = true;
    setStatus("downloading");
    setProgress(0);
    setError(null);
    let stallTimer: ReturnType<typeof setTimeout> | null = null;
    const clearStall = () => {
      if (stallTimer !== null) {
        clearTimeout(stallTimer);
        stallTimer = null;
      }
    };
    try {
      let downloaded = 0;
      let total = 0;
      let lastPct = -1;
      await new Promise<void>((resolve, reject) => {
        let settled = false;
        const fail = (err: unknown) => {
          if (settled) return;
          settled = true;
          clearStall();
          reject(err);
        };
        const resetStall = () => {
          clearStall();
          stallTimer = setTimeout(() => fail(new Error("Download timed out")), DOWNLOAD_STALL_MS);
        };
        resetStall();
        target!.downloadAndInstall((ev) => {
          if (settled) return;
          if (ev.event === "Started") {
            total = ev.data.contentLength ?? 0;
            resetStall();
          } else if (ev.event === "Progress") {
            downloaded += ev.data.chunkLength;
            resetStall();
            const pct = total > 0
              ? Math.min(99, Math.round((downloaded / total) * 100))
              : Math.min(95, Math.round((1 - Math.exp(-downloaded / (12 * 1024 * 1024))) * 95));
            if (pct !== lastPct) {
              lastPct = pct;
              setProgress(pct);
            }
          } else if (ev.event === "Finished") {
            clearStall();
            setProgress(100);
          }
        }).then(() => {
          if (settled) return;
          settled = true;
          clearStall();
          resolve();
        }, fail);
      });
      const { relaunch } = await import("@tauri-apps/plugin-process");
      await relaunch();
    } catch (e) {
      setStatus("error");
      setError(formatUpdaterError(e, "install"));
    } finally {
      clearStall();
      installingRef.current = false;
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
