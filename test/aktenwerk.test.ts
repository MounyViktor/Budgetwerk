import { strFromU8, unzipSync, zipSync } from "fflate";
import { beforeEach, describe, expect, it } from "vitest";
import { buildBackup, buildYearExport, importTeilewerk, invoiceSum, restoreBackup, verify } from "../aktenwerk/src/lib/archive";
import { all, get, rawForTests, resetForTests, tx } from "../aktenwerk/src/lib/db";
import { sha256Sync } from "../aktenwerk/src/lib/hash";
import { detectPage, enhance, FULL, jpegsInPdf, pagesToPdf, rotate90, validQuad, warp, type Img, type Quad } from "../aktenwerk/src/lib/scan";
import {
  addDoc, allDocs, cancelInvoice, createInvoice, deletePrivateDoc, filterDocs, findSimilar, loadSettings, nextNumber, parseSale, saveSettings, updateDoc, voidDoc, type DocInput, type InvoiceInput,
} from "../aktenwerk/src/lib/store";
import { EMPTY_SETTINGS, type Doc, type StoredFile } from "../aktenwerk/src/lib/types";
import { createPart, createSale, importInvoices, saveSettings as twSave } from "../teilewerk/src/lib/business";
import { buildBackup as twBackup } from "../teilewerk/src/lib/backup";
import { resetForTests as twReset } from "../teilewerk/src/lib/db";
import { createExpense, voidExpense } from "../teilewerk/src/lib/records";
import { todayBerlin } from "../teilewerk/src/lib/format";
import { saleHandover } from "../teilewerk/src/lib/sales";
import { EMPTY_SETTINGS as TW_EMPTY } from "../teilewerk/src/lib/types";

const pdf = (t = "x") => new TextEncoder().encode(`%PDF-1.4 ${t}`).buffer as ArrayBuffer;
const input = (o: Partial<DocInput> = {}): DocInput => ({ area: "geschaeft", category: "rechnung_ein", title: "", partner: "OBI", date: "2026-09-02", amount: "12,50", number: "", note: "", ...o });
const file = (t = "x") => ({ name: "beleg.pdf", type: "application/pdf", data: pdf(t), source: "datei" as const });
const invoice = (o: Partial<InvoiceInput> = {}): InvoiceInput => ({
  buyer_name: "Erika Muster", buyer_street: "Teststr. 1", buyer_zip: "33602", buyer_city: "Bielefeld", items: [{ description: "Spiegel", quantity: "2", price: "10,00" }],
  delivery: "versand", contract_channel: "chat", shipping: "5,50", delivery_date: todayBerlin(), warranty_shortened: false, warranty_informed_at: "", warranty_agreed_at: "", warranty_evidence: "", note: "", ...o,
});
const no = (n: number) => `VS${todayBerlin().slice(0, 7).replace("-", "")}${String(n).padStart(5, "0")}`;
const setup = (next = "8") => saveSettings({ ...EMPTY_SETTINGS, owner_name: "Max Test", street: "Hauptstr. 2", zip: "33602", city: "Bielefeld", tax_id: "123" }, next);
const doc = async (id: number) => (await get<Doc>("docs", id))!;

beforeEach(resetForTests);

