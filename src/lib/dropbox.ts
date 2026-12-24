// Dropbox-Zugang ohne Server: Anmeldung mit PKCE, danach nur Lesen und Schreiben im eigenen App-Ordner.
// Die Anmeldung zeigt einen Code zum Kopieren – das klappt auch in der installierten iPhone-App,
// wo eine Rückleitung von Dropbox im falschen Fenster landen würde.

export const DROPBOX_APP_KEY = "2wk5xqnayq1vgtl";
let AUTH_KEY = "bw_dropbox";
let VERIFIER_KEY = "bw_dropbox_verifier";
/** Aktenwerk nutzt denselben Code mit eigenem Zugang. */
export function setKeyPrefix(p: string) { AUTH_KEY = `${p}_dropbox`; VERIFIER_KEY = `${p}_dropbox_verifier`; }

interface Auth { refresh_token: string; access_token: string; expires_at: number; account_id?: string }

const store = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* privat */ } },
  del: (k: string) => { try { localStorage.removeItem(k); } catch { /* privat */ } },
};

export class DropboxConflict extends Error {}
export class DropboxAuthError extends Error {}

function loadAuth(): Auth | null {
  const raw = store.get(AUTH_KEY);
  if (!raw) return null;
  try { return JSON.parse(raw) as Auth; } catch { return null; }
}

export function isConnected(): boolean { return !!loadAuth()?.refresh_token; }

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** Schritt 1: Adresse der Dropbox-Anmeldung. Dropbox zeigt danach einen Code an. */
export async function startAuth(): Promise<string> {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(48)));
  store.set(VERIFIER_KEY, verifier);
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  const q = new URLSearchParams({
    client_id: DROPBOX_APP_KEY, response_type: "code", code_challenge: challenge, code_challenge_method: "S256", token_access_type: "offline",
  });
  return `https://www.dropbox.com/oauth2/authorize?${q}`;
}

async function tokenRequest(params: Record<string, string>): Promise<Record<string, unknown>> {
  const res = await fetch("https://api.dropboxapi.com/oauth2/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: DROPBOX_APP_KEY, ...params }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new DropboxAuthError(String((body as { error_description?: string }).error_description ?? "Dropbox hat die Anmeldung abgelehnt."));
  return body as Record<string, unknown>;
}

/** Schritt 2: den angezeigten Code gegen einen dauerhaften Zugang tauschen. */
export async function finishAuth(code: string): Promise<void> {
  const verifier = store.get(VERIFIER_KEY);
  if (!verifier) throw new DropboxAuthError("Bitte zuerst „Bei Dropbox anmelden“ tippen.");
  const t = await tokenRequest({ grant_type: "authorization_code", code: code.trim(), code_verifier: verifier });
  if (!t.refresh_token) throw new DropboxAuthError("Dropbox hat keinen dauerhaften Zugang geliefert.");
  store.set(AUTH_KEY, JSON.stringify({
    refresh_token: String(t.refresh_token), access_token: String(t.access_token),
    expires_at: Date.now() + Number(t.expires_in ?? 14400) * 1000, account_id: t.account_id ? String(t.account_id) : undefined,
  } satisfies Auth));
  store.del(VERIFIER_KEY);
}

async function accessToken(force = false): Promise<string> {
  const auth = loadAuth();
  if (!auth) throw new DropboxAuthError("Nicht mit Dropbox verbunden.");
  if (!force && auth.access_token && auth.expires_at - 60_000 > Date.now()) return auth.access_token;
  const t = await tokenRequest({ grant_type: "refresh_token", refresh_token: auth.refresh_token });
  const next: Auth = { ...auth, access_token: String(t.access_token), expires_at: Date.now() + Number(t.expires_in ?? 14400) * 1000 };
  store.set(AUTH_KEY, JSON.stringify(next));
  return next.access_token;
}

/** Dropbox-API-Arg darf nur ASCII enthalten. */
const apiArg = (o: unknown) => JSON.stringify(o).replace(/[\u007f-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);

async function call(url: string, init: (token: string) => RequestInit): Promise<Response> {
  let res = await fetch(url, init(await accessToken()));
  if (res.status === 401) res = await fetch(url, init(await accessToken(true)));
  return res;
}

async function errorSummary(res: Response): Promise<string> {
  const body = await res.json().catch(() => null) as { error_summary?: string } | null;
  return body?.error_summary ?? `HTTP ${res.status}`;
}

/** Stand einer Datei im App-Ordner, oder null, wenn es sie noch nicht gibt. */
export async function getRev(path: string): Promise<string | null> {
  const res = await call("https://api.dropboxapi.com/2/files/get_metadata", (token) => ({
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ path }),
  }));
  if (res.status === 409) {
    const s = await errorSummary(res);
    if (s.includes("not_found")) return null;
    throw new Error(`Dropbox: ${s}`);
  }
  if (!res.ok) throw new Error(`Dropbox: ${await errorSummary(res)}`);
  return String(((await res.json()) as { rev: string }).rev);
}

