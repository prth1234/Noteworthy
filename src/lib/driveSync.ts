import { isTauri } from "./utils";

import { iosReversedClientIdScheme, isIOS } from "./platform";
import {
  forgetBrowserGoogleAuth, readBrowserGoogleAuth, rememberBrowserGoogleAuth, requestBrowserGoogleAuth,
} from "./browserGoogle";
const INDEX_FILE_NAME = "noteworthy-index.json";
const SCOPES = [
  "https://www.googleapis.com/auth/drive.appdata",
  "https://www.googleapis.com/auth/drive.file",
  "https://www.googleapis.com/auth/userinfo.email",
  "https://www.googleapis.com/auth/userinfo.profile",
];

export interface GoogleAuthState {
  clientId: string;
  clientSecret?: string;
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  email: string;
  name?: string;
  offlineMode?: boolean;
}

export interface DriveIndexEntry {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  deletedAt?: number;
  pinned?: boolean;
  favorite?: boolean;
  tags?: string[];
  fullWidth?: boolean;
  wide?: boolean;
  locked?: boolean;
  icon?: string | null;
  parentId?: string | null;
  hash: string;
}

export interface DriveIndex {
  rev: number;
  notes: DriveIndexEntry[];
  tags?: { id: string; name: string; icon?: string; color?: string }[];
}

export interface DriveNotePayload extends DriveIndexEntry {
  body: string;
}

export function noteContentHash(title: string, body: string): string {
  const s = `${title}\n\u0000\n${body}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0).toString(16).padStart(8, "0")}`;
}

async function invokeCmd<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

export async function getSharedDbUrl(): Promise<string> {
  if (!isTauri()) return "sqlite:noto.db";
  try {
    return await invokeCmd<string>("shared_db_url");
  } catch {
    return "sqlite:noto.db";
  }
}

export async function getDataDir(): Promise<string | null> {
  if (!isTauri()) return null;
  try { return await invokeCmd<string>("data_dir_get"); } catch { return null; }
}

export async function pickDataDir(): Promise<string | null> {
  if (!isTauri()) return null;
  return invokeCmd<string | null>("data_dir_pick");
}

export async function setDataDir(path: string | null): Promise<string | null> {
  if (!isTauri()) return null;
  return invokeCmd<string>("data_dir_set", { path });
}

export async function readGoogleAuth(): Promise<GoogleAuthState | null> {
  try {
    if (isTauri()) {
      const raw = await invokeCmd<string | null>("google_auth_read");
      if (!raw) return null;
      return JSON.parse(raw) as GoogleAuthState;
    }
    return readBrowserGoogleAuth();
  } catch {
    return null;
  }
}

export async function writeGoogleAuth(state: GoogleAuthState): Promise<void> {
  const json = JSON.stringify(state);
  if (isTauri()) {
    await invokeCmd("google_auth_write", { json });
  } else {
    rememberBrowserGoogleAuth(state);
  }
}

export async function clearGoogleAuth(): Promise<void> {
  if (isTauri()) {
    await invokeCmd("google_auth_clear");
  } else {
    forgetBrowserGoogleAuth();
  }
}

function base64Url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function randomVerifier(): string {
  const buf = new Uint8Array(32);
  crypto.getRandomValues(buf);
  return base64Url(buf);
}

async function pkceChallenge(verifier: string): Promise<string> {
  const data = new TextEncoder().encode(verifier);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return base64Url(new Uint8Array(digest));
}

