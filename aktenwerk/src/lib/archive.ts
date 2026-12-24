// Sicherung, Einspielen, Übernahme aus Teilewerk, Integritätsprüfung und Jahres-Export.
import { strFromU8, strToU8, unzipSync, Zip, ZipPassThrough } from "fflate";
import { all, ALL_STORES, get, tx } from "./db";
import { date, dateTime, todayBerlin } from "./format";
import { entryHash, GENESIS, sha256Sync } from "./hash";
import { claimNumber, loadSettings, UserError } from "./store";
import { AREA_LABEL, category, type AuditEntry, type Doc, type Settings, type StoredFile } from "./types";
import { verfahrensdokumentation } from "./verfahren";

const FORMAT = "aktenwerk-sicherung";
export const buf = (u: Uint8Array) => u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;
const safe = (s: string) => s.replace(/[^\wäöüÄÖÜß.-]+/g, "_").replace(/^\.+/, "").slice(0, 70);
const ext = (d: Doc) => (/\.[a-z0-9]{2,5}$/i.exec(d.file_name)?.[0] ?? (d.type === "application/pdf" ? ".pdf" : d.type === "image/jpeg" ? ".jpg" : ".bin")).toLowerCase();
/** Lesbarer Ablageort in der ZIP-Datei, auch ohne App verständlich. */
export const pathOf = (d: Doc) => `${AREA_LABEL[d.area]}/${safe(category(d.area, d.category).label)}/${d.date.slice(0, 4)}/${d.date}_${safe(d.title)}_${d.id}${ext(d)}`;

/** Originalfotos liegen neben dem Scan. */
export const originalPath = (d: Doc, n: number) => pathOf(d).replace(/\.[^./]+$/, `_Originalfoto-${n + 1}.jpg`);

/** Schreibt die ZIP-Datei Stück für Stück, damit auch viele Fotos auf dem iPhone in den Speicher passen. */
async function zipFile(entries: AsyncIterable<[string, Uint8Array]>, name: string): Promise<File> {
  const parts: Blob[] = [];
  let cur: Uint8Array[] = [], size = 0;
  const flush = () => { parts.push(new Blob(cur as BlobPart[])); cur = []; size = 0; };
  const z = new Zip((e, chunk) => {
    if (e) throw e;
    cur.push(chunk);
    if ((size += chunk.length) > 8 * 1048576) flush();
  });
  for await (const [path, data] of entries) {
    const f = new ZipPassThrough(path);
    z.add(f);
    f.push(data, true);
  }
  z.end();
  flush();
  return new File(parts, name, { type: "application/zip" });
}
async function fileOf(d: Doc): Promise<StoredFile> {
  const f = await get<StoredFile>("files", d.id);
  if (!f || (d.originals?.length ?? 0) !== (f.originals?.length ?? 0)) throw new UserError(`Die Datei zu „${d.title}“ fehlt. Bitte unter Archiv und Prüfung nachsehen.`);
  return f;
}
async function* docFiles(d: Doc): AsyncGenerator<[string, Uint8Array]> {
  const f = await fileOf(d);
  yield [pathOf(d), new Uint8Array(f.data)];
  for (const [n, o] of (f.originals ?? []).entries()) yield [originalPath(d, n), new Uint8Array(o)];
}

function unzip(data: ArrayBuffer, filter?: (name: string) => boolean): Record<string, Uint8Array> {
  try { return unzipSync(new Uint8Array(data), filter && { filter: (f) => filter(f.name) }); } catch { throw new UserError("Diese Datei ist keine gültige ZIP-Datei."); }
}

// --- Sicherung ---

export interface BackupStatus { lastAt: string | null; changes: number; overdue: boolean }
export async function backupStatus(): Promise<BackupStatus> {
  const [last, audit] = await Promise.all([get<{ at: string; auditId: number }>("meta", "last_backup"), all<AuditEntry>("audit")]);
  const pending = audit.filter((a) => a.id > (last?.auditId ?? 0));
  const oldest = pending[0] ? (Date.now() - Date.parse(pending[0].at)) / 86_400_000 : 0;
  return { lastAt: last?.at ?? null, changes: pending.length, overdue: oldest >= 7 || pending.some((a) => a.action.startsWith("rechnung_")) || pending.length >= 20 };
}