describe("Ablage", () => {
  it("legt ab, benennt automatisch, sucht und filtert", async () => {
    await addDoc(input(), file());
    await addDoc(input({ area: "privat", category: "gesundheit", partner: "Dr. Müller", amount: "" }), file("y"));
    const docs = await allDocs();
    expect(docs.map((d) => d.title)).toEqual(["Beleg OBI", "Unterlage Dr. Müller"]);
    expect(filterDocs(docs, { q: "muller" })).toHaveLength(1);
    expect(filterDocs(docs, { q: "obi 12,50", area: "geschaeft" })).toHaveLength(1);
    expect(filterDocs(docs, { q: "obi", area: "privat" })).toHaveLength(0);
    await expect(addDoc(input({ amount: "abc" }), file())).rejects.toThrow(/Betrag/);
  });

  it("schützt Geschäftliches vor Löschen, Ersetzen und Verschieben, Privates ist löschbar", async () => {
    const g = await addDoc(input(), file());
    const p = await addDoc(input({ area: "privat", category: "sonstiges", title: "Geheim" }), file("p"));
    await expect(deletePrivateDoc(g)).rejects.toThrow(/nicht löschen/);
    await expect(updateDoc(g, input({ area: "privat", category: "sonstiges" }))).rejects.toThrow(/Privat/);
    const old = await doc(g);
    await expect(tx(["docs"], "readwrite", (t) => t.putDoc({ ...old, sha256: "0" }))).rejects.toThrow(/ersetzt/);
    await updateDoc(g, input({ amount: "13" }));
    await voidDoc(g, "doppelt");
    await expect(updateDoc(g, input())).rejects.toThrow(/storniert/);
    await deletePrivateDoc(p);
    expect((await allDocs()).map((d) => d.id)).toEqual([g]);
    expect(await all("files")).toHaveLength(1);
    expect(JSON.stringify(await all("audit"))).not.toContain("Geheim");
    expect((await verify()).problems).toEqual([]);
  });

  it("die Prüfung erkennt veränderte Dateien, gelöschte Dokumente und Eingriffe ins Protokoll", async () => {
    const a = await addDoc(input(), file("a"));
    const b = await addDoc(input(), file("b"));
    const raw = async (store: string, fn: (s: IDBObjectStore) => void) => {
      const t = (await rawForTests()).transaction(store, "readwrite");
      fn(t.objectStore(store));
      await new Promise<void>((r) => { t.oncomplete = () => r(); });
    };
    await raw("files", (s) => s.put({ id: a, data: pdf("gefälscht") } satisfies StoredFile));
    await raw("docs", (s) => s.delete(b));
    expect((await verify()).problems.join()).toMatch(/verändert.*Nr. 2 fehlt/);
    await raw("audit", (s) => s.delete(1));
    expect((await verify()).problems.join()).toMatch(/Kette/);
  });
});

describe("Rechnungen", () => {
  it("verlangt eine festgelegte Startnummer, zählt lückenlos und storniert mit eigener Nummer", async () => {
    await setup("");
    await expect(createInvoice(invoice())).rejects.toThrow(/nächste Rechnungsnummer/);
    await saveSettings(await loadSettings(), "8");
    const ids = await Promise.all([createInvoice(invoice()), createInvoice(invoice())]);
    const a = await doc(ids[0]);
    expect((await allDocs()).map((d) => d.number).sort()).toEqual([no(8), no(9)]);
    expect(a.amount_cents).toBe(2550);
    expect(JSON.stringify(a.snapshot)).not.toContain("tax_id");
    const s = await doc(await cancelInvoice(ids[0], "Widerruf"));
    expect([s.number, s.amount_cents, s.cancels]).toEqual([no(10), -2550, a.number]);
    await expect(cancelInvoice(ids[0], "x")).rejects.toThrow(/Bereits/);
    await expect(cancelInvoice(s.id, "x")).rejects.toThrow(/nicht storniert/);
    await expect(voidDoc(ids[1], "x")).rejects.toThrow(/Stornorechnung/);
    expect(invoiceSum(await allDocs(), todayBerlin().slice(0, 4))).toBe(2550);
    await expect(saveSettings(await loadSettings(), "5")).rejects.toThrow(/größer/);
  });

  it("nimmt gescannte Rechnungen in den Nummernkreis auf und verhindert Doppel", async () => {
    await setup();
    const own = (n: string) => input({ category: "rechnung_aus", number: n, amount: "30" });
    await expect(addDoc(own(""), file())).rejects.toThrow(/Rechnungsnummer/);
    await addDoc(own("VS20260800012"), file());
    await expect(addDoc(own("VS20260900012"), file("z"))).rejects.toThrow(/vergeben/);
    expect(await nextNumber()).toBe(13);
  });

  it("prüft Gewährleistung, Versand und Preise", async () => {
    await setup();
    await expect(createInvoice(invoice({ warranty_shortened: true }))).rejects.toThrow(/Pflicht/);
    await expect(createInvoice(invoice({ warranty_shortened: true, warranty_informed_at: "2026-11-05T15:00", warranty_agreed_at: "2026-11-05T14:00", warranty_evidence: "Chat" }))).rejects.toThrow(/VOR/);
    await expect(createInvoice(invoice({ buyer_street: "" }))).rejects.toThrow(/Anschrift/);
    await expect(createInvoice(invoice({ items: [{ description: "x", quantity: "1", price: "abc" }] }))).rejects.toThrow(/ungültig/);
    const d = await doc(await createInvoice(invoice({ delivery: "abholung", contract_channel: "vor_ort" })));
    expect(d.snapshot!.withWithdrawalInfo).toBe(false);
    expect(d.amount_cents).toBe(2000);
  });
});