export async function signInWithGoogle(clientId: string, clientSecret?: string): Promise<GoogleAuthState> {
  const trimmedId = clientId.trim();
  const trimmedSecret = clientSecret?.trim() || undefined;
  if (!trimmedId) throw new Error("Google OAuth Client ID is required");
  if (!isTauri()) return requestBrowserGoogleAuth(trimmedId, SCOPES);

  const ios = isIOS();
  const verifier = randomVerifier();
  const challenge = await pkceChallenge(verifier);
  const redirectTemplate = ios
    ? `${iosReversedClientIdScheme(trimmedId)}:/oauth2redirect/google`
    : "{REDIRECT_URI}";
  const params = new URLSearchParams({
    client_id: trimmedId,
    redirect_uri: redirectTemplate,
    response_type: "code",
    scope: SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    code_challenge: challenge,
    code_challenge_method: "S256",
  });
  const authUrlTemplate = ios
    ? `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`
    : `https://accounts.google.com/o/oauth2/v2/auth?${params.toString().replace("%7BREDIRECT_URI%7D", "{REDIRECT_URI}")}`;

  const resJson = await invokeCmd<string>("google_oauth_listen", { authUrlTemplate });
  const { code, redirect_uri } = JSON.parse(resJson) as { code: string; redirect_uri: string };

  const body = new URLSearchParams({
    code,
    client_id: trimmedId,
    redirect_uri,
    grant_type: "authorization_code",
    code_verifier: verifier,
  });
  if (!ios && trimmedSecret) body.set("client_secret", trimmedSecret);

  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
  const tokenData = await tokenRes.json() as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
    error?: string;
    error_description?: string;
  };
  if (!tokenRes.ok || !tokenData.access_token) {
    throw new Error(tokenData.error_description || tokenData.error || "Token exchange failed");
  }
  if (tokenData.scope) {
    const granted = new Set(tokenData.scope.split(/\s+/).filter(Boolean));
    if (!granted.has("https://www.googleapis.com/auth/drive.appdata") || !granted.has("https://www.googleapis.com/auth/drive.file")) {
      throw new Error("Google Drive access was not granted. Please sign in again and check both Google Drive permission boxes so your notes can sync.");
    }
  }

  let email = "Google Account";
  let name: string | undefined;
  try {
    const infoRes = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    if (infoRes.ok) {
      const info = await infoRes.json() as { email?: string; name?: string };
      if (info.email) email = info.email;
      if (info.name) name = info.name;
    }
  } catch { /* optional profile lookup */ }

  const auth: GoogleAuthState = {
    clientId: trimmedId,
    clientSecret: trimmedSecret,
    accessToken: tokenData.access_token,
    refreshToken: tokenData.refresh_token ?? "",
    expiresAt: Date.now() + (tokenData.expires_in ?? 3600) * 1000,
    email,
    name,
    offlineMode: false,
  };
  await writeGoogleAuth(auth);
  return auth;
}

export async function getValidAccessToken(auth: GoogleAuthState): Promise<{ token: string; auth: GoogleAuthState }> {
  if (!auth.accessToken) throw new Error("Not signed in");
  if (Date.now() < auth.expiresAt - 60_000) {
    return { token: auth.accessToken, auth };
  }
  if (!isTauri() || !auth.refreshToken) throw new Error("Session expired — please sign in again");

  const body = new URLSearchParams({
    client_id: auth.clientId,
    refresh_token: auth.refreshToken,
    grant_type: "refresh_token",
  });
  if (auth.clientSecret) body.set("client_secret", auth.clientSecret);

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
  const data = await res.json() as {
    access_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  };
  if (!res.ok || !data.access_token) {
    throw new Error(data.error_description || data.error || "Token refresh failed");
  }
  const next: GoogleAuthState = {
    ...auth,
    accessToken: data.access_token,
    expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000,
  };
  await writeGoogleAuth(next);
  return { token: next.accessToken, auth: next };
}

export class DriveUpdateError extends Error {
  constructor(readonly status: number) {
    super(`Drive update failed (${status})`);
  }
}

async function fetchWithRetry(url: string, init?: RequestInit, retries = 3): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, init);
    if (res.ok || attempt >= retries || (res.status !== 429 && res.status < 500)) {
      return res;
    }
    const retryAfter = Number(res.headers.get("Retry-After"));
    const delayMs = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 400 * 2 ** attempt;
    await new Promise((r) => setTimeout(r, delayMs));
  }
}

export async function listAppDataFileMap(token: string): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  let pageToken = "";
  do {
    const params = new URLSearchParams({
      spaces: "appDataFolder",
      q: "trashed = false",
      fields: "nextPageToken,files(id,name)",
      orderBy: "modifiedTime desc",
      pageSize: "1000",
    });
    if (pageToken) params.set("pageToken", pageToken);
    const res = await fetchWithRetry(`https://www.googleapis.com/drive/v3/files?${params.toString()}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) throw new Error(`Drive list failed (${res.status})`);
    const data = await res.json() as { nextPageToken?: string; files?: { id: string; name: string }[] };
    for (const f of data.files ?? []) {
      if (!map.has(f.name)) map.set(f.name, f.id);
    }
    pageToken = data.nextPageToken ?? "";
  } while (pageToken);
  return map;
}

async function findAppDataFile(token: string, name: string): Promise<string | null> {
  const q = encodeURIComponent(`name = '${name.replace(/'/g, "\\'")}' and trashed = false`);
  const res = await fetchWithRetry(
    `https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&q=${q}&fields=files(id,name)&orderBy=modifiedTime%20desc&pageSize=5`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (!res.ok) throw new Error(`Drive list failed (${res.status})`);
  const data = await res.json() as { files?: { id: string; name: string }[] };
  return data.files?.[0]?.id ?? null;
}

