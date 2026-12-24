// Laufende Sicherung in den Dropbox-App-Ordner. Nur eine Richtung: Gerät → Dropbox.
// Jedes Dokument ist dort eine eigene, normal lesbare Datei, dazu data.json mit Angaben, Einstellungen und Protokoll.
// Geschäftliche Dateien werden in Dropbox nie überschrieben oder gelöscht. Private verschwinden dort, wenn sie hier gelöscht werden.
import * as dbx from "../../../src/lib/dropbox";
import { applyBackup, manifest, markBackupDone, originalPath, pathOf, type Manifest } from "./archive";
import { get, tx } from "./db";
import { todayBerlin } from "./format";
import { UserError } from "./store";
import type { AuditEntry, StoredFile } from "./types";

dbx.setKeyPrefix("aw"); // eigener Zugang, unabhängig von Budgetwerk

interface CloudState { folder: string | null; rev: string | null; /** Schlüssel: Dokument-Nr., bei Originalfotos „Nr.:Seite“ */ files: Record<string, string>; auditId: number; lastAt: string | null; withPrivate: boolean; dirty?: boolean }
const empty = (): CloudState => ({ folder: null, rev: null, files: {}, auditId: -1, lastAt: null, withPrivate: true });
const load = async (): Promise<CloudState> => ({ ...empty(), ...(await get<CloudState>("meta", "dropbox")) });
const save = (s: CloudState) => tx(["meta"], "readwrite", (t) => t.setMeta("dropbox", s));

export interface CloudStatus { connected: boolean; busy: boolean; error: string | null; lastAt: string | null; folder: string | null; withPrivate: boolean; progress: string }
let status: CloudStatus = { connected: dbx.isConnected(), busy: false, error: null, lastAt: null, folder: null, withPrivate: true, progress: "" };
const listeners = new Set<() => void>();
export const cloudStatus = () => status;
export const onCloud = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
const set = (p: Partial<CloudStatus>) => { status = { ...status, ...p }; listeners.forEach((f) => f()); };