describe("Sicherung und Export", () => {
  it("spielt vollständig in eine leere App ein, sonst nicht", async () => {
    await setup();
    await createInvoice(invoice());
    await addDoc(input({ area: "privat", category: "vertrag", title: "Handy" }), { ...file(), thumb: pdf("t") });
    const before = await allDocs();
    const zip = await (await buildBackup()).file.arrayBuffer();
    await expect(restoreBackup(zip)).rejects.toThrow(/leere App/);
    await resetForTests();
    expect(await restoreBackup(zip)).toBe(2);
    expect(await allDocs()).toEqual(before);
    expect(await nextNumber()).toBe(9);
    expect((await verify()).problems).toEqual([]);
    const files = unzipSync(new Uint8Array(zip));
    const name = Object.keys(files).find((n) => n.startsWith("Privat/"))!;
    await resetForTests();
    await expect(restoreBackup(zipSync({ ...files, [name]: new Uint8Array(pdf("kaputt")) }).buffer as ArrayBuffer)).rejects.toThrow(/beschädigt/);
    expect(await allDocs()).toEqual([]);
  });

  it("Scans: Originalfoto und Bestätigung sind Pflicht, geschützt, geprüft und in Sicherung und Export", async () => {
    const scan = { ...file(), source: "scan" as const, originals: [pdf("foto1"), pdf("foto2")] };
    await expect(addDoc(input(), scan)).rejects.toThrow(/bestätigen/);
    await expect(addDoc(input(), { ...scan, checked: true, originals: [] })).rejects.toThrow(/Originalfoto/);
    const id = await addDoc(input(), { ...scan, checked: true });
    const d = await doc(id);
    expect(d.checked_at).toBeTruthy();
    await updateDoc(id, input({ amount: "13" }));
    await expect(tx(["docs"], "readwrite", (t) => t.putDoc({ ...d, originals: undefined }))).rejects.toThrow(/Originalfotos/);
    expect((await findSimilar(input({ amount: "13,00" })))?.id).toBe(id);
    expect(await findSimilar(input({ amount: "" }))).toBeUndefined();
    expect((await verify()).problems).toEqual([]);
    const ex = unzipSync(new Uint8Array(await (await buildYearExport("2026")).file.arrayBuffer()));
    expect(Object.keys(ex).filter((n) => n.includes("Originalfoto"))).toHaveLength(2);
    expect(strFromU8(ex["pruefsummen.sha256"])).toMatch(/Originalfoto-2/);
    const zip = await (await buildBackup()).file.arrayBuffer();
    const { [Object.keys(unzipSync(new Uint8Array(zip))).find((n) => n.includes("foto-2"))!]: _weg, ...rest } = unzipSync(new Uint8Array(zip));
    await resetForTests();
    await expect(restoreBackup(zipSync(rest).buffer as ArrayBuffer)).rejects.toThrow(/Originalfoto/);
    await restoreBackup(zip);
    expect((await get<StoredFile>("files", id))!.originals).toHaveLength(2);
    expect((await verify()).problems).toEqual([]);
    const t = (await rawForTests()).transaction("files", "readwrite");
    t.objectStore("files").put({ id, data: pdf(), originals: [pdf("foto1"), pdf("falsch")] });
    await new Promise<void>((r) => { t.oncomplete = () => r(); });
    expect((await verify()).problems.join()).toMatch(/Originalfoto/);
  });

  it("Jahres-Export enthält nur Geschäftliches mit stimmigen Prüfsummen", async () => {
    await addDoc(input(), file());
    await addDoc(input({ date: "2025-01-01" }), file("alt"));
    await addDoc(input({ area: "privat", category: "sonstiges", title: "Geheim" }), file("p"));
    const { file: f, count } = await buildYearExport("2026");
    expect(count).toBe(1);
    const files = unzipSync(new Uint8Array(await f.arrayBuffer()));
    expect(Object.entries(files).map(([n, b]) => n + strFromU8(b)).join()).not.toContain("Geheim");
    for (const line of strFromU8(files["pruefsummen.sha256"]).trim().split("\n")) {
      const [h, n] = line.split("  ");
      expect(sha256Sync(files[n])).toBe(h);
    }
  });
});

