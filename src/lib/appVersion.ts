import { useEffect, useState } from "react";
import { isTauri } from "./utils";

let cached: Promise<string | null> | null = null;

/** Version of the running desktop build (stamped by CI), or null outside Tauri. */
export function getAppVersion(): Promise<string | null> {
  if (!isTauri()) return Promise.resolve(null);
  cached ??= import("@tauri-apps/api/app").then((m) => m.getVersion()).catch(() => null);
  return cached;
}

export function useAppVersion(): string | null {
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void getAppVersion().then((v) => { if (alive) setVersion(v); });
    return () => { alive = false; };
  }, []);
  return version;
}