export interface Manifest { format: string; version: number; created_at: string; settings: Settings | null; last_no: number | null; docs: (Doc & { path?: string; original_paths?: string[] })[]; audit: AuditEntry[] }
/** Alle Angaben ohne Dateien und Vorschaubilder, aus einem einzigen Stand der Datenbank. */
export const manifest = (): Promise<Manifest> => tx(ALL_STORES, "readonly", async (t) => ({
  format: FORMAT, version: 1, created_at: new Date().toISOString(), settings: await t.get<Settings>("settings", 1) ?? null, last_no: await t.get<number>("meta", "last_no") ?? null,
  docs: (await t.all<Doc>("docs")).map(({ thumb: _t, ...d }) => d), audit: await t.all<AuditEntry>("audit"),
}));

export async function buildBackup(): Promise<{ file: File; auditId: number; docs: number }> {
  const m = await manifest();
  const stamp = `${todayBerlin()}_${new Date().toTimeString().slice(0, 5).replace(":", "")}`;
  async function* entries(): AsyncGenerator<[string, Uint8Array]> {
    for (const d of m.docs) {
      yield* docFiles(d);
      const thumb = (await get<Doc>("docs", d.id))?.thumb;
      if (thumb) yield [`vorschau/${d.id}.jpg`, new Uint8Array(thumb)];
    }
    yield ["data.json", strToU8(JSON.stringify({ ...m, docs: m.docs.map((d) => ({ ...d, path: pathOf(d), original_paths: d.originals?.map((_, n) => originalPath(d, n)) })) }))];
  }
  return { file: await zipFile(entries(), `aktenwerk_${stamp}.zip`), auditId: m.audit.at(-1)?.id ?? 0, docs: m.docs.length };
}
export const markBackupDone = (auditId: number) => tx(["meta"], "readwrite", (t) => t.setMeta("last_backup", { at: new Date().toISOString(), auditId }));

/** Nur in eine App ohne Dokumente. Jede Datei wird gegen ihre Prüfsumme geprüft; bei einem Fehler wird nichts eingespielt. */
export async function restoreBackup(data: ArrayBuffer): Promise<number> {
  const files = unzip(data);
  const d = files["data.json"] && JSON.parse(strFromU8(files["data.json"]));
  if (d?.format !== FORMAT) throw new UserError(d?.format === "teilewerk-backup" || files["teilewerk.zip"]
    ? "Das ist eine Teilewerk-Sicherung. Bitte „Aus Teilewerk übernehmen“ benutzen." : "Diese Datei ist keine Aktenwerk-Sicherung.");
  return applyBackup(d, files);
}

export async function applyBackup(d: Manifest, files: Record<string, Uint8Array>): Promise<number> {
  if (d?.format !== FORMAT) throw new UserError("Das ist keine Aktenwerk-Sicherung.");
  await tx(ALL_STORES, "readwrite", async (t) => {
    await t.replaceEmpty(d.audit);
    if (d.settings) await t.setSettings(d.settings);
    if (d.last_no !== null) await t.setMeta("last_no", d.last_no);
    for (const { path, original_paths, ...m } of d.docs) {
      if (!path || !files[path]) throw new UserError(`In der Sicherung fehlt die Datei zu „${m.title}“.`);
      const thumb = files[`vorschau/${m.id}.jpg`];
      await t.addDoc({ ...m, thumb: thumb && buf(thumb) }, buf(files[path]), original_paths?.filter((p) => files[p]).map((p) => buf(files[p])));
    }
    await t.audit("sicherung_eingespielt", "backup", null, { created_at: d.created_at });
    await t.setMeta("last_backup", { at: d.created_at, auditId: (d.audit.at(-1)?.id ?? 0) + 1 });
  });
  return d.docs.length;
}

// --- Übernahme aus Teilewerk ---

export interface ImportResult { added: number; skipped: number; withoutFile: number; conflicts: string[]; settings: boolean }
type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/**
 * Liest eine Teilewerk-Sicherung oder die gemeinsame Sicherung aus Budgetwerk. Dateien bleiben Byte für Byte gleich.
 * Schon Übernommenes wird übersprungen, deshalb lässt sich das beliebig oft wiederholen.
 * Die vollständigen Teilewerk-Daten samt altem Protokoll liegen danach als eigene JSON-Datei in der Ablage.
 */