describe("Übernahme aus Teilewerk", () => {
  it("übernimmt Rechnungen, Belege, Einstellungen und Zähler einmalig und unverändert", async () => {
    await twReset();
    await twSave({ ...TW_EMPTY, owner_name: "Max Test", street: "Hauptstr. 2", zip: "33602", city: "Bielefeld", info_extra: [{ label: "Kd", value: "1" }] });
    await importInvoices([{ number: "VS20260800007", issued_on: "2026-08-24", buyer_name: "Alt", total_cents: 3000, pdf: pdf("alt") }]);
    const e = { date: "2026-09-02", category: "teile_neu" as const, supplier: "roller.com", description: "Vergaser", amount: "69,53", note: "" };
    const beleg = { name: "bon.pdf", type: "application/pdf", data: pdf("bon") };
    await createExpense(e, [beleg]);
    await voidExpense(await createExpense({ ...e, supplier: "Doppelt" }, [beleg]), "doppelt");
    await createExpense({ ...e, supplier: "Ohne Beleg" }, []);
    const tw = await (await twBackup()).file.arrayBuffer();
    const combined = zipSync({ "budgetwerk.json": new Uint8Array(2), "teilewerk.zip": new Uint8Array(tw) }).buffer as ArrayBuffer;
    const r = await importTeilewerk(combined);
    expect(r).toEqual({ added: 4, skipped: 0, withoutFile: 1, conflicts: [], settings: true });
    const docs = await allDocs();
    const inv = docs.find((d) => d.category === "rechnung_aus")!;
    expect([inv.number, inv.amount_cents, inv.date, inv.sha256]).toEqual(["VS20260800007", 3000, "2026-08-24", sha256Sync(pdf("alt"))]);
    expect(docs.find((d) => d.partner === "Doppelt")!.void_reason).toBe("doppelt");
    expect(await nextNumber()).toBe(8);
    expect((await loadSettings()).info_extra).toEqual([{ label: "Kd", value: "1" }]);
    expect(await importTeilewerk(tw)).toMatchObject({ added: 0, skipped: 4 });
    expect((await verify()).problems).toEqual([]);
    expect((await doc(await createInvoice(invoice()))).number).toBe(no(8));
  });

  it("liest einen in Teilewerk kopierten Verkauf", async () => {
    await twReset();
    const partId = await createPart({ title: "Spiegel", fits_brand: "Kymco", fits_model: "", part_number: "7", material: "", color: "", condition: "gut", defects: "", description: "", price: "20", storage_location: "" }, []);
    const { get: twGet } = await import("../teilewerk/src/lib/db");
    const sale = await twGet<Parameters<typeof saleHandover>[0]>("sales", await createSale({ partPrices: [{ partId, price: "18" }], buyer_name: "Erika", buyer_street: "", buyer_zip: "", buyer_city: "", delivery: "abholung", shipping: "", sale_date: "2026-12-01", notes: "" }));
    const s = parseSale(saleHandover(sale!));
    expect(s.items).toEqual([{ description: expect.stringContaining("Spiegel, passend für Kymco"), quantity: 1, price_cents: 1800 }]);
    expect(s.buyer_name).toBe("Erika");
    expect(() => parseSale("irgendwas")).toThrow(/kein Verkauf/);
  });
});

