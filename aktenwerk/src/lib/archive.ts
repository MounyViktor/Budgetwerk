// Sicherung, Einspielen, Übernahme aus Teilewerk, Integritätsprüfung und Jahres-Export.
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from "fflate";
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

const readAll = () => tx(ALL_STORES, "readonly", async (t) => ({
  docs: await t.all<Doc>("docs"), files: new Map((await t.all<StoredFile>("files")).map((f) => [f.id, f.data])),
  settings: await t.get<Settings>("settings", 1), audit: await t.all<AuditEntry>("audit"), last_no: await t.get<number>("meta", "last_no"),
}));

export interface Manifest { format: string; version: number; created_at: string; settings: Settings | null; last_no: number | null; docs: (Doc & { path?: string })[]; audit: AuditEntry[] }
/** Alle Angaben ohne Dateien und Vorschaubilder, aus einem einzigen Stand der Datenbank. */
export const manifest = (): Promise<Manifest> => tx(ALL_STORES, "readonly", async (t) => ({
  format: FORMAT, version: 1, created_at: new Date().toISOString(), settings: await t.get<Settings>("settings", 1) ?? null, last_no: await t.get<number>("meta", "last_no") ?? null,
  docs: (await t.all<Doc>("docs")).map(({ thumb: _t, ...d }) => d), audit: await t.all<AuditEntry>("audit"),
}));

export async function buildBackup(): Promise<{ file: File; auditId: number; docs: number }> {
  const d = await readAll();
  const files: Zippable = {};
  const docs = d.docs.map(({ thumb, ...m }) => {
    const path = pathOf(m);
    files[path] = [new Uint8Array(d.files.get(m.id)!), { level: 0 }];
    if (thumb) files[`vorschau/${m.id}.jpg`] = [new Uint8Array(thumb), { level: 0 }];
    return { ...m, path };
  });
  files["data.json"] = strToU8(JSON.stringify({ format: FORMAT, version: 1, created_at: new Date().toISOString(), settings: d.settings ?? null, last_no: d.last_no ?? null, docs, audit: d.audit }));
  const stamp = `${todayBerlin()}_${new Date().toTimeString().slice(0, 5).replace(":", "")}`;
  return { file: new File([zipSync(files) as BlobPart], `aktenwerk_${stamp}.zip`, { type: "application/zip" }), auditId: d.audit.at(-1)?.id ?? 0, docs: docs.length };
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
    for (const { path, ...m } of d.docs) {
      if (!path || !files[path]) throw new UserError(`In der Sicherung fehlt die Datei zu „${m.title}“.`);
      const thumb = files[`vorschau/${m.id}.jpg`];
      await t.addDoc({ ...m, thumb: thumb && buf(thumb) }, buf(files[path]));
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
  const d = await readAll();
  const problems: string[] = [];
  let prev = GENESIS;
  const expected = new Map<number, string>();
  for (const [n, e] of d.audit.entries()) {
    if (e.id !== n + 1) { problems.push(`Protokoll: Vor Eintrag Nr. ${e.id} fehlt etwas.`); }
    if (e.prev !== prev) problems.push(`Protokoll: Die Kette ist bei Nr. ${e.id} unterbrochen.`);
    if (entryHash(e, e.prev) !== e.hash) problems.push(`Protokoll: Eintrag Nr. ${e.id} wurde nachträglich verändert.`);
    prev = e.hash;
    if (e.entity === "doc" && e.entity_id !== null && typeof e.details.sha256 === "string") expected.set(e.entity_id, e.details.sha256);
    if (e.action === "teilewerk_uebernommen") for (const r of e.details.added as { id: number; sha256: string }[]) expected.set(r.id, r.sha256);
  }
  const byId = new Map(d.docs.map((x) => [x.id, x]));
  for (const x of d.docs) {
    const f = d.files.get(x.id);
    if (!f) problems.push(`„${x.title}“: Die Datei fehlt.`);
    else if (sha256Sync(f) !== x.sha256) problems.push(`„${x.title}“: Die Datei wurde verändert (Prüfsumme stimmt nicht).`);
    if (x.area !== "geschaeft") continue;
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
  const d = await readAll();
  const docs = d.docs.filter((x) => x.area === "geschaeft" && x.date.startsWith(year)).sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
  const files: Record<string, Uint8Array> = {};
  for (const x of docs) files[pathOf(x)] = new Uint8Array(d.files.get(x.id)!);
  files[`dokumente_${year}.csv`] = strToU8(docsCsv(docs));
  files["protokoll.json"] = strToU8(JSON.stringify(d.audit, null, 1));
  files["pruefung.txt"] = strToU8(checkReport(check));
  files["verfahrensdokumentation.md"] = strToU8(verfahrensdokumentation(await loadSettings()));
  files["pruefsummen.sha256"] = strToU8(Object.keys(files).sort().map((n) => `${sha256Sync(files[n])}  ${n}`).join("\n") + "\n");
  const zip: Zippable = {};
  for (const [n, b] of Object.entries(files)) zip[n] = [b, { level: /\.(pdf|jpg)$/.test(n) ? 0 : 6 }];
  return { file: new File([zipSync(zip) as BlobPart], `Aktenwerk_${year}_${todayBerlin()}.zip`, { type: "application/zip" }), count: docs.length, check };
}

/** Summe der gültigen Ausgangsrechnungen eines Jahres (Stornos zählen negativ). */
export const invoiceSum = (docs: Doc[], year: string) =>
  docs.filter((d) => d.area === "geschaeft" && d.category === "rechnung_aus" && !d.voided_at && d.date.startsWith(year)).reduce((a, d) => a + (d.amount_cents ?? 0), 0);