export async function importTeilewerk(data: ArrayBuffer): Promise<ImportResult> {
  // Fotos vom Lager werden hier nicht gebraucht und gar nicht erst entpackt (spart Speicher auf dem Handy).
  const noPhotos = (n: string) => !/^(fotos|vorschau)\//.test(n);
  let files = unzip(data, noPhotos);
  if (files["teilewerk.zip"]) files = unzip(buf(files["teilewerk.zip"]), noPhotos);
  const raw = files["data.json"];
  const d: Any | undefined = raw && JSON.parse(strFromU8(raw));
  if (d?.format !== "teilewerk-backup") throw new UserError("Diese Datei ist keine Teilewerk-Sicherung.");

  type New = Omit<Doc, "id" | "sha256" | "size"> & { sha256?: string; bytes: Uint8Array };
  const out: New[] = [];
  const base = { area: "geschaeft" as const, source: "teilewerk" as const, updated_at: new Date().toISOString() };
  const day = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(new Date(iso));
  const sales = new Map<number, Any>((d.sales ?? []).map((s: Any) => [s.id, s]));
  const parts = new Map<number, Any>((d.parts ?? []).map((p: Any) => [p.id, p]));
  const expenses = new Map<number, Any>((d.expenses ?? []).map((e: Any) => [e.id, e]));
  const contracts = new Map<number, Any>((d.contracts ?? []).map((c: Any) => [c.id, c]));

  const warrantyNote = (s?: Any) => (s?.warranty_shortened
    ? `Gewährleistung 1 Jahr: informiert ${dateTime(s.warranty_informed_at)}, zugestimmt ${dateTime(s.warranty_agreed_at)}. Nachweis: ${s.warranty_evidence}` : "");

  for (const i of d.invoices ?? []) {
    const bytes = files[`rechnungen/${i.number}.pdf`];
    if (!bytes) throw new UserError(`In der Sicherung fehlt das PDF zu Rechnung ${i.number}.`);
    const buyer = i.snapshot?.buyer?.name ?? "";
    out.push({ ...base, category: "rechnung_aus", title: `${i.kind === "storno" ? "Storno" : "Rechnung"} ${i.number} ${buyer}`.trim(), partner: buyer, date: day(i.issued_at),
      amount_cents: i.total_cents, number: i.number, note: warrantyNote(sales.get(i.sale_id)), file_name: `${i.number}.pdf`, type: "application/pdf", sha256: i.pdf_sha256, bytes,
      snapshot: i.imported ? undefined : i.snapshot, cancels: i.snapshot?.cancelsNumber, import_key: `tw:rechnung:${i.number}`, created_at: i.issued_at });
  }
  const withDocs = new Set<string>();
  for (const a of d.attachments ?? []) {
    const bytes = files[a.file];
    if (!bytes) throw new UserError(`In der Sicherung fehlt das Dokument „${a.name}“.`);
    const [kind, idText] = String(a.owner).split(":");
    const id = Number(idText);
    withDocs.add(a.owner);
    const common = { ...base, file_name: a.name, type: a.type, sha256: a.sha256, bytes, import_key: `tw:beleg:${a.id}:${a.created_at}`, created_at: a.created_at, number: "", amount_cents: null, partner: "", note: "", date: day(a.created_at) };
    if (kind === "expense" && expenses.has(id)) {
      const e = expenses.get(id)!;
      out.push({ ...common, category: "rechnung_ein", title: [e.supplier, e.description].filter(Boolean).join(" – "), partner: e.supplier, date: e.date, amount_cents: e.total_cents,
        number: e.reference ?? "", note: [e.note, e.vehicle && `Für: ${e.vehicle}`, e.link].filter(Boolean).join("\n"),
        ...(e.voided_at ? { voided_at: e.voided_at, void_reason: e.void_reason ?? "in Teilewerk storniert" } : {}) });
    } else if (kind === "contract" && contracts.has(id)) {
      const c = contracts.get(id)!;
      const cat = c.type === "verkauf" ? "kaufvertrag" : c.type === "ankauf" ? "ankauf" : "vertrag";
      out.push({ ...common, category: cat, title: c.title, partner: c.partner, date: c.date, note: [c.note, c.ends_on && `Läuft bis ${date(c.ends_on)}`].filter(Boolean).join("\n") });
    } else if (kind === "sale") {
      const s = sales.get(id);
      out.push({ ...common, category: "nachweis", title: `${a.name}${s ? ` – ${s.buyer_name}` : ""}`, partner: s?.buyer_name ?? "", date: s?.sale_date ?? common.date, note: `Zu Teilewerk-Verkauf #${id}` });
    } else {
      out.push({ ...common, category: "sonstiges", title: `${a.name}${parts.get(id) ? ` – ${parts.get(id)!.title}` : ""}` });
    }
  }
  const hash = sha256Sync(raw);
  // Zwei Sicherungen desselben Stands unterscheiden sich nur im Erstellzeitpunkt: das Protokoll bestimmt den Stand.
  const lastAudit = (d.audit ?? []).reduce((m: number, a: Any) => Math.max(m, a.id), 0);
  if (out.length || d.expenses?.length || d.contracts?.length) {
    out.push({ ...base, category: "sonstiges", title: `Teilewerk-Daten und Protokoll vom ${date(d.created_at)}`, partner: "", date: day(d.created_at), amount_cents: null, number: "",
      note: "Alle Angaben und das Änderungsprotokoll aus Teilewerk, unverändert. Bitte nicht löschen.", file_name: "teilewerk-daten.json", type: "application/json", sha256: hash,
      bytes: raw, import_key: `tw:daten:${lastAudit}`, created_at: d.created_at });
  }

  const res: ImportResult = { added: 0, skipped: 0, conflicts: [], settings: false,
    withoutFile: [...expenses.keys()].filter((id) => !withDocs.has(`expense:${id}`)).length + [...contracts.keys()].filter((id) => !withDocs.has(`contract:${id}`)).length };
  await tx(ALL_STORES, "readwrite", async (t) => {
    const known = new Set((await t.all<Doc>("docs")).map((x) => x.import_key).filter(Boolean));
    const refs: { id: number; sha256: string }[] = [];
    for (const { bytes, ...doc } of out) {
      if (known.has(doc.import_key)) { res.skipped++; continue; }
      if (doc.category === "rechnung_aus") {
        try { await claimNumber(t, doc.number); } catch (e) {
          if (!(e instanceof UserError)) throw e;
          res.conflicts.push(doc.number);
          continue;
        }
      }
      const saved = await t.addDoc(doc, buf(bytes));
      refs.push({ id: saved.id, sha256: saved.sha256 });
      res.added++;
    }
    // Der Zähler aus Teilewerk gilt, auch wenn die letzte Nummer höher ist als die höchste übernommene Rechnung.
    const counter = Math.max(...(d.invoice_counter ?? []).map((c: Any) => c.last_no), Number(d.settings?.first_number ?? 0) - 1, -1);
    const last = await t.get<number>("meta", "last_no");
    if (counter > 0 && counter > (last ?? 0)) await t.setMeta("last_no", counter);
    if (d.settings && !(await t.get<Settings>("settings", 1))?.owner_name) {
      const { first_number: _f, ...s } = d.settings;
      await t.setSettings({ ...s, invoice_prefix: s.invoice_prefix === "RE" ? "VS" : s.invoice_prefix });
      res.settings = true;
    }
    if (res.added || res.settings) await t.audit("teilewerk_uebernommen", "import", null, { created_at: d.created_at, added: refs, conflicts: res.conflicts, settings: res.settings });
  });
  return res;
}

