// Regeln für Ablage und Rechnungen.
import { all, get, tx, type Tx } from "./db";
import { date, dateTime, parseEuro, todayBerlin } from "./format";
import { loadLogo, renderInvoicePdf, type InvoiceSnapshot } from "./invoice-pdf";
import { gewaehrleistungRechnung, hatWiderrufsrecht } from "./legal";
import { CATEGORIES, category, EMPTY_SETTINGS, type Area, type Doc, type Settings } from "./types";

export class UserError extends Error {}
const now = () => new Date().toISOString();
const DAY = /^\d{4}-\d{2}-\d{2}$/;

// --- Dokumente ---

export interface DocInput { area: Area; category: string; title: string; partner: string; date: string; amount: string; number: string; note: string }
export interface FileInput { name: string; type: string; data: ArrayBuffer; thumb?: ArrayBuffer; source: Doc["source"]; /** nur Scans: Fotos ohne Bearbeitung, eins je Seite */ originals?: ArrayBuffer[]; checked?: boolean }

function read(i: DocInput) {
  if (!CATEGORIES[i.area]?.some((c) => c.id === i.category)) throw new UserError("Bitte einen Ordner wählen.");
  if (!DAY.test(i.date)) throw new UserError("Bitte ein Datum angeben.");
  const amount_cents = i.amount.trim() ? parseEuro(i.amount) : null;
  if (i.amount.trim() && amount_cents === null) throw new UserError("Bitte einen gültigen Betrag angeben, z. B. 35 oder 12,50.");
  const partner = i.partner.trim();
  const number = i.number.trim();
  if (i.area === "geschaeft" && i.category === "rechnung_aus") {
    if (!number) throw new UserError("Bitte die Rechnungsnummer angeben, damit sie nicht noch einmal vergeben wird.");
    if (amount_cents === null) throw new UserError("Bitte den Rechnungsbetrag angeben.");
  }
  const title = i.title.trim() || [category(i.area, i.category).one, number, partner].filter(Boolean).join(" ");
  return { area: i.area, category: i.category, title, partner, date: i.date, amount_cents, number, note: i.note.trim() };
}

const FIELDS = ["area", "category", "title", "partner", "date", "amount_cents", "number", "note"] as const;
const fields = (d: Pick<Doc, (typeof FIELDS)[number]>) => Object.fromEntries(FIELDS.map((k) => [k, d[k]]));

/** Von Private bleiben im Protokoll nur Nummer und Vorgang, keine Inhalte. */
const logFor = (d: Doc, more: Record<string, unknown>) => (d.area === "privat" ? { area: "privat" } : { area: d.area, ...more });

/** Laufende Nummer aus dem Format VS + JJJJ + MM + 5 Stellen, sonst null. */
export const runningNumber = (n: string): number | null => {
  const m = /^[A-Za-z]+\d{6}(\d{5})$/.exec(n);
  return m ? Number(m[1]) : null;
};

/** Eine Ausgangsrechnung darf keine Nummer doppelt haben; der Zähler läuft hinter der höchsten weiter. */
export async function claimNumber(t: Tx, number: string, exceptId?: number) {
  const clash = (await t.all<Doc>("docs")).find((d) => d.id !== exceptId && d.category === "rechnung_aus" && !d.voided_at
    && (d.number === number || (runningNumber(number) !== null && runningNumber(d.number) === runningNumber(number))));
  if (clash) throw new UserError(`Die Rechnungsnummer ${number} ist schon vergeben („${clash.title}“).`);
  const run = runningNumber(number);
  if (run === null) return;
  const last = await t.get<number>("meta", "last_no");
  if (last === undefined || run > last) await t.setMeta("last_no", run);
}