describe("Scanner", () => {
  const paint = (w: number, h: number, f: (x: number, y: number) => number): Img => {
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = f(x, y), i = (y * w + x) * 4; data[i] = data[i + 1] = data[i + 2] = v; data[i + 3] = 255; }
    return { data, width: w, height: h };
  };
  it("findet ein helles Blatt auf dunklem Tisch und lässt bei Unsicherheit den Rahmen außen", () => {
    const q = detectPage(paint(600, 800, (x, y) => (x > 90 + y * 0.05 && x < 500 && y > 120 && y < 700 ? 225 : 60)))!;
    expect(q[0].x).toBeCloseTo(0.16, 1); expect(q[0].y).toBeCloseTo(0.15, 1);
    expect(q[2].x).toBeCloseTo(0.83, 1); expect(q[2].y).toBeCloseTo(0.875, 1);
    expect(validQuad(q)).toBe(true);
    expect(detectPage(paint(300, 400, () => 200))).toBeNull();
    expect(detectPage(paint(300, 400, (x) => (x < 20 ? 230 : 60)))).toBeNull();
    expect(validQuad([FULL[1], FULL[0], FULL[2], FULL[3]])).toBe(false);
  });
  it("entzerrt ein schiefes Viereck: die Ecken landen in den Ecken", () => {
    const quad: Quad = [{ x: 0.2, y: 0.1 }, { x: 0.9, y: 0.2 }, { x: 0.8, y: 0.9 }, { x: 0.1, y: 0.8 }];
    const src = paint(400, 400, (x, y) => (quad.findIndex((p) => Math.hypot(p.x * 399 - x, p.y * 399 - y) < 6) + 1) * 60);
    const o = warp(src, quad);
    const at = (x: number, y: number) => o.data[(y * o.width + x) * 4];
    expect([at(0, 0), at(o.width - 1, 0), at(o.width - 1, o.height - 1), at(0, o.height - 1)]).toEqual([60, 120, 180, 240]);
    expect(at(o.width >> 1, o.height >> 1)).toBe(0);
  });
  it("macht schattiges Papier weiß und lässt Schrift dunkel", () => {
    const text = (x: number, y: number) => x % 40 < 4 && y % 20 < 10;
    const o = enhance(paint(400, 400, (x, y) => (110 + x * 0.3) * (text(x, y) ? 0.25 : 1)), "sw");
    for (const x of [20, 220, 380]) expect(o.data[(15 * 400 + x) * 4]).toBeGreaterThan(235);
    expect(o.data[(5 * 400 + 201) * 4]).toBeLessThan(30);
    const r = rotate90(paint(3, 2, (x, y) => y * 3 + x));
    expect([r.width, r.height, r.data[0], r.data[4]]).toEqual([2, 3, 3, 0]);
  });
  it("baut ein mehrseitiges PDF und holt die Seitenbilder unverändert zurück", async () => {
    // Kleinstes gültiges JPEG-Gerüst: pdfkit liest nur den Kopf mit den Maßen.
    const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 0, 20, 0, 14, 1, 1, 0x11, 0, 0xff, 0xd9]);
    const pdf = await pagesToPdf([1, 2].map(() => ({ data: jpg.buffer, width: 14, height: 20 })), "Test");
    const back = jpegsInPdf(pdf);
    expect(back).toHaveLength(2);
    expect([...back[0]]).toEqual([...jpg]);
  });
});