// --- Prüfung ---

export interface Check { ok: boolean; problems: string[]; docs: number; entries: number; lastHash: string | null; lastId: number | null; at: string }

export async function verify(): Promise<Check> {
  const d = await manifest();
  const problems: string[] = [];
  let prev = GENESIS;
  const expected = new Map<number, string>();
  const photos = new Map<number, string>();
  for (const [n, e] of d.audit.entries()) {
    if (e.id !== n + 1) { problems.push(`Protokoll: Vor Eintrag Nr. ${e.id} fehlt etwas.`); }
    if (e.prev !== prev) problems.push(`Protokoll: Die Kette ist bei Nr. ${e.id} unterbrochen.`);
    if (entryHash(e, e.prev) !== e.hash) problems.push(`Protokoll: Eintrag Nr. ${e.id} wurde nachträglich verändert.`);
    prev = e.hash;
    if (e.entity === "doc" && e.entity_id !== null && typeof e.details.sha256 === "string") expected.set(e.entity_id, e.details.sha256);
    if (e.entity_id !== null && Array.isArray(e.details.originals)) photos.set(e.entity_id, e.details.originals.join());
    if (e.action === "teilewerk_uebernommen") for (const r of e.details.added as { id: number; sha256: string }[]) expected.set(r.id, r.sha256);
  }
  const byId = new Map(d.docs.map((x) => [x.id, x]));
  for (const x of d.docs) {
    const f = await get<StoredFile>("files", x.id); // einzeln, damit der Arbeitsspeicher reicht
    if (!f) problems.push(`„${x.title}“: Die Datei fehlt.`);
    else if (sha256Sync(f.data) !== x.sha256) problems.push(`„${x.title}“: Die Datei wurde verändert (Prüfsumme stimmt nicht).`);
    if (x.area !== "geschaeft") continue;
    const now = (f?.originals ?? []).map((o) => sha256Sync(o)).join();
    if (f && (now !== (photos.get(x.id) ?? "") || now !== (x.originals ?? []).map((o) => o.sha256).join())) problems.push(`„${x.title}“: Ein Originalfoto fehlt oder wurde verändert.`);
    if (!expected.has(x.id)) problems.push(`„${x.title}“ steht nicht im Protokoll.`);
    else if (expected.get(x.id) !== x.sha256) problems.push(`„${x.title}“ weicht vom Stand im Protokoll ab.`);
  }
  for (const id of expected.keys()) if (!byId.has(id)) problems.push(`Dokument Nr. ${id} fehlt, obwohl geschäftliche Dokumente nicht gelöscht werden können.`);
  const last = d.audit.at(-1);
  return { ok: !problems.length, problems, docs: d.docs.length, entries: d.audit.length, lastHash: last?.hash ?? null, lastId: last?.id ?? null, at: new Date().toISOString() };
}