export async function addDoc(i: DocInput, f: FileInput): Promise<number> {
  const d = read(i);
  const paper = f.source === "scan" && d.area === "geschaeft";
  if (paper && !f.checked) throw new UserError("Bitte bestätigen, dass der Scan lesbar und vollständig ist.");
  if (paper && !f.originals?.length) throw new UserError("Das Originalfoto fehlt. Bitte neu scannen.");
  return tx(["docs", "files", "audit", "meta"], "readwrite", async (t) => {
    if (d.category === "rechnung_aus") await claimNumber(t, d.number);
    const ts = now();
    const doc = await t.addDoc({ ...d, file_name: f.name, type: f.type, source: f.source, thumb: f.thumb, ...(paper && { checked_at: ts }), created_at: ts, updated_at: ts }, f.data, paper ? f.originals : undefined);
    await t.audit("dokument_abgelegt", "doc", doc.id, logFor(doc, { sha256: doc.sha256, file: f.name, source: f.source, data: fields(doc), ...(paper && { originals: doc.originals!.map((o) => o.sha256), checked: true }) }));
    return doc.id;
  });
}

export async function updateDoc(id: number, i: DocInput) {
  await tx(["docs", "audit", "meta"], "readwrite", async (t) => {
    const old = await t.get<Doc>("docs", id);
    if (!old) throw new UserError("Dokument nicht gefunden.");
    if (old.voided_at) throw new UserError("Dieses Dokument ist storniert und lässt sich nicht mehr ändern.");
    // Bei erzeugten Rechnungen steht alles im PDF: nur die Notiz bleibt frei.
    const d = old.snapshot ? { ...fields(old), note: i.note.trim() } as ReturnType<typeof read> : read(i);
    if (old.area === "geschaeft" && d.area === "privat") throw new UserError("Geschäftliche Dokumente können nicht nach „Privat“ verschoben werden.");
    const changed = FIELDS.filter((k) => old[k] !== d[k]);
    if (!changed.length) return;
    if (d.category === "rechnung_aus" && (changed.includes("number") || changed.includes("category") || changed.includes("area"))) await claimNumber(t, d.number, id);
    const next = { ...old, ...d, updated_at: now() };
    await t.putDoc(next);
    const from = old.area === "privat" ? { area: "privat" } : fields(old);
    await t.audit("dokument_geaendert", "doc", id, logFor(next, { changed, old: from, new: fields(next), sha256: next.sha256 }));
  });
}

export async function voidDoc(id: number, reason: string) {
  if (!reason.trim()) throw new UserError("Bitte einen Grund angeben, z. B. „doppelt abgelegt“.");
  await tx(["docs", "audit"], "readwrite", async (t) => {
    const old = await t.get<Doc>("docs", id);
    if (!old) throw new UserError("Dokument nicht gefunden.");
    if (old.voided_at) throw new UserError("Dieses Dokument ist schon storniert.");
    if (old.snapshot) throw new UserError("Eine Rechnung wird mit einer Stornorechnung rückgängig gemacht.");
    const ts = now();
    await t.putDoc({ ...old, voided_at: ts, void_reason: reason.trim(), updated_at: ts });
    await t.audit("dokument_storniert", "doc", id, { reason: reason.trim(), data: fields(old), sha256: old.sha256 });
  });
}

export async function deletePrivateDoc(id: number) {
  await tx(["docs", "files", "audit"], "readwrite", async (t) => {
    await t.deleteDoc(id);
    await t.audit("dokument_geloescht", "doc", id, { area: "privat" });
  });
}

/** Schon abgelegt? Gleicher Bereich, Tag und Betrag, zum Beispiel aus Teilewerk übernommen. */
export async function findSimilar(i: DocInput): Promise<Doc | undefined> {
  const cents = parseEuro(i.amount.trim() || "x");
  return cents === null ? undefined : (await all<Doc>("docs")).find((d) => !d.voided_at && d.area === i.area && d.date === i.date && d.amount_cents === cents);
}

/** Rechnungen und Buchungsbelege: 8 Jahre ab Ende des Kalenderjahres (§ 147 AO, § 14b UStG). */
export function keepUntil(d: Doc): string | null {
  return d.area === "geschaeft" && category(d.area, d.category).beleg ? `31.12.${Number(d.date.slice(0, 4)) + 8}` : null;
}