export async function download(path: string): Promise<{ data: ArrayBuffer; rev: string | null }> {
  const res = await call("https://content.dropboxapi.com/2/files/download", (token) => ({
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Dropbox-API-Arg": apiArg({ path }) },
  }));
  if (!res.ok) throw new Error(`Dropbox: ${await errorSummary(res)}`);
  let rev: string | null = null;
  try { rev = (JSON.parse(res.headers.get("Dropbox-API-Result") ?? "{}") as { rev?: string }).rev ?? null; } catch { /* nicht freigegeben */ }
  return { data: await res.arrayBuffer(), rev };
}

/** Lädt hoch. Mit rev nur, wenn die Datei in Dropbox noch genau diesen Stand hat – sonst DropboxConflict. */
export async function upload(path: string, data: Blob | ArrayBuffer, rev: string | null | "overwrite"): Promise<string> {
  const mode = rev === "overwrite" ? "overwrite" : rev ? { ".tag": "update", update: rev } : "add";
  const res = await call("https://content.dropboxapi.com/2/files/upload", (token) => ({
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/octet-stream",
      "Dropbox-API-Arg": apiArg({ path, mode, autorename: false, mute: true }),
    },
    body: data,
  }));
  if (res.status === 409) {
    const s = await errorSummary(res);
    if (s.includes("conflict")) throw new DropboxConflict(s);
    throw new Error(`Dropbox: ${s}`);
  }
  if (!res.ok) throw new Error(`Dropbox: ${await errorSummary(res)}`);
  return String(((await res.json()) as { rev: string }).rev);
}

async function rpc(endpoint: string, body: unknown): Promise<Response> {
  return call(`https://api.dropboxapi.com/2/files/${endpoint}`, (token) => ({
    method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body),
  }));
}

/** Namen der Unterordner. */
export async function listFolders(path: string): Promise<string[]> {
  const names: string[] = [];
  let res = await rpc("list_folder", { path });
  for (;;) {
    if (!res.ok) throw new Error(`Dropbox: ${await errorSummary(res)}`);
    const b = await res.json() as { entries: { ".tag": string; name: string }[]; cursor: string; has_more: boolean };
    names.push(...b.entries.filter((e) => e[".tag"] === "folder").map((e) => e.name));
    if (!b.has_more) return names;
    res = await rpc("list_folder/continue", { cursor: b.cursor });
  }
}

/** Löscht eine Datei. Ist sie schon weg, ist das in Ordnung. */
export async function remove(path: string): Promise<void> {
  const res = await rpc("delete_v2", { path });
  if (res.ok) return;
  const s = await errorSummary(res);
  if (!s.includes("not_found")) throw new Error(`Dropbox: ${s}`);
}

export async function disconnect(): Promise<void> {
  try {
    const token = await accessToken();
    await fetch("https://api.dropboxapi.com/2/auth/token/revoke", { method: "POST", headers: { Authorization: `Bearer ${token}` } });
  } catch { /* trotzdem trennen */ }
  store.del(AUTH_KEY);
  store.del(VERIFIER_KEY);
}