export const checkReport = (c: Check) => [
  `Integritätsprüfung Aktenwerk – ${dateTime(c.at)}`, `Ergebnis: ${c.ok ? "in Ordnung" : "PROBLEME GEFUNDEN"}`, "",
  `Dokumente: ${c.docs}`, `Protokolleinträge: ${c.entries}`, `Letzter Eintrag: Nr. ${c.lastId ?? "–"}`, `Kontrollwert (SHA-256): ${c.lastHash ?? "–"}`, "",
  ...(c.problems.length ? ["Probleme:", ...c.problems.map((p) => `- ${p}`)] : []),
].join("\r\n");

// --- Jahres-Export für Steuerberater oder Betriebsprüfung ---

const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
export function docsCsv(docs: Doc[]): string {
  return "\uFEFF" + ["Nr.;Datum;Ordner;Titel;Kunde/Lieferant;Beleg-Nr.;Betrag EUR (brutto);Status;Grund;Datei;SHA-256;Abgelegt am",
    ...docs.map((d) => [d.id, date(d.date), esc(category(d.area, d.category).label), esc(d.title), esc(d.partner), esc(d.number),
      d.amount_cents === null ? "" : (d.amount_cents / 100).toFixed(2).replace(".", ","), d.voided_at ? "storniert" : "gültig", esc(d.void_reason), esc(pathOf(d)), d.sha256, dateTime(d.created_at)].join(";"))].join("\r\n");
}

/** Nur geschäftliche Dokumente. Private stehen weder in der Liste noch im Protokoll mit Inhalt. */
export async function buildYearExport(year: string): Promise<{ file: File; count: number; check: Check }> {
  const check = await verify();
  const d = await manifest();
  const docs = d.docs.filter((x) => x.area === "geschaeft" && x.date.startsWith(year)).sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
  const texts: [string, string][] = [[`dokumente_${year}.csv`, docsCsv(docs)], ["protokoll.json", JSON.stringify(d.audit, null, 1)], ["pruefung.txt", checkReport(check)],
    ["verfahrensdokumentation.md", verfahrensdokumentation(await loadSettings())]];
  const sums: string[] = [];
  const sum = (e: [string, Uint8Array]) => { sums.push(`${sha256Sync(e[1])}  ${e[0]}`); return e; };
  async function* entries(): AsyncGenerator<[string, Uint8Array]> {
    for (const x of docs) for await (const e of docFiles(x)) yield sum(e);
    for (const [n, t] of texts) yield sum([n, strToU8(t)]);
    yield ["pruefsummen.sha256", strToU8(sums.join("\n") + "\n")];
  }
  return { file: await zipFile(entries(), `Aktenwerk_${year}_${todayBerlin()}.zip`), count: docs.length, check };
}

/** Summe der gültigen Ausgangsrechnungen eines Jahres (Stornos zählen negativ). */
export const invoiceSum = (docs: Doc[], year: string) =>
  docs.filter((d) => d.area === "geschaeft" && d.category === "rechnung_aus" && !d.voided_at && d.date.startsWith(year)).reduce((a, d) => a + (d.amount_cents ?? 0), 0);