async function downloadJson<T>(token: string, fileId: string): Promise<T> {
  const res = await fetchWithRetry(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`Drive download failed (${res.status})`);
  return (await res.json()) as T;
}

async function upsertAppDataJson(
  token: string,
  name: string,
  payload: unknown,
  existingFileId?: string | null,
): Promise<string> {
  const json = JSON.stringify(payload);
  if (existingFileId) {
    const res = await fetchWithRetry(
      `https://www.googleapis.com/upload/drive/v3/files/${existingFileId}?uploadType=media`,
      {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: json,
      },
    );
    if (!res.ok) throw new DriveUpdateError(res.status);
    return existingFileId;
  }

  const boundary = `noto_${Date.now().toString(36)}`;
  const meta = JSON.stringify({ name, parents: ["appDataFolder"] });
  const body =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n` +
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${json}\r\n` +
    `--${boundary}--`;
  const res = await fetchWithRetry(
    "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": `multipart/related; boundary=${boundary}`,
      },
      body,
    },
  );
  if (!res.ok) throw new Error(`Drive create failed (${res.status})`);
  const created = await res.json() as { id: string };
  return created.id;
}

export async function pullDriveIndex(
  token: string,
  knownFileId?: string | null,
): Promise<{ fileId: string | null; index: DriveIndex }> {
  const fileId = knownFileId || (await findAppDataFile(token, INDEX_FILE_NAME));
  if (!fileId) return { fileId: null, index: { rev: 0, notes: [] } };
  let index: DriveIndex;
  try {
    index = await downloadJson<DriveIndex>(token, fileId);
  } catch (err) {
    if (!knownFileId) throw err;
    const refetchedId = await findAppDataFile(token, INDEX_FILE_NAME);
    if (!refetchedId) return { fileId: null, index: { rev: 0, notes: [] } };
    index = await downloadJson<DriveIndex>(token, refetchedId);
    return {
      fileId: refetchedId,
      index: {
        rev: index.rev ?? 0,
        notes: Array.isArray(index.notes) ? index.notes : [],
        tags: Array.isArray(index.tags) ? index.tags : undefined,
      },
    };
  }
  return {
    fileId,
    index: {
      rev: index.rev ?? 0,
      notes: Array.isArray(index.notes) ? index.notes : [],
      tags: Array.isArray(index.tags) ? index.tags : undefined,
    },
  };
}

