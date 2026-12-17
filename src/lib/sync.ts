// Abgleich zwischen PC und Handy über den Dropbox-App-Ordner.
// Eine einzige Datei: budgetwerk-teilewerk.zip. Sie ist zugleich eine vollständige Sicherung
// (budgetwerk.json + teilewerk.zip) und trägt in sync.json, welchen Stand jeder Teil hat.
// Jedes Gerät merkt sich den Dropbox-Stand (rev) und je Teil seinen eigenen Stand (local) und den aus Dropbox (remote).
// Hat sich nur eine Seite geändert, wird still übertragen – auch gemischt: Budgetwerk am PC, Teilewerk am Handy.
// Hat sich derselbe Teil auf beiden Seiten geändert, entscheidet der Mensch.

import { strFromU8, unzipSync } from "fflate";
import * as dbx from "./dropbox";
import { exportBackup, importBackup } from "./store";
import type { Backup } from "./types";
import { buildCombined } from "./fullbackup";
import { isDatabaseEmpty, replaceWithBackup, syncSignature } from "../../teilewerk/src/lib/backup";

export type PartName = "budgetwerk" | "teilewerk";
export const PARTS: PartName[] = ["budgetwerk", "teilewerk"];
export const SYNC_PATH = "/budgetwerk-teilewerk.zip";
/** Frühere Fassung mit zwei Dateien: wird nur noch gelesen, damit beim Umstieg nichts verloren geht. */
const LEGACY_PATHS: Record<PartName, string> = { budgetwerk: "/budgetwerk.json", teilewerk: "/teilewerk.zip" };
export const PART_LABEL: Record<PartName, string> = { budgetwerk: "Budgetwerk", teilewerk: "Teilewerk" };

type Sigs = Record<PartName, string | null>;
interface SavedState {
  rev: string | null;
  /** Eigener Stand je Teil beim letzten Abgleich. */
  local: Sigs;
  /** Stand je Teil in der Dropbox-Datei beim letzten Abgleich (aus deren sync.json). */
  remote: Sigs;
  lastAt: string | null;
  /** Nur aus der alten Fassung übernommen, für den einmaligen Umstieg. */
  legacy?: Record<PartName, { rev: string | null; sig: string | null }>;
}
const STATE_KEY = "bw_sync_state";
const noSigs = (): Sigs => ({ budgetwerk: null, teilewerk: null });

export type Action = "none" | "upload" | "download" | "conflict";
export interface Local { sig: string; empty: boolean }

/** Was je Teil zu tun ist, wenn die Datei in Dropbox sich geändert hat. */
export function decidePart(local: Local, savedLocal: string | null, savedRemote: string | null, remoteSig: string | null): Action {
  const localChanged = savedLocal === null ? !local.empty : savedLocal !== local.sig;
  const remoteChanged = remoteSig === null || remoteSig !== savedRemote;
  if (!remoteChanged) return localChanged ? "upload" : "none";
  if (!localChanged) return "download";
  return "conflict";
}

/** Gesamtentscheidung, solange die Datei in Dropbox unverändert ist (rev gleich) oder fehlt. */
export function decideUnchangedRemote(locals: Record<PartName, Local>, saved: SavedState, remoteRev: string | null): "none" | "upload" {
  const changed = PARTS.some((p) => (saved.local[p] === null ? !locals[p].empty : saved.local[p] !== locals[p].sig));
  if (remoteRev === null) return PARTS.some((p) => !locals[p].empty) || saved.rev !== null ? "upload" : "none";
  return changed ? "upload" : "none";
}