const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
export function filterDocs(docs: Doc[], f: { area?: Area; category?: string; q?: string; year?: string }): Doc[] {
  const words = norm(f.q ?? "").split(/\s+/).filter(Boolean);
  return docs.filter((d) => (!f.area || d.area === f.area) && (!f.category || d.category === f.category) && (!f.year || d.date.startsWith(f.year)))
    .filter((d) => {
      if (!words.length) return true;
      const hay = norm([d.title, d.partner, d.number, d.note, category(d.area, d.category).label, date(d.date),
        d.amount_cents === null ? "" : (d.amount_cents / 100).toFixed(2).replace(".", ",")].join(" "));
      return words.every((w) => hay.includes(w));
    })
    .sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
}

// --- Einstellungen ---

export const loadSettings = async (): Promise<Settings> => ({ ...EMPTY_SETTINGS, ...(await get<Settings>("settings", 1)) });

export function missingSettings(s: Settings): string[] {
  return ([["owner_name", "Name Inhaber"], ["street", "Straße"], ["zip", "PLZ"], ["city", "Ort"]] as const).filter(([k]) => !s[k].trim()).map(([, l]) => l);
}
export async function nextNumber(): Promise<number | null> {
  const last = await get<number>("meta", "last_no");
  return last === undefined ? null : last + 1;
}

/** `next`: nächste laufende Rechnungsnummer. Nur nach oben änderbar, sobald es Rechnungen gibt. */
export async function saveSettings(s: Settings, next?: string) {
  if (!/^[A-Za-z]{1,10}$/.test(s.invoice_prefix)) throw new UserError("Präfix der Rechnungsnummer: 1–10 Buchstaben.");
  await tx(["settings", "docs", "audit", "meta"], "readwrite", async (t) => {
    const old = await t.get<Settings>("settings", 1);
    const changed = (Object.keys(s) as (keyof Settings)[]).filter((k) => JSON.stringify(old?.[k] ?? "") !== JSON.stringify(s[k] ?? ""));
    const details: Record<string, unknown> = { changed, old: Object.fromEntries(changed.map((k) => [k, old?.[k] ?? ""])) };
    const last = await t.get<number>("meta", "last_no");
    if (next?.trim() && Number(next) !== (last ?? -1) + 1) {
      if (!/^[1-9]\d{0,4}$/.test(next.trim())) throw new UserError("Nächste Rechnungsnummer: bitte eine Zahl von 1 bis 99999 angeben.");
      const highest = Math.max(0, ...(await t.all<Doc>("docs")).filter((d) => d.category === "rechnung_aus").map((d) => runningNumber(d.number) ?? 0));
      if (Number(next) <= highest) throw new UserError(`Die Nummer ${highest} ist schon vergeben. Die nächste muss größer sein.`);
      await t.setMeta("last_no", Number(next) - 1);
      details.next_number = { old: last === undefined ? null : last + 1, new: Number(next) };
    }
    if (!changed.length && !details.next_number) return;
    await t.setSettings(s);
    await t.audit("einstellungen_geaendert", "settings", null, details);
  });
}

// --- Rechnungen: fortlaufend, unveränderbar, Korrektur nur per Stornorechnung ---

export interface InvoiceInput {
  buyer_name: string; buyer_street: string; buyer_zip: string; buyer_city: string;
  items: { description: string; quantity: string; price: string }[];
  delivery: "versand" | "abholung"; contract_channel: "chat" | "vor_ort"; shipping: string; delivery_date: string;
  warranty_shortened: boolean; warranty_informed_at: string; warranty_agreed_at: string; warranty_evidence: string; note: string;
}

const SELLER_KEYS = ["business_name", "owner_name", "street", "zip", "city", "email", "phone", "tax_number", "iban", "bank_name", "bic", "paypal", "lucid_number", "invoice_prefix"] as const;
/** Info-Angaben (Steuer-ID, eigene Einträge …) gehören nicht in die Rechnung. */
const seller = (s: Settings) => Object.fromEntries(SELLER_KEYS.map((k) => [k, s[k] ?? ""])) as unknown as Settings;

/**
 * Das PDF entsteht außerhalb der Transaktion (IndexedDB wartet nicht auf andere Arbeit). Deshalb: Nummer lesen,
 * PDF erzeugen und beim Schreiben prüfen, dass sie noch frei ist. Sonst von vorn: keine Lücke, kein Doppel.
 */
