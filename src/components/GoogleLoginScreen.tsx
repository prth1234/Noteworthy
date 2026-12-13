import { useState } from "react";

const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;

interface Props {
  appName?: string;
  initialClientId?: string;
  initialClientSecret?: string;
  onSignIn: (clientId: string, clientSecret?: string) => Promise<unknown>;
  onContinueOffline: () => void;
}

export function GoogleLoginScreen({
  appName = "Noteworthy",
  initialClientId = "",
  initialClientSecret = "",
  onSignIn,
  onContinueOffline,
}: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const clientId = initialClientId || env?.VITE_GOOGLE_CLIENT_ID || "";
  const clientSecret = initialClientSecret || env?.VITE_GOOGLE_CLIENT_SECRET || "";

  const handleSignIn = async () => {
    if (!clientId.trim()) {
      setError("Google OAuth is not configured in this build.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onSignIn(clientId, clientSecret);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign-in failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      data-tauri-drag-region
      className="flex h-screen w-screen flex-col items-center justify-center bg-[var(--noto-canvas)] px-6 text-[var(--noto-text)] select-none"
    >
      <div className="w-full max-w-[360px]">
        <h1 className="text-[42px] font-bold leading-[1.08] tracking-[-0.03em] text-[var(--noto-text)]">
          {appName}
        </h1>
        <p className="mt-3 text-[15px] text-[var(--noto-text-secondary)]">
          Sign in with Google to keep your notes synced.
        </p>

        {error && (
          <p className="mt-4 text-[12.5px] text-red-400">{error}</p>
        )}

        <div className="mt-7 flex flex-col gap-3">
          <button
            type="button"
            disabled={busy}
            onClick={() => { void handleSignIn(); }}
            className="flex h-10 w-full items-center justify-center rounded-lg bg-[var(--noto-text)] px-4 text-[13.5px] font-semibold text-[var(--noto-canvas)] transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {busy ? "Waiting for Google…" : "Continue with Google"}
          </button>

          <button
            type="button"
            onClick={onContinueOffline}
            className="self-end text-[12px] text-[var(--noto-text-tertiary)] hover:text-[var(--noto-text-secondary)]"
          >
            Continue offline
          </button>
        </div>
      </div>
    </div>
  );
}
