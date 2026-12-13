import { useState } from "react";
import loginBg from "../assets/login-bg.svg";
import { Dither } from "./Dither";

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
      className="relative flex h-screen w-screen flex-col items-center justify-center overflow-hidden bg-black px-6 text-white select-none"
    >
      <Dither
        pattern="horizon"
        colors={["#09163a", "#1d4ed8", "#3b82f6", "#60a5fa"]}
        dotSize={2}
        intensity={0.72}
        interactive
        style={{
          maskImage: "radial-gradient(ellipse 68% 75% at 50% 80%, black 25%, transparent 92%)",
          WebkitMaskImage: "radial-gradient(ellipse 68% 75% at 50% 80%, black 25%, transparent 92%)",
        }}
      />
      <img
        src={loginBg}
        alt=""
        aria-hidden="true"
        draggable={false}
        className="pointer-events-none absolute inset-0 h-full w-full object-cover object-center"
      />

      <div
        data-tauri-drag-region
        className="relative z-10 flex w-full max-w-[380px] flex-col items-center text-center"
      >
        <h1 className="text-[56px] font-bold leading-[1.04] tracking-[-0.03em] text-white drop-shadow-[0_4px_24px_rgba(0,0,0,0.65)]">
          {appName}
        </h1>
        <p className="mt-3 text-[15px] text-white/75 drop-shadow-[0_2px_12px_rgba(0,0,0,0.5)]">
          Sign in with Google to keep your notes synced.
        </p>

        {error && (
          <p className="mt-4 rounded-lg bg-red-500/15 px-3 py-1.5 text-[12.5px] text-red-300 backdrop-blur-sm">
            {error}
          </p>
        )}

        <div className="mt-7 flex w-full flex-col gap-3">
          <button
            type="button"
            disabled={busy}
            onClick={() => { void handleSignIn(); }}
            className="flex h-11 w-full items-center justify-center gap-2.5 rounded-xl border border-white/15 bg-transparent px-4 text-[13.5px] font-medium text-white transition-colors hover:border-white/25 hover:bg-white/[0.04] active:scale-[0.985] disabled:opacity-50"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
              <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z" />
              <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z" />
              <path fill="#FBBC05" d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z" />
              <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z" />
            </svg>
            {busy ? "Waiting for Google…" : "Continue with Google"}
          </button>

          <button
            type="button"
            onClick={onContinueOffline}
            className="self-center text-[13px] font-medium text-white/90 underline-offset-2 drop-shadow-[0_1px_8px_rgba(0,0,0,0.85)] transition-colors hover:text-white hover:underline"
          >
            Continue offline
          </button>
        </div>
      </div>
    </div>
  );
}