async function issue(build: (number: string, s: Settings) => InvoiceSnapshot, more: { note: string; cancels?: string; log?: Record<string, unknown> }, check?: (t: Tx) => Promise<void>): Promise<number> {
  const s = await loadSettings();
  const miss = missingSettings(s);
  if (miss.length) throw new UserError(`Bitte zuerst unter Mehr → Einstellungen ergänzen: ${miss.join(", ")}.`);
  for (let attempt = 0; attempt < 5; attempt++) {
    const no = await nextNumber();
    if (no === null) throw new UserError("Bitte zuerst unter Mehr → Einstellungen die nächste Rechnungsnummer eintragen oder die Teilewerk-Daten übernehmen. Sonst könnte eine Nummer doppelt vergeben werden.");
    const today = todayBerlin();
    const snap = build(`${s.invoice_prefix}${today.slice(0, 7).replace("-", "")}${String(no).padStart(5, "0")}`, s);
    const pdf = await renderInvoicePdf(snap, await loadLogo());
    const data = pdf.buffer.slice(pdf.byteOffset, pdf.byteOffset + pdf.byteLength) as ArrayBuffer;
    const id = await tx(["docs", "files", "audit", "meta"], "readwrite", async (t) => {
      if ((await t.get<number>("meta", "last_no")) !== no - 1) return null;
      await check?.(t);
      await claimNumber(t, snap.number);
      const ts = now();
      const doc = await t.addDoc({
        area: "geschaeft", category: "rechnung_aus", title: `${snap.kind === "storno" ? "Storno" : "Rechnung"} ${snap.number} ${snap.buyer.name}`,
        partner: snap.buyer.name, date: today, amount_cents: snap.totalCents, number: snap.number, note: more.note,
        file_name: `${snap.number}.pdf`, type: "application/pdf", source: "erstellt", snapshot: snap, cancels: more.cancels, created_at: ts, updated_at: ts,
      }, data);
      await t.audit(snap.kind === "storno" ? "rechnung_storniert" : "rechnung_erstellt", "doc", doc.id,
        { area: "geschaeft", number: snap.number, total: snap.totalCents, sha256: doc.sha256, data: fields(doc), ...more.log });
      return doc.id;
    });
    if (id !== null) return id;
  }
  throw new UserError("Die Rechnungsnummer konnte nicht vergeben werden. Bitte erneut versuchen.");
}

