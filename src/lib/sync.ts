// Abgleich zwischen PC und Handy über den Dropbox-App-Ordner.
// Zwei Dateien: budgetwerk.json (klein, oft) und teilewerk.zip (mit Fotos und PDFs, nur wenn sich dort etwas ändert).
// Jedes Gerät merkt sich, welchen Dropbox-Stand (rev) und welchen eigenen Stand (sig) es zuletzt abgeglichen hat.
// Hat sich nur eine Seite geändert, wird still übertragen. Haben sich beide geändert, entscheidet der Mensch.

import * as dbx from "./dropbox";
import { exportBackup, importBackup } from "./store";
import type { Backup } from "./types";
import { buildBackup, isDatabaseEmpty, markBackupDone, replaceWithBackup, syncSignature } from "../../teilewerk/src/lib/backup";

export type PartName = "budgetwerk" | "teilewerk";
export const PARTS: PartName[] = ["budgetwerk", "teilewerk"];
const PATHS: Record<PartName, string> = { budgetwerk: "/budgetwerk.json", teilewerk: "/teilewerk.zip" };
export const PART_LABEL: Record<PartName, string> = { budgetwerk: "Budgetwerk", teilewerk: "Teilewerk" };

interface PartState { rev: string | null; sig: string | null }
interface SavedState { parts: Record<PartName, PartState>; lastAt: string | null }
const STATE_KEY = "bw_sync_state";

export type Action = "none" | "upload" | "download" | "conflict";

/** Die ganze Entscheidung an einer Stelle, damit sie sich testen lässt. */
export function decide(local: { sig: string; empty: boolean }, saved: PartState, remoteRev: string | null): Action {
  const localChanged = saved.sig === null ? !local.empty : saved.sig !== local.sig;
  if (remoteRev === null) return local.empty && saved.sig === null ? "none" : localChanged || saved.rev !== null ? "upload" : "none";
  const remoteChanged = remoteRev !== saved.rev;
  if (!remoteChanged) return localChanged ? "upload" : "none";
  if (!localChanged) return "download";
  return "conflict";
}

function loadState(): SavedState {
  const empty: SavedState = { parts: { budgetwerk: { rev: null, sig: null }, teilewerk: { rev: null, sig: null } }, lastAt: null };
  try {
    const raw = localStorage.getItem(STATE_KEY);
    if (!raw) return empty;
    const s = JSON.parse(raw) as SavedState;
    return { ...empty, ...s, parts: { ...empty.parts, ...s.parts } };
  } catch { return empty; }
}
function saveState(s: SavedState) { try { localStorage.setItem(STATE_KEY, JSON.stringify(s)); } catch { /* privat */ } }

// --- Stand auf diesem Gerät ---

async function sha(text: string) {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return Array.from(h, (b) => b.toString(16).padStart(2, "0")).join("");
}

function budgetBody(b: Backup) {
  const { created_at: _c, ...rest } = b;
  return JSON.stringify(rest);
}

async function localInfo(part: PartName): Promise<{ sig: string; empty: boolean }> {
  if (part === "budgetwerk") {
    const b = await exportBackup();
    const empty = ![b.accounts, b.tasks, b.bookings, b.plan, b.recurring].some((x) => x?.length);
    return { sig: await sha(budgetBody(b)), empty };
  }
  return { sig: await syncSignature(), empty: await isDatabaseEmpty() };
}

async function uploadPart(part: PartName, rev: string | null | "overwrite"): Promise<string> {
  if (part === "budgetwerk") {
    const b = await exportBackup();
    return dbx.upload(PATHS.budgetwerk, new Blob([JSON.stringify(b)], { type: "application/json" }), rev);
  }
  const built = await buildBackup();
  const newRev = await dbx.upload(PATHS.teilewerk, built.file, rev);
  await markBackupDone(built.auditId); // liegt jetzt sicher in Dropbox
  return newRev;
}

async function applyPart(part: PartName, data: ArrayBuffer) {
  if (part === "budgetwerk") await importBackup(JSON.parse(new TextDecoder().decode(data)));
  else await replaceWithBackup(data);
}

// --- Zustand für die Anzeige ---

export interface SyncStatus {
  connected: boolean;
  busy: boolean;
  lastAt: string | null;
  error: string | null;
  conflicts: PartName[];
}
let status: SyncStatus = { connected: dbx.isConnected(), busy: false, lastAt: loadState().lastAt, error: null, conflicts: [] };
const listeners = new Set<(s: SyncStatus, event?: string) => void>();
export function onSyncStatus(fn: (s: SyncStatus, event?: string) => void) { listeners.add(fn); fn(status); return () => { listeners.delete(fn); }; }
export function getSyncStatus() { return status; }
function setStatus(patch: Partial<SyncStatus>, event?: string) {
  status = { ...status, ...patch };
  listeners.forEach((fn) => fn(status, event));
}

