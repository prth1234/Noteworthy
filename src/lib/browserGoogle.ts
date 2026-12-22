import type { GoogleAuthState } from "./driveSync";

interface TokenResponse {
  access_token?: string;
  expires_in?: string | number;
  error?: string;
  error_description?: string;
}

interface GoogleOAuth {
  initTokenClient(config: {
    client_id: string;
    scope: string;
    include_granted_scopes: boolean;
    callback: (response: TokenResponse) => void;
    error_callback: (error: { type: string }) => void;
  }): { requestAccessToken(options: { prompt: string }): void };
  hasGrantedAllScopes(response: TokenResponse, ...scopes: string[]): boolean;
}

const SDK_URL = "https://accounts.google.com/gsi/client";
const SESSION_KEY = "noteworthy.web.google.session";
let scriptLoading: Promise<GoogleOAuth> | undefined;

export const browserGoogleClientId = import.meta.env.VITE_GOOGLE_CLIENT_ID?.trim() || "";

function googleOAuth(): GoogleOAuth | undefined {
  return (window as Window & { google?: { accounts?: { oauth2?: GoogleOAuth } } }).google?.accounts?.oauth2;
}

function loadGoogleOAuth(): Promise<GoogleOAuth> {
  const loaded = googleOAuth();
  if (loaded) return Promise.resolve(loaded);
  scriptLoading ??= new Promise<GoogleOAuth>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SDK_URL;
    script.async = true;
    const fail = () => {
      window.clearTimeout(timeout);
      script.remove();
      reject(new Error("Google sign-in could not load. Check your connection and try again."));
    };
    const timeout = window.setTimeout(fail, 12_000);
    script.onerror = fail;
    script.onload = () => {
      window.clearTimeout(timeout);
      const oauth = googleOAuth();
      if (oauth) resolve(oauth);
      else fail();
    };
    document.head.append(script);
  }).catch((error: unknown) => {
    scriptLoading = undefined;
    throw error;
  });
  return scriptLoading;
}

export function preloadGoogleOAuth(): void {
  if (browserGoogleClientId && navigator.onLine) void loadGoogleOAuth().catch(() => {});
}

export function readBrowserGoogleAuth(): GoogleAuthState | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    const auth = raw ? JSON.parse(raw) as GoogleAuthState : null;
    if (auth && auth.clientId === browserGoogleClientId && auth.accessToken && auth.expiresAt > Date.now() + 60_000) {
      return auth;
    }
    sessionStorage.removeItem(SESSION_KEY);
  } catch { /* The workspace also works without session storage. */ }
  return null;
}

export function rememberBrowserGoogleAuth(auth: GoogleAuthState): void {
  try {
    const { clientId, accessToken, expiresAt, email, name } = auth;
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({ clientId, accessToken, expiresAt, email, name, refreshToken: "" }));
  } catch { /* Keep the token in memory for this page. */ }
}

export function forgetBrowserGoogleAuth(): void {
  try { sessionStorage.removeItem(SESSION_KEY); } catch { /* Session storage unavailable. */ }
}

export async function requestBrowserGoogleAuth(clientId: string, scopes: string[]): Promise<GoogleAuthState> {
  if (!navigator.onLine) throw new Error("Go online to connect Google Drive.");
  // The ready path opens the popup during the user's click.
  const oauth = googleOAuth() ?? await loadGoogleOAuth();
  const response = await new Promise<TokenResponse>((resolve, reject) => {
    const client = oauth.initTokenClient({
      client_id: clientId,
      scope: scopes.join(" "),
      include_granted_scopes: false,
      callback: resolve,
      error_callback: ({ type }) => reject(new Error(type === "popup_closed"
        ? "The Google sign-in window was closed."
        : "Google sign-in could not open. Allow popups for Noteworthy and try again.")),
    });
    client.requestAccessToken({ prompt: "select_account" });
  });
  const lifetime = Number(response.expires_in);
  if (response.error || !response.access_token || !Number.isFinite(lifetime) || lifetime <= 0) {
    throw new Error(response.error_description || "Google did not grant access. Try connecting again.");
  }
  if (!oauth.hasGrantedAllScopes(response, ...scopes)) {
    throw new Error("Google Drive access was not granted. Please sign in again and check both Google Drive permission boxes so your notes can sync.");
  }
  const infoRes = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
    headers: { Authorization: `Bearer ${response.access_token}` },
  });
  const info = infoRes.ok ? await infoRes.json() as { email?: string; name?: string } : null;
  if (!info?.email) throw new Error("Could not identify your Google account. Try connecting again.");
  return {
    clientId,
    accessToken: response.access_token,
    refreshToken: "",
    expiresAt: Date.now() + lifetime * 1000,
    email: info.email.toLowerCase(),
    name: info.name,
  };
}
