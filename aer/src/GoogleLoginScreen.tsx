import { useState } from "preact/hooks";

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
        display: "flex",
        height: "100vh",
        width: "100vw",
        alignItems: "center",
        justifyContent: "center",
        background: "var(--bg-canvas)",
        color: "var(--text)",
        padding: "0 24px",
        userSelect: "none",
      }}
    >
      <div style={{ width: "100%", maxWidth: 360 }}>
        <h1 style={{ fontSize: 42, fontWeight: 700, lineHeight: 1.08, letterSpacing: "-0.03em", margin: 0 }}>
          {appName}
        </h1>
        <p style={{ marginTop: 12, fontSize: 15, color: "var(--text-2)" }}>
          Sign in with Google to keep your notes synced.
        </p>

        {error && (
          <p style={{ marginTop: 14, fontSize: 12.5, color: "var(--danger)" }}>{error}</p>
        )}

        <div style={{ marginTop: 28, display: "flex", flexDirection: "column", gap: 12 }}>
          <button
            type="button"
            disabled={busy}
            onClick={() => { void handleSignIn(); }}
            style={{
              height: 40,
              width: "100%",
              borderRadius: 8,
              background: "var(--text)",
              color: "var(--bg-canvas)",
              fontSize: 13.5,
              fontWeight: 600,
              opacity: busy ? 0.5 : 1,
            }}
          >
            {busy ? "Waiting for Google…" : "Continue with Google"}
          </button>

          <button
            type="button"
            onClick={onContinueOffline}
            style={{ alignSelf: "flex-end", fontSize: 12, color: "var(--text-3)" }}
          >
            Continue offline
          </button>
        </div>
      </div>
    </div>
  );
}