// --- Abgleich ---

let running: Promise<void> | null = null;
let lastTeilewerkUpload = 0;
const TEILEWERK_PAUSE = 5 * 60_000;

/**
 * Gleicht beide Teile ab. Läuft nie doppelt; ein zweiter Aufruf wartet auf den ersten.
 * `light`: Teilewerk (mit Fotos groß) höchstens alle 5 Minuten hochladen – beim Schließen und von Hand sofort.
 */
export function syncNow(opts: { light?: boolean } = {}): Promise<void> {
  if (!dbx.isConnected()) { setStatus({ connected: false }); return Promise.resolve(); }
  if (running) return running;
  running = (async () => {
    setStatus({ connected: true, busy: true });
    const state = loadState();
    const pulled: PartName[] = [];
    const conflicts: PartName[] = [];
    try {
      for (const part of PARTS) {
        const [local, remoteRev] = await Promise.all([localInfo(part), dbx.getRev(PATHS[part])]);
        const saved = state.parts[part];
        let action = decide(local, saved, remoteRev);
        if (action === "upload" && part === "teilewerk" && opts.light && Date.now() - lastTeilewerkUpload < TEILEWERK_PAUSE) action = "none";
        if (action === "upload") {
          try {
            saved.rev = await uploadPart(part, saved.rev);
            saved.sig = local.sig;
            if (part === "teilewerk") lastTeilewerkUpload = Date.now();
          } catch (e) {
            if (!(e instanceof dbx.DropboxConflict)) throw e;
            action = "conflict"; // Das andere Gerät war schneller.
          }
        }
        if (action === "download") {
          const { data, rev } = await dbx.download(PATHS[part]);
          await applyPart(part, data);
          saved.rev = rev ?? remoteRev;
          saved.sig = (await localInfo(part)).sig;
          pulled.push(part);
        }
        if (action === "conflict") conflicts.push(part);
        saveState(state);
      }
      state.lastAt = new Date().toISOString();
      saveState(state);
      setStatus({ busy: false, lastAt: state.lastAt, error: null, conflicts }, pulled.length ? `pulled:${pulled.join(",")}` : conflicts.length ? "conflict" : undefined);
    } catch (e) {
      saveState(state);
      const msg = e instanceof TypeError ? "Keine Verbindung zu Dropbox." : (e as Error).message;
      setStatus({ busy: false, error: msg, connected: dbx.isConnected() });
    } finally {
      running = null;
    }
  })();
  return running;
}

/** Auflösen, wenn beide Geräte etwas geändert haben: Stand dieses Geräts nach Dropbox, oder den aus Dropbox übernehmen. */
export async function resolveConflict(keep: "local" | "remote"): Promise<string> {
  const state = loadState();
  const parts = status.conflicts.length ? status.conflicts : PARTS;
  setStatus({ busy: true });
  try {
    for (const part of parts) {
      const saved = state.parts[part];
      if (keep === "local") {
        saved.rev = await uploadPart(part, "overwrite");
        saved.sig = (await localInfo(part)).sig;
      } else {
        const remoteRev = await dbx.getRev(PATHS[part]);
        if (remoteRev === null) continue;
        const { data, rev } = await dbx.download(PATHS[part]);
        await applyPart(part, data);
        saved.rev = rev ?? remoteRev;
        saved.sig = (await localInfo(part)).sig;
      }
      saveState(state);
    }
    state.lastAt = new Date().toISOString();
    saveState(state);
    setStatus({ busy: false, conflicts: [], error: null, lastAt: state.lastAt });
    return keep === "local" ? "Stand dieses Geräts in Dropbox gespeichert." : "Stand aus Dropbox übernommen.";
  } catch (e) {
    setStatus({ busy: false, error: (e as Error).message });
    throw e;
  }
}

export async function connect(code: string) {
  await dbx.finishAuth(code);
  saveState(loadState()); // Zustand bleibt leer: der erste Abgleich fragt, wenn beide Seiten Daten haben.
  setStatus({ connected: true, error: null });
  await syncNow();
}

export async function disconnectSync() {
  await dbx.disconnect();
  try { localStorage.removeItem(STATE_KEY); } catch { /* privat */ }
  setStatus({ connected: false, conflicts: [], lastAt: null, error: null });
}

export { startAuth } from "./dropbox";