export async function listAppDataNoteIds(token: string): Promise<string[]> {
  const q = encodeURIComponent("name contains 'note-' and trashed = false");
  const res = await fetchWithRetry(
    `https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&q=${q}&fields=files(id,name)&pageSize=1000`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (!res.ok) return [];
  const data = await res.json() as { files?: { id: string; name: string }[] };
  return (data.files ?? [])
    .map((f) => f.name)
    .filter((n) => n.startsWith("note-") && n.endsWith(".json"))
    .map((n) => n.slice(5, -5));
}

export async function pullDriveNote(
  token: string,
  noteId: string,
  knownFileId?: string | null,
): Promise<DriveNotePayload | null> {
  const fileId = knownFileId === undefined ? await findAppDataFile(token, `note-${noteId}.json`) : knownFileId;
  if (!fileId) return null;
  return downloadJson<DriveNotePayload>(token, fileId);
}

export async function pushDriveNote(
  token: string,
  payload: DriveNotePayload,
  knownFileId?: string | null,
): Promise<string> {
  const noteFileName = `note-${payload.id}.json`;
  const existingNoteId = knownFileId === undefined ? await findAppDataFile(token, noteFileName) : knownFileId;
  return upsertAppDataJson(token, noteFileName, payload, existingNoteId);
}

export async function deleteDriveNote(
  token: string,
  noteId: string,
  knownFileId?: string | null,
): Promise<void> {
  const fileId = knownFileId === undefined ? await findAppDataFile(token, `note-${noteId}.json`) : knownFileId;
  if (!fileId) return;
  const res = await fetchWithRetry(`https://www.googleapis.com/drive/v3/files/${fileId}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok && res.status !== 404) {
    throw new Error(`Drive delete failed (${res.status})`);
  }
}

export async function pushDriveIndex(
  token: string,
  index: DriveIndex,
  existingIndexFileId?: string | null,
): Promise<string> {
  const fileId = existingIndexFileId ?? (await findAppDataFile(token, INDEX_FILE_NAME));
  return upsertAppDataJson(token, INDEX_FILE_NAME, index, fileId);
}

const VISIBLE_FOLDER_NAME = "Noteworthy";

function sanitizeMdFilename(title: string): string {
  const clean = title.trim().replace(/[/\\:*?"<>|]/g, "-").replace(/\s+/g, " ").slice(0, 120);
  return `${clean || "Untitled"}.md`;
}

function noteToMarkdown(title: string, body: string): string {
  const heading = `# ${title.trim() || "Untitled"}`;
  return body ? `${heading}\n\n${body}` : `${heading}\n`;
}

export async function ensureVisibleMarkdownFolder(token: string): Promise<string | null> {
  const q = encodeURIComponent(
    `name = '${VISIBLE_FOLDER_NAME}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
  );
  const res = await fetchWithRetry(
    `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id)&orderBy=modifiedTime%20desc&pageSize=1`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (res.status === 403 || res.status === 401) return null;
  if (!res.ok) return null;
  const data = await res.json() as { files?: { id: string }[] };
  if (data.files?.[0]?.id) return data.files[0].id;

  const createRes = await fetchWithRetry("https://www.googleapis.com/drive/v3/files?fields=id", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ name: VISIBLE_FOLDER_NAME, mimeType: "application/vnd.google-apps.folder" }),
  });
  if (!createRes.ok) return null;
  const created = await createRes.json() as { id?: string };
  return created.id ?? null;
}

export async function listVisibleMarkdownFiles(
  token: string,
  folderId: string,
): Promise<Map<string, { fileId: string; name: string }>> {
  const map = new Map<string, { fileId: string; name: string }>();
  let pageToken = "";
  const q = encodeURIComponent(`'${folderId}' in parents and trashed = false`);
  do {
    const page = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : "";
    const res = await fetchWithRetry(
      `https://www.googleapis.com/drive/v3/files?q=${q}&fields=nextPageToken,files(id,name,appProperties)&pageSize=1000${page}`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    if (!res.ok) return map;
    const data = await res.json() as {
      nextPageToken?: string;
      files?: { id: string; name: string; appProperties?: { notoId?: string } }[];
    };
    for (const f of data.files ?? []) {
      const notoId = f.appProperties?.notoId;
      if (notoId && !map.has(notoId)) map.set(notoId, { fileId: f.id, name: f.name });
    }
    pageToken = data.nextPageToken ?? "";
  } while (pageToken);
  return map;
}

export async function upsertVisibleMarkdownFile(
  token: string,
  folderId: string,
  noteId: string,
  title: string,
  body: string,
  known?: { fileId: string; name: string } | null,
): Promise<{ fileId: string; name: string } | null> {
  const name = sanitizeMdFilename(title);
  const md = noteToMarkdown(title, body);
  if (known) {
    if (known.name === name) {
      const res = await fetchWithRetry(
        `https://www.googleapis.com/upload/drive/v3/files/${known.fileId}?uploadType=media`,
        {
          method: "PATCH",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "text/markdown; charset=UTF-8" },
          body: md,
        },
      );
      if (res.ok) return { fileId: known.fileId, name };
      if (res.status !== 404) return null;
    } else {
      const boundary = `noto_md_${Date.now().toString(36)}`;
      const meta = JSON.stringify({ name });
      const payload =
        `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n` +
        `--${boundary}\r\nContent-Type: text/markdown; charset=UTF-8\r\n\r\n${md}\r\n` +
        `--${boundary}--`;
      const res = await fetchWithRetry(
        `https://www.googleapis.com/upload/drive/v3/files/${known.fileId}?uploadType=multipart&fields=id`,
        {
          method: "PATCH",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": `multipart/related; boundary=${boundary}` },
          body: payload,
        },
      );
      if (res.ok) return { fileId: known.fileId, name };
      if (res.status !== 404) return null;
    }
  }

  const boundary = `noto_md_${Date.now().toString(36)}`;
  const meta = JSON.stringify({
    name,
    parents: [folderId],
    mimeType: "text/markdown",
    appProperties: { notoId: noteId },
  });
  const payload =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n` +
    `--${boundary}\r\nContent-Type: text/markdown; charset=UTF-8\r\n\r\n${md}\r\n` +
    `--${boundary}--`;
  const res = await fetchWithRetry(
    "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id",
    {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": `multipart/related; boundary=${boundary}` },
      body: payload,
    },
  );
  if (!res.ok) return null;
  const created = await res.json() as { id?: string };
  return created.id ? { fileId: created.id, name } : null;
}

export async function deleteVisibleMarkdownFile(token: string, fileId: string): Promise<void> {
  await fetchWithRetry(`https://www.googleapis.com/drive/v3/files/${fileId}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  }).catch(() => {});
}