function loadState(): SavedState {
  const empty: SavedState = { rev: null, local: noSigs(), remote: noSigs(), lastAt: null };
  try {
    const raw = localStorage.getItem(STATE_KEY);
    if (!raw) return empty;
    const s = JSON.parse(raw);
    if (s.parts) {
      // Alte Fassung (zwei Dateien): eigener Stand bleibt gültig, Dropbox-Stand ist für die neue Datei unbekannt.
      return {
        ...empty, lastAt: s.lastAt ?? null, legacy: s.parts,
        local: { budgetwerk: s.parts.budgetwerk?.sig ?? null, teilewerk: s.parts.teilewerk?.sig ?? null },
      };
    }
    return { ...empty, ...s, local: { ...noSigs(), ...s.local }, remote: { ...noSigs(), ...s.remote } };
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

export async function localInfo(part: PartName): Promise<Local> {
  if (part === "budgetwerk") {
    const b = await exportBackup();
    const empty = ![b.accounts, b.tasks, b.bookings, b.plan, b.recurring].some((x) => x?.length);
    return { sig: await sha(budgetBody(b)), empty };
  }
  return { sig: await syncSignature(), empty: await isDatabaseEmpty() };
}

async function allLocal(): Promise<Record<PartName, Local>> {
  const [budgetwerk, teilewerk] = await Promise.all([localInfo("budgetwerk"), localInfo("teilewerk")]);
  return { budgetwerk, teilewerk };
}

/** Lädt den ganzen Stand dieses Geräts als eine Datei hoch. */
async function uploadAll(state: SavedState, rev: string | null | "overwrite") {
  const locals = await allLocal();
  const sigs: Sigs = { budgetwerk: locals.budgetwerk.sig, teilewerk: locals.teilewerk.sig };
  const built = await buildCombined(sigs);
  state.rev = await dbx.upload(SYNC_PATH, built.file, rev);
  await built.done(); // liegt jetzt sicher in Dropbox: zählt als Teilewerk-Sicherung
  state.local = { ...sigs };
  state.remote = { ...sigs };
}

interface Remote { rev: string | null; sigs: Sigs; parts: Partial<Record<PartName, Uint8Array>> }

function readCombined(data: ArrayBuffer, rev: string | null): Remote {
  let files: Record<string, Uint8Array>;
  try { files = unzipSync(new Uint8Array(data)); } catch { throw new Error("Die Datei in Dropbox ist keine gültige Budgetwerk-Datei."); }
  let sigs = noSigs();
  if (files["sync.json"]) {
    try { sigs = { ...sigs, ...JSON.parse(strFromU8(files["sync.json"])).sigs }; } catch { /* ohne Angaben: alles gilt als geändert */ }
  }
  const parts: Remote["parts"] = {};
  if (files["budgetwerk.json"]) parts.budgetwerk = files["budgetwerk.json"];
  if (files["teilewerk.zip"]) parts.teilewerk = files["teilewerk.zip"];
  if (!parts.budgetwerk && !parts.teilewerk) throw new Error("Die Datei in Dropbox enthält weder Budgetwerk noch Teilewerk.");
  // Fehlt ein Teil in der Datei, bleibt er auf dem Gerät wie er ist.
  for (const p of PARTS) if (!parts[p]) sigs[p] = "fehlt";
  return { rev, sigs, parts };
}

const buf = (u: Uint8Array) => u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;

async function applyPart(part: PartName, data: Uint8Array) {
  if (part === "budgetwerk") await importBackup(JSON.parse(strFromU8(data)));
  else await replaceWithBackup(buf(data));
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
let lastUpload = 0;
/** Die Datei enthält Fotos und PDFs und ist groß: beim Tippen höchstens alle 3 Minuten hochladen. */
const UPLOAD_PAUSE = 3 * 60_000;

/** Einmaliger Umstieg: Hat ein Gerät mit der alten Fassung noch etwas in die zwei alten Dateien gelegt, das hier fehlt, erst übernehmen. */
async function pullLegacy(state: SavedState, pulled: PartName[]) {
  if (!state.legacy) return;
  for (const part of PARTS) {
    const old = state.legacy[part];
    const rev = await dbx.getRev(LEGACY_PATHS[part]);
    if (rev === null || rev === old.rev) continue;
    const local = await localInfo(part);
    const localChanged = old.sig === null ? !local.empty : old.sig !== local.sig;
    if (localChanged) continue; // dann gilt der Stand dieses Geräts, wie bisher bei „hochladen“
    const { data } = await dbx.download(LEGACY_PATHS[part]);
    if (part === "budgetwerk") await importBackup(JSON.parse(new TextDecoder().decode(data)));
    else await replaceWithBackup(data);
    state.local[part] = (await localInfo(part)).sig;
    pulled.push(part);
  }
  delete state.legacy;
}

/**
 * Gleicht ab. Läuft nie doppelt; ein zweiter Aufruf wartet auf den ersten.
 * `light`: beim Tippen höchstens alle 3 Minuten hochladen – beim Schließen und von Hand sofort.
 */
export function syncNow(opts: { light?: boolean } = {}): Promise<void> {
  if (!dbx.isConnected()) { setStatus({ connected: false }); return Promise.resolve(); }
  if (running) return running;
  running = (async () => {
    setStatus({ connected: true, busy: true });
    const state = loadState();
    const pulled: PartName[] = [];
    let conflicts: PartName[] = [];
    try {
      const remoteRev = await dbx.getRev(SYNC_PATH);
      if (remoteRev === null) await pullLegacy(state, pulled);
      else delete state.legacy;

      if (remoteRev !== null && remoteRev !== state.rev) {
        // Ein anderes Gerät hat etwas abgelegt: Datei holen und je Teil entscheiden.
        const { data, rev } = await dbx.download(SYNC_PATH);
        const remote = readCombined(data, rev ?? remoteRev);
        const locals = await allLocal();
        const actions = Object.fromEntries(PARTS.map((p) => {
          if (!remote.parts[p]) return [p, "none" as Action];
          return [p, decidePart(locals[p], state.local[p], state.remote[p], remote.sigs[p])];
        })) as Record<PartName, Action>;
        conflicts = PARTS.filter((p) => actions[p] === "conflict");
        if (!conflicts.length) {
          for (const p of PARTS) {
            if (actions[p] === "download") {
              await applyPart(p, remote.parts[p]!);
              state.local[p] = (await localInfo(p)).sig;
              state.remote[p] = remote.sigs[p];
              pulled.push(p);
            } else if (actions[p] === "none") {
              state.remote[p] = remote.sigs[p];
            }
          }
          state.rev = remote.rev;
          saveState(state);
          // Hat dieses Gerät selbst noch etwas geändert, gleich alles zusammen hochladen.
          if (PARTS.some((p) => actions[p] === "upload")) {
            try { await uploadAll(state, state.rev); lastUpload = Date.now(); } catch (e) { if (!(e instanceof dbx.DropboxConflict)) throw e; }
          }
        }
      } else {
        const action = decideUnchangedRemote(await allLocal(), state, remoteRev);
        const paused = opts.light && Date.now() - lastUpload < UPLOAD_PAUSE;
        if (action === "upload" && !paused) {
          try {
            await uploadAll(state, remoteRev === null ? null : state.rev);
            lastUpload = Date.now();
          } catch (e) {
            if (!(e instanceof dbx.DropboxConflict)) throw e;
            // Das andere Gerät war schneller: beim nächsten Durchlauf wird dessen Stand geholt und verglichen.
          }
        }
      }
      if (!conflicts.length) state.lastAt = new Date().toISOString();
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
  setStatus({ busy: true });
  try {
    if (keep === "local") {
      await uploadAll(state, "overwrite");
      lastUpload = Date.now();
    } else {
      const { data, rev } = await dbx.download(SYNC_PATH);
      const remote = readCombined(data, rev);
      for (const p of PARTS) {
        const part = remote.parts[p];
        // Nur Teile übernehmen, die sich in Dropbox geändert haben; sonst gilt weiter der Stand hier.
        if (!part || (remote.sigs[p] !== null && remote.sigs[p] === state.remote[p])) continue;
        await applyPart(p, part);
        state.local[p] = (await localInfo(p)).sig;
        state.remote[p] = remote.sigs[p];
      }
      state.rev = remote.rev;
      const locals = await allLocal();
      if (PARTS.some((p) => locals[p].sig !== state.local[p])) { await uploadAll(state, state.rev); lastUpload = Date.now(); }
    }
    delete state.legacy;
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