const newFolder = () => `/Aktenwerk_${todayBerlin()}_${[...crypto.getRandomValues(new Uint8Array(3))].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
const readManifest = (data: ArrayBuffer) => JSON.parse(new TextDecoder().decode(data)) as Manifest;

let running: Promise<void> | null = null;
let again = false;
/** Läuft nie doppelt. Kommt währenddessen etwas Neues dazu, folgt ein weiterer Durchlauf. */
export function syncCloud(): Promise<void> {
  if (running) { again = true; return running; }
  running = (async () => {
    do { again = false; await once(); } while (again && !status.error);
  })().finally(() => { running = null; });
  return running;
}

async function once() {
  if (!dbx.isConnected()) { set({ connected: false }); return; }
  try {
    const s = await load();
    set({ connected: true, error: null, lastAt: s.lastAt, folder: s.folder, withPrivate: s.withPrivate });
    const m = await manifest();
    const lastId = m.audit.at(-1)?.id ?? 0;
    if (!m.docs.length && !s.folder) return; // leere App: nichts anlegen, vielleicht soll erst wiederhergestellt werden
    if (s.auditId === lastId && !s.dirty) return;
    set({ busy: true, progress: "" });
    s.folder ??= newFolder();
    await save(s);
    const docs = m.docs.filter((d) => s.withPrivate || d.area === "geschaeft");
    const open = docs.filter((d) => !s.files[d.id] || d.originals?.some((_, i) => !s.files[`${d.id}:${i}`]));
    for (const [n, d] of open.entries()) {
      set({ progress: `${n + 1} von ${open.length}` });
      const f = await get<StoredFile>("files", d.id);
      if (!f) continue; // inzwischen gelöscht
      const put = async (key: string, path: string, sha: string, data: ArrayBuffer) => {
        if (s.files[key]) return;
        s.files[key] = await uploadFile(s.folder!, path, sha, data);
        await save(s);
      };
      await put(String(d.id), pathOf(d), d.sha256, f.data);
      for (const [i, o] of (d.originals ?? []).entries()) await put(`${d.id}:${i}`, originalPath(d, i), o.sha256, f.originals![i]);
      // Gespeichert wird nach jeder Datei: Bricht iOS ab, geht es beim nächsten Mal hier weiter
    }
    const keep = new Set(docs.map((d) => d.id));
    for (const [id, path] of Object.entries(s.files)) {
      if (keep.has(Number(id.split(":")[0])) || !path.startsWith("Privat/")) continue;
      await dbx.remove(`${s.folder}/${path}`);
      delete s.files[id];
      await save(s);
    }
    const body = new TextEncoder().encode(JSON.stringify({ ...m, docs: docs.map((d) => ({ ...d, path: s.files[d.id], original_paths: d.originals?.map((_, i) => s.files[`${d.id}:${i}`]) })) })).buffer as ArrayBuffer;
    try {
      s.rev = await dbx.upload(`${s.folder}/data.json`, body, s.rev);
    } catch (e) {
      if (!(e instanceof dbx.DropboxConflict)) throw e;
      // Der Stand dort ist nicht der zuletzt gemerkte. Gehört er zu unserer Protokollkette, ist es nur ein älterer Stand
      // von uns (Antwort ging verloren). Sonst schreibt ein anderes Gerät dort: dann einen eigenen Ordner beginnen.
      const remote = await dbx.download(`${s.folder}/data.json`);
      const last = readManifest(remote.data).audit.at(-1);
      if (last && m.audit.some((a: AuditEntry) => a.hash === last.hash)) {
        s.rev = await dbx.upload(`${s.folder}/data.json`, body, remote.rev ?? await dbx.getRev(`${s.folder}/data.json`));
      } else {
        await save({ ...empty(), withPrivate: s.withPrivate, folder: newFolder() });
        again = true;
        return;
      }
    }
    Object.assign(s, { auditId: lastId, lastAt: new Date().toISOString(), dirty: false });
    await save(s);
    // Nur eine vollständige Kopie zählt als Sicherung.
    if (docs.length === m.docs.length) await markBackupDone(lastId);
    set({ lastAt: s.lastAt, folder: s.folder });
  } catch (e) {
    set({ error: e instanceof TypeError ? "Keine Verbindung zu Dropbox. Es geht beim nächsten Öffnen weiter." : (e as Error).message, connected: dbx.isConnected() });
  } finally {
    set({ busy: false, progress: "" });
  }
}

async function uploadFile(folder: string, path: string, sha256: string, data: ArrayBuffer): Promise<string> {
  try {
    await dbx.upload(`${folder}/${path}`, data, null);
    return path;
  } catch (e) {
    if (!(e instanceof dbx.DropboxConflict)) throw e;
    // Dort liegt schon etwas anderes unter dem Namen: nie überschreiben, sondern mit Prüfsumme im Namen daneben legen.
    const other = path.replace(/(\.[^./]+)$/, `_${sha256.slice(0, 12)}$1`);
    await dbx.upload(`${folder}/${other}`, data, "overwrite"); // gleicher Name = gleicher Inhalt
    return other;
  }
}

export const startAuth = dbx.startAuth;
export async function connectCloud(code: string, withPrivate: boolean) {
  await dbx.finishAuth(code);
  await setWithPrivate(withPrivate);
}
export async function setWithPrivate(withPrivate: boolean) {
  await running?.catch(() => undefined);
  await save({ ...(await load()), withPrivate, dirty: true });
  await syncCloud();
}
export async function disconnectCloud() {
  await running?.catch(() => undefined);
  await dbx.disconnect();
  set({ connected: false, error: null });
}

export interface CloudBackup { folder: string; at: string; docs: number; rev: string | null; manifest: Manifest }
/** Vorhandene Ablagen in Dropbox, neueste zuerst. */
export async function listCloudBackups(): Promise<CloudBackup[]> {
  const out: CloudBackup[] = [];
  for (const name of (await dbx.listFolders("")).filter((n) => n.startsWith("Aktenwerk_"))) {
    if (!(await dbx.getRev(`/${name}/data.json`))) continue; // Hochladen wurde nie fertig
    const f = await dbx.download(`/${name}/data.json`);
    const m = readManifest(f.data);
    out.push({ folder: `/${name}`, at: m.created_at, docs: m.docs.length, rev: f.rev ?? await dbx.getRev(`/${name}/data.json`), manifest: m });
  }
  return out.sort((a, b) => b.at.localeCompare(a.at));
}

/** Nur in eine App ohne Dokumente. Erst alles laden und prüfen, dann in einem Zug einspielen. */
export async function restoreFromCloud(b: CloudBackup): Promise<number> {
  await running?.catch(() => undefined);
  if ((await manifest()).docs.length) throw new UserError("Wiederherstellen geht nur in eine leere App.");
  const files: Record<string, Uint8Array> = {};
  try {
    for (const [n, d] of b.manifest.docs.entries()) {
      set({ busy: true, progress: `${n + 1} von ${b.docs}` });
      for (const p of [d.path!, ...(d.original_paths ?? [])]) files[p] = new Uint8Array((await dbx.download(`${b.folder}/${p}`)).data);
    }
    const n = await applyBackup(b.manifest, files);
    const { withPrivate } = status;
    await save({ folder: b.folder, rev: b.rev, files: Object.fromEntries(b.manifest.docs.flatMap((d) => [[String(d.id), d.path!], ...(d.original_paths ?? []).map((p, i) => [`${d.id}:${i}`, p])])), auditId: b.manifest.audit.at(-1)?.id ?? 0, lastAt: b.at, withPrivate });
    return n;
  } finally { set({ busy: false, progress: "" }); }
}

/** Beim Start, bei Änderungen, beim Verlassen und sobald wieder Netz da ist. */
export function startCloud(onChange: (f: () => void) => () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const now = () => void syncCloud();
  const off = onChange(() => { clearTimeout(timer); timer = setTimeout(now, 1500); });
  document.addEventListener("visibilitychange", now);
  window.addEventListener("online", now);
  now();
  return () => { off(); clearTimeout(timer); document.removeEventListener("visibilitychange", now); window.removeEventListener("online", now); };
}
