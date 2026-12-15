import { useEffect, useState } from "preact/hooks";

export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export function isIOS(): boolean {
  if (typeof navigator === "undefined") return false;
  return (
    /iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  );
}

export function isPhoneViewport(): boolean {
  if (typeof window === "undefined") return false;
  return isIOS() || window.innerWidth <= 768;
}

export function useIsPhoneLayout(): boolean {
  const [phone, setPhone] = useState(isPhoneViewport);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(max-width: 768px)");
    const update = () => setPhone(isIOS() || mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  return phone;
}

export function iosReversedClientIdScheme(clientId: string): string {
  const trimmed = clientId.trim();
  const suffix = ".apps.googleusercontent.com";
  if (trimmed.endsWith(suffix)) {
    return `com.googleusercontent.apps.${trimmed.slice(0, -suffix.length)}`;
  }
  return `com.googleusercontent.apps.${trimmed}`;
}
