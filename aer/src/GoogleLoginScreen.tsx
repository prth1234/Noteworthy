import { useState } from "preact/hooks";
import loginBg from "./assets/login-bg.svg";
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
  appName = "Noteworthy Aer",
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
      style={{
        position: "relative",
        display: "flex",
        height: "100vh",
        width: "100vw",
        alignItems: "center",
        justifyContent: "center",
        overflow: "hidden",
        background: "#000000",
        color: "#ffffff",
        padding: "0 24px",
        userSelect: "none",
      }}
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
        style={{
          pointerEvents: "none",
          position: "absolute",
          inset: 0,
          width: "100%",
          height: "100%",
          objectFit: "cover",
          objectPosition: "center",
        }}
      />

      <div
        data-tauri-drag-region
        style={{
          position: "relative",
          zIndex: 10,
          width: "100%",
          maxWidth: 380,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          textAlign: "center",
        }}
      >
        <h1 style={{ fontSize: 56, fontWeight: 700, lineHeight: 1.04, letterSpacing: "-0.03em", margin: 0, color: "#ffffff", textShadow: "0 4px 24px rgba(0,0,0,0.65)" }}>
          {appName}
        </h1>
        <p style={{ marginTop: 12, fontSize: 15, color: "rgba(255,255,255,0.75)", textShadow: "0 2px 12px rgba(0,0,0,0.5)" }}>
          Sign in with Google to keep your notes synced.
        </p>

        {error && (
          <p style={{ marginTop: 14, fontSize: 12.5, color: "#fca5a5", background: "rgba(239,68,68,0.15)", padding: "6px 12px", borderRadius: 8 }}>{error}</p>
        )}

        <div style={{ marginTop: 28, width: "100%", display: "flex", flexDirection: "column", gap: 12 }}>
          <button
            type="button"
            disabled={busy}
            onClick={() => { void handleSignIn(); }}
            onMouseEnter={(e) => {
              const el = e.currentTarget as HTMLButtonElement;
              el.style.borderColor = "rgba(255, 255, 255, 0.26)";
              el.style.background = "rgba(255, 255, 255, 0.04)";
            }}
            onMouseLeave={(e) => {
              const el = e.currentTarget as HTMLButtonElement;
              el.style.borderColor = "rgba(255, 255, 255, 0.16)";
              el.style.background = "transparent";
            }}
            style={{
              height: 44,
              width: "100%",
              borderRadius: 12,
              background: "transparent",
              border: "1px solid rgba(255, 255, 255, 0.16)",
              color: "#ffffff",
              fontSize: 13.5,
              fontWeight: 500,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 10,
              transition: "border-color 150ms ease, background 150ms ease",
              opacity: busy ? 0.5 : 1,
            }}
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
            onMouseEnter={(e) => { (e.currentTarget as HTMLButtonElement).style.textDecoration = "underline"; }}
            onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.textDecoration = "none"; }}
            style={{ alignSelf: "center", fontSize: 13, fontWeight: 500, color: "rgba(255,255,255,0.9)", textShadow: "0 1px 8px rgba(0,0,0,0.85)", textUnderlineOffset: 2 }}
          >
            Continue offline
          </button>
        </div>
      </div>
    </div>
  );
}
