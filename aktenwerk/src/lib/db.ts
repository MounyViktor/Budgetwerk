// Lokaler Speicher (IndexedDB). Eigene Datenbank "aktenwerk", getrennt von Budgetwerk und Teilewerk.
//
// Unveränderbarkeit: Jeder Schreibzugriff geht über die Klasse Tx. Sie sperrt für geschäftliche Dokumente das Löschen,
// das Ersetzen der Datei und das Verschieben nach „Privat“. Das Protokoll ist eine Hash-Kette und nur ergänzbar.
// Das schützt innerhalb der App, nicht gegen das Löschen der App oder ihrer Website-Daten.
import { entryHash, GENESIS, sha256Sync } from "./hash";
import type { AuditEntry, Doc, StoredFile } from "./types";

const DB_NAME = "aktenwerk";
export type StoreName = "docs" | "files" | "settings" | "audit" | "meta";
export const ALL_STORES: StoreName[] = ["docs", "files", "settings", "audit", "meta"];

let dbPromise: Promise<IDBDatabase> | null = null;
function openDb(): Promise<IDBDatabase> {
  return (dbPromise ??= new Promise((resolve, reject) => {
    const r = indexedDB.open(DB_NAME, 1);
    r.onupgradeneeded = () => {
      const db = r.result;
      db.createObjectStore("docs", { keyPath: "id", autoIncrement: true });
      db.createObjectStore("files", { keyPath: "id" });
      db.createObjectStore("settings");
      db.createObjectStore("audit", { keyPath: "id", autoIncrement: true });
      db.createObjectStore("meta");
    };
    r.onsuccess = () => {
      r.result.onversionchange = () => { r.result.close(); dbPromise = null; };
      resolve(r.result);
    };
    r.onerror = () => { dbPromise = null; reject(r.error); };
  }));
}

const req = <T>(r: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
});

export class Tx {
  constructor(private t: IDBTransaction) {}
  get<T>(s: StoreName, key: IDBValidKey) { return req(this.t.objectStore(s).get(key)) as Promise<T | undefined>; }
  all<T>(s: StoreName) { return req(this.t.objectStore(s).getAll()) as Promise<T[]>; }

  setMeta(key: string, value: unknown) { return req(this.t.objectStore("meta").put(value, key)); }
  setSettings(value: object) { return req(this.t.objectStore("settings").put(value, 1)); }

  /** Dokument samt Datei anlegen. Die Prüfsumme entsteht hier, eine mitgebrachte (Sicherung) muss stimmen. */
  async addDoc(doc: Omit<Doc, "id" | "sha256" | "size"> & { id?: number; sha256?: string }, data: ArrayBuffer, photos?: ArrayBuffer[]): Promise<Doc> {
    const sha256 = sha256Sync(data);
    if (doc.sha256 && doc.sha256 !== sha256) throw new Error(`Die Datei zu „${doc.title}“ ist beschädigt (Prüfsumme stimmt nicht).`);
    const originals = photos?.length ? photos.map((p) => ({ sha256: sha256Sync(p), size: p.byteLength })) : undefined;
    if (doc.originals && JSON.stringify(doc.originals.map((o) => o.sha256)) !== JSON.stringify(originals?.map((o) => o.sha256))) throw new Error(`Ein Originalfoto zu „${doc.title}“ fehlt oder ist beschädigt.`);
    const full = { ...doc, sha256, size: data.byteLength, ...(originals && { originals }) };
    const id = await req(this.t.objectStore("docs").add(full)) as number;
    await req(this.t.objectStore("files").add({ id, data, ...(originals && { originals: photos }) } satisfies StoredFile));
    return { ...full, id } as Doc;
  }
  async putDoc(doc: Doc) {
    const old = await this.get<Doc>("docs", doc.id);
    if (!old) throw new Error("Dokument nicht gefunden.");
    if (old.sha256 !== doc.sha256) throw new Error("GoBD: Die Datei eines gespeicherten Dokuments kann nicht ersetzt werden.");
    if (JSON.stringify(old.originals) !== JSON.stringify(doc.originals) || old.checked_at !== doc.checked_at) throw new Error("GoBD: Originalfotos und Prüfvermerk können nicht geändert werden.");
    if (old.area === "geschaeft" && doc.area !== "geschaeft") throw new Error("GoBD: Geschäftliche Dokumente können nicht nach „Privat“ verschoben werden.");
    if (old.voided_at && !doc.voided_at) throw new Error("GoBD: Ein Storno kann nicht zurückgenommen werden.");
    await req(this.t.objectStore("docs").put(doc));
  }
  async deleteDoc(id: number) {
    const old = await this.get<Doc>("docs", id);
    if (!old) return;
    if (old.area === "geschaeft") throw new Error("GoBD: Geschäftliche Dokumente lassen sich nicht löschen, nur stornieren.");
    await req(this.t.objectStore("docs").delete(id));
    await req(this.t.objectStore("files").delete(id));
  }
  /** Neuer Protokolleintrag, verkettet mit dem vorherigen. */
  async audit(action: string, entity: string, entity_id: number | null, details: Record<string, unknown> = {}) {
    const cursor = await req(this.t.objectStore("audit").openCursor(null, "prev"));
    const last = cursor?.value as AuditEntry | undefined;
    const e = { id: (last?.id ?? 0) + 1, at: new Date().toISOString(), action, entity, entity_id, details: JSON.parse(JSON.stringify(details)) };
    const prev = last?.hash ?? GENESIS;
    await req(this.t.objectStore("audit").add({ ...e, prev, hash: entryHash(e, prev) }));
  }
  /** Nur für das Einspielen einer Sicherung in eine App ohne Dokumente. */
  async replaceEmpty(audit: AuditEntry[]) {
    if ((await this.all("docs")).length) throw new Error("Einspielen geht nur in eine leere App, damit nichts überschrieben wird.");
    for (const s of ALL_STORES) await req(this.t.objectStore(s).clear());
    for (const a of audit) await req(this.t.objectStore("audit").add(a));
  }
}

const changed = new Set<() => void>();
/** Meldet jede protokollierte Änderung. */
export const onDbChange = (f: () => void) => { changed.add(f); return () => { changed.delete(f); }; };

/** Alles oder nichts: Wirft `fn` einen Fehler, wird die ganze Transaktion verworfen. */
export async function tx<T>(stores: StoreName[], mode: IDBTransactionMode, fn: (t: Tx) => Promise<T>): Promise<T> {
  const t = (await openDb()).transaction(stores, mode);
  const done = new Promise<void>((resolve, reject) => {
    t.oncomplete = () => resolve();
    t.onabort = () => reject(t.error ?? new Error("Speichern abgebrochen."));
  });
  try {
    const result = await fn(new Tx(t));
    await done;
    if (mode === "readwrite" && stores.includes("audit")) changed.forEach((f) => f());
    return result;
  } catch (e) {
    try { t.abort(); } catch { /* bereits beendet */ }
    await done.catch(() => undefined);
    if ((e as DOMException)?.name === "QuotaExceededError") throw new Error("Der Speicher auf diesem Gerät ist voll.");
    throw e;
  }
}
export const all = <T>(s: StoreName) => tx([s], "readonly", (t) => t.all<T>(s));
export const get = <T>(s: StoreName, key: IDBValidKey) => tx([s], "readonly", (t) => t.get<T>(s, key));

/** Nur für Tests. */
export async function resetForTests() {
  if (dbPromise) (await dbPromise).close();
  dbPromise = null;
  await req(indexedDB.deleteDatabase(DB_NAME));
}
export const rawForTests = openDb;