export async function createInvoice(i: InvoiceInput): Promise<number> {
  const buyer = { name: i.buyer_name.trim(), street: i.buyer_street.trim(), zip: i.buyer_zip.trim(), city: i.buyer_city.trim() };
  if (!buyer.name) throw new UserError("Bitte den Namen des Käufers angeben.");
  if (i.delivery === "versand" && i.contract_channel === "vor_ort") throw new UserError("Bei Versand kommt der Vertrag immer per Chat zustande.");
  if (i.delivery === "versand" && !(buyer.street && buyer.zip && buyer.city)) throw new UserError("Für den Versand bitte die vollständige Anschrift angeben.");
  if (!DAY.test(i.delivery_date)) throw new UserError("Bitte das Liefer- oder Übergabedatum angeben.");
  const items = i.items.filter((x) => x.description.trim() || x.price.trim()).map((x) => {
    const unitCents = parseEuro(x.price);
    const quantity = Number(x.quantity || "1");
    if (!x.description.trim()) throw new UserError("Bei einem Artikel fehlt die Bezeichnung.");
    if (unitCents === null) throw new UserError(`Preis „${x.price}“ ist ungültig, bitte z. B. 35 oder 12,50 angeben.`);
    if (!Number.isInteger(quantity) || quantity < 1) throw new UserError("Die Menge muss eine ganze Zahl ab 1 sein.");
    return { description: x.description.trim(), quantity, unitCents, totalCents: unitCents * quantity };
  });
  if (!items.length) throw new UserError("Bitte mindestens einen Artikel angeben.");
  const shippingCents = i.delivery === "versand" ? parseEuro(i.shipping.trim() || "0") : 0;
  if (shippingCents === null) throw new UserError("Versandkosten ungültig.");
  // § 476 Abs. 2 BGB: Verkürzung nur mit vollständigem Nachweis und Information VOR der Zustimmung.
  if (i.warranty_shortened) {
    if (!i.warranty_informed_at || !i.warranty_agreed_at || !i.warranty_evidence.trim()) {
      throw new UserError("Verkürzte Gewährleistung: Zeitpunkt der Information, Zeitpunkt der Zustimmung und Nachweis sind Pflicht.");
    }
    if (i.warranty_informed_at > i.warranty_agreed_at) throw new UserError("Der Käufer muss VOR seiner Zustimmung informiert worden sein.");
  }
  const note = [i.note.trim(), i.warranty_shortened
    ? `Gewährleistung 1 Jahr: informiert ${dateTime(i.warranty_informed_at)}, zugestimmt ${dateTime(i.warranty_agreed_at)}. Nachweis: ${i.warranty_evidence.trim()}` : ""].filter(Boolean).join("\n");
  return issue((number, s) => ({
    kind: "rechnung", number, issuedAt: date(new Date()), deliveryDate: date(i.delivery_date), seller: seller(s), buyer, items, shippingCents,
    totalCents: items.reduce((a, x) => a + x.totalCents, 0) + shippingCents,
    deliveryText: i.delivery === "versand" ? "Lieferung per Versand." : "Übergabe bei Abholung.",
    warrantyText: gewaehrleistungRechnung(i.warranty_shortened, i.warranty_shortened ? dateTime(i.warranty_agreed_at) : undefined),
    withWithdrawalInfo: hatWiderrufsrecht(i.contract_channel), saleId: 0,
  }), { note });
}

export async function cancelInvoice(id: number, reason: string): Promise<number> {
  const why = reason.trim();
  if (!why) throw new UserError("Bitte einen Grund für das Storno angeben.");
  const orig = await get<Doc>("docs", id);
  const o = orig?.snapshot;
  if (!orig || !o) throw new UserError("Nur in der App erstellte Rechnungen lassen sich hier stornieren.");
  if (o.kind !== "rechnung") throw new UserError("Eine Stornorechnung kann nicht storniert werden.");
  return issue((number, s) => ({
    ...o, kind: "storno", number, issuedAt: date(new Date()), cancelsNumber: o.number, cancelsDate: o.issuedAt, seller: seller(s),
    items: o.items.map((x) => ({ ...x, unitCents: -x.unitCents, totalCents: -x.totalCents })),
    shippingCents: -o.shippingCents, totalCents: -o.totalCents, withWithdrawalInfo: false,
  }), { note: `Storno zu ${o.number}: ${why}`, cancels: o.number, log: { cancels: o.number, reason: why } }, async (t) => {
    const done = (await t.all<Doc>("docs")).find((d) => d.cancels === o.number);
    if (done) throw new UserError(`Bereits storniert durch ${done.number}.`);
  });
}

// --- Übergabe eines Verkaufs aus Teilewerk (über die Zwischenablage) ---

export const SALE_MARK = "TEILEWERK-VERKAUF:";
export interface SaleHandover {
  buyer_name?: string; buyer_street?: string; buyer_zip?: string; buyer_city?: string; delivery?: "versand" | "abholung";
  shipping_cents?: number; sale_date?: string; items: { description: string; quantity: number; price_cents: number }[];
}
export function parseSale(text: string): SaleHandover {
  const at = text.indexOf(SALE_MARK);
  try {
    if (at < 0) throw new Error();
    const d = JSON.parse(text.slice(at + SALE_MARK.length)) as SaleHandover;
    if (!Array.isArray(d.items) || !d.items.every((x) => typeof x.description === "string" && Number.isInteger(x.price_cents))) throw new Error();
    return d;
  } catch {
    throw new UserError("In der Zwischenablage ist kein Verkauf. In Teilewerk beim Verkauf auf „Für Rechnung kopieren“ tippen.");
  }
}

export const allDocs = () => all<Doc>("docs");
