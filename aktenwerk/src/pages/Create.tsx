import { useState } from "react";
import { saveFile } from "../lib/device";
import { FORMS, renderForm } from "../lib/forms";
import { todayBerlin } from "../lib/format";
import { loadLogo, renderWarrantyPdf } from "../lib/invoice-pdf";
import { gewaehrleistungChatNachricht } from "../lib/legal";
import { createInvoice, loadSettings, missingSettings, nextNumber, parseSale, UserError, type InvoiceInput } from "../lib/store";
import { CopyButton, Link, Notice, useAction, useApp, useData } from "../ui";

const SCAN_TO: Record<string, string> = { belehrung: "gew_belehrung", verkuerzung: "gew_verkuerzung", kaufvertrag: "kaufvertrag", ankauf: "ankauf", rechnung: "rechnung_aus" };

function Missing({ list }: { list: string[] }) {
  return list.length ? <div className="notice warn">Es fehlen noch deine Angaben: {list.join(", ")}. <Link to="/einstellungen">Jetzt ergänzen</Link></div> : null;
}

/** Die PDFs entstehen beim Öffnen der Seite: iOS erlaubt das Teilen nur direkt nach einem Fingertipp. */
export function CreatePage() {
  const { show, setArea } = useApp();
  const { busy, run } = useAction();
  const { data } = useData(async () => {
    const [settings, logo] = await Promise.all([loadSettings(), loadLogo()]);
    const files = await Promise.all(FORMS.map(async (f) => ({ ...f, file: new File([await renderForm(f.kind, settings, logo) as BlobPart], f.file, { type: "application/pdf" }) })));
    return { files, missing: missingSettings(settings) };
  });
  return (
    <>
      <h1>Erstellen</h1>
      <Notice />
      {data && <Missing list={data.missing} />}
      <Link to="/erstellen/rechnung" className="btn wide main">Rechnung schreiben</Link>
      <h2>Gewährleistung auf 1 Jahr verkürzen</h2>
      <Warranty />
      <h2>Leere Vorlagen</h2>
      {!data && <p className="muted">Vorlagen werden erstellt …</p>}
      {data && (
        <div className="card list">
          {data.files.map((f) => (
            <div key={f.kind} className="listrow invrow">
              <span className="grow"><strong>{f.title}</strong><span className="muted small block">{f.hint}</span></span>
              <span className="col">
                <button type="button" className="secondary small" disabled={busy} aria-label={`${f.title} öffnen`} onClick={() => void run(async () => {
                  if (await saveFile(f.file) === "downloaded") show({ ok: `${f.file.name} heruntergeladen.` });
                })}>Öffnen</button>
                <a href={`#/scannen?ordner=${SCAN_TO[f.kind]}`} className="small" onClick={() => setArea("geschaeft")}>Scannen</a>
              </span>
            </div>
          ))}
        </div>
      )}
      <p className="hint">Ausdrucken, unterschreiben lassen und danach mit „Scannen“ in den passenden Ordner legen. Die Texte sind Vorschläge und ersetzen keine Rechtsberatung.</p>
    </>
  );
}

function Warranty() {
  const { busy, run } = useAction();
  const [buyer, setBuyer] = useState("");
  const [items, setItems] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const list = items.split("\n").map((x) => x.trim()).filter(Boolean);
  return (
    <div className="card">
      <p className="hint">Muss <strong>vor</strong> der Kaufzusage vereinbart sein: per Chat-Nachricht oder als eigenes Blatt. Ohne Zustimmung gelten 2 Jahre.</p>
      <div className="field"><label htmlFor="w-buyer">Käufer</label><input id="w-buyer" type="text" autoComplete="off" value={buyer} onChange={(e) => { setBuyer(e.target.value); setFile(null); }} /></div>
      <div className="field"><label htmlFor="w-items">Artikel <span className="hint">– einer pro Zeile</span></label><textarea id="w-items" value={items} onChange={(e) => { setItems(e.target.value); setFile(null); }} placeholder="z. B. Kymco KB 50, FIN …, 35,00 €" /></div>
      <div className="row">
        <CopyButton text={gewaehrleistungChatNachricht(list)} label="Chat-Nachricht kopieren" />
        {!file
          ? <button type="button" className="secondary small" disabled={busy} onClick={() => void run(async () => {
            if (!list.length) throw new UserError("Bitte mindestens einen Artikel eintragen.");
            const seller = await loadSettings();
            const miss = missingSettings(seller);
            if (miss.length) throw new UserError(`Bitte zuerst unter Mehr → Einstellungen ergänzen: ${miss.join(", ")}.`);
            setFile(new File([await renderWarrantyPdf({ seller, buyer, items: list, logo: await loadLogo() }) as BlobPart], "Vereinbarung_Gewaehrleistung.pdf", { type: "application/pdf" }));
          })}>PDF erstellen</button>
          : <button type="button" className="small" disabled={busy} onClick={() => void run(async () => { await saveFile(file); })}>PDF öffnen oder senden</button>}
      </div>
    </div>
  );
}

const EMPTY = (): InvoiceInput => ({
  buyer_name: "", buyer_street: "", buyer_zip: "", buyer_city: "", items: [{ description: "", quantity: "1", price: "" }], delivery: "versand", contract_channel: "chat",
  shipping: "", delivery_date: todayBerlin(), warranty_shortened: false, warranty_informed_at: "", warranty_agreed_at: "", warranty_evidence: "", note: "",
});
const euroText = (c: number) => (c / 100).toFixed(2).replace(".", ",");

export function NewInvoice() {
  const { go, show, setArea } = useApp();
  const { busy, run } = useAction();
  const [v, setV] = useState(EMPTY);
  const [paste, setPaste] = useState<string | null>(null);
  const { data } = useData(async () => ({ missing: missingSettings(await loadSettings()), next: await nextNumber() }));
  if (!data) return null;
  const set = (p: Partial<InvoiceInput>) => setV((o) => ({ ...o, ...p }));
  const item = (i: number, p: Partial<InvoiceInput["items"][0]>) => set({ items: v.items.map((x, n) => (n === i ? { ...x, ...p } : x)) });
  const text = (k: "buyer_name" | "buyer_street" | "buyer_zip" | "buyer_city" | "shipping" | "warranty_evidence", label: string, mode?: "numeric" | "decimal") => (
    <div className="field"><label htmlFor={k}>{label}</label><input id={k} type="text" inputMode={mode} autoComplete="off" value={v[k]} onChange={(e) => set({ [k]: e.target.value })} /></div>
  );
  const take = (t: string) => {
    const s = parseSale(t);
    set({
      buyer_name: s.buyer_name ?? "", buyer_street: s.buyer_street ?? "", buyer_zip: s.buyer_zip ?? "", buyer_city: s.buyer_city ?? "", delivery: s.delivery ?? "versand", contract_channel: "chat",
      shipping: s.shipping_cents ? euroText(s.shipping_cents) : "", delivery_date: s.sale_date || todayBerlin(), items: s.items.map((x) => ({ description: x.description, quantity: String(x.quantity), price: euroText(x.price_cents) })),
    });
    setPaste(null);
    show({ ok: "Verkauf aus Teilewerk eingefügt. Bitte prüfen." });
  };
  const chat = v.delivery === "versand" || v.contract_channel === "chat";
  return (
    <>
      <p className="back"><Link to="/erstellen">‹ Erstellen</Link></p>
      <h1>Rechnung</h1>
      <Notice />
      <Missing list={data.missing} />
      {data.next === null
        ? <div className="notice warn"><strong>Nächste Rechnungsnummer fehlt.</strong> Übernimm zuerst deine <Link to="/mehr">Teilewerk-Daten</Link> oder trage die Nummer in den <Link to="/einstellungen">Einstellungen</Link> ein.</div>
        : <p className="muted">Laufende Nummer: {String(data.next).padStart(5, "0")}</p>}
      <button type="button" className="secondary wide" onClick={() => void run(async () => {
        let t: string;
        try { t = await navigator.clipboard.readText(); } catch { setPaste(""); return; }
        take(t);
      })}>Verkauf aus Teilewerk einfügen</button>
      {paste !== null && <div className="card"><label htmlFor="paste">Hier einfügen</label><textarea id="paste" value={paste} onChange={(e) => setPaste(e.target.value)} /><button type="button" onClick={() => void run(async () => take(paste))}>Übernehmen</button></div>}
      <form onSubmit={(e) => {
        e.preventDefault();
        if (!window.confirm("Rechnung jetzt erstellen? Sie bekommt eine feste Nummer und lässt sich danach nur noch stornieren.")) return;
        void run(async () => { const id = await createInvoice(v); setArea("geschaeft"); go(`/dokument/${id}`, { ok: "Rechnung erstellt und abgelegt. Sichere sie auch außerhalb der App." }); });
      }}>
        <fieldset><legend>Artikel</legend>
          {v.items.map((x, i) => (
            <div key={i} className="invitem">
              <div className="field"><label htmlFor={`d${i}`}>Bezeichnung {v.items.length > 1 && i + 1} <span className="hint">– bei Rollern mit FIN und km-Stand</span></label><textarea id={`d${i}`} className="short" value={x.description} onChange={(e) => item(i, { description: e.target.value })} /></div>
              <div className="row nowrap end">
                <div className="field"><label htmlFor={`q${i}`}>Menge</label><input id={`q${i}`} type="text" inputMode="numeric" value={x.quantity} onChange={(e) => item(i, { quantity: e.target.value })} /></div>
                <div className="field grow"><label htmlFor={`p${i}`}>Einzelpreis (€)</label><input id={`p${i}`} type="text" inputMode="decimal" value={x.price} onChange={(e) => item(i, { price: e.target.value })} /></div>
                {v.items.length > 1 && <button type="button" className="danger small field" aria-label={`Artikel ${i + 1} entfernen`} onClick={() => set({ items: v.items.filter((_, n) => n !== i) })}>✕</button>}
              </div>
            </div>
          ))}
          <button type="button" className="secondary small" onClick={() => set({ items: [...v.items, { description: "", quantity: "1", price: "" }] })}>+ Artikel</button>
        </fieldset>
        <fieldset><legend>Käufer</legend>
          {text("buyer_name", "Name *")}{text("buyer_street", `Straße, Nr.${v.delivery === "versand" ? " *" : ""}`)}
          <div className="grid two">{text("buyer_zip", "PLZ", "numeric")}{text("buyer_city", "Ort")}</div>
        </fieldset>
        <fieldset><legend>Übergabe</legend>
          <div className="seg" role="group" aria-label="Übergabe">
            {([["versand", "Versand"], ["abholung", "Abholung"]] as const).map(([k, l]) => <button key={k} type="button" className={v.delivery === k ? "on" : ""} aria-pressed={v.delivery === k} onClick={() => set({ delivery: k, contract_channel: "chat" })}>{l}</button>)}
          </div>
          {v.delivery === "abholung" && ([["chat", "Vorher im Chat verbindlich geeinigt (Widerrufsrecht gilt)"], ["vor_ort", "Erst vor Ort nach Besichtigung gekauft (kein Widerrufsrecht)"]] as const).map(([k, l]) => (
            <label key={k} className="check"><input type="radio" name="channel" checked={v.contract_channel === k} onChange={() => set({ contract_channel: k })} /><span>{l}</span></label>
          ))}
          <div className={`notice ${chat ? "warn" : "ok"}`}>{chat ? "14 Tage Widerrufsrecht: Belehrung und Formular kommen als Seite 2 in die Rechnung." : "Kauf vor Ort: kein Widerrufsrecht, Gewährleistung gilt trotzdem."}</div>
          <div className="grid two">
            <div className="field"><label htmlFor="delivery_date">Liefer-/Übergabedatum</label><input id="delivery_date" type="date" required value={v.delivery_date} onChange={(e) => set({ delivery_date: e.target.value })} /></div>
            {v.delivery === "versand" && text("shipping", "Versandkosten (€)", "decimal")}
          </div>
        </fieldset>
        <fieldset><legend>Gewährleistung</legend>
          <label className="check"><input type="checkbox" checked={v.warranty_shortened} onChange={(e) => set({ warranty_shortened: e.target.checked })} /><span>Auf 1 Jahr verkürzt: Der Käufer wurde <strong>vor</strong> der Kaufzusage eigens informiert und hat ausdrücklich zugestimmt.</span></label>
          {!v.warranty_shortened && <p className="hint">Ohne Haken gelten die gesetzlichen 2 Jahre.</p>}
          {v.warranty_shortened && (
            <>
              <div className="field"><label htmlFor="wi">Hinweis gesendet am</label><input id="wi" type="datetime-local" required value={v.warranty_informed_at} onChange={(e) => set({ warranty_informed_at: e.target.value })} /></div>
              <div className="field"><label htmlFor="wa">Zustimmung erhalten am</label><input id="wa" type="datetime-local" required value={v.warranty_agreed_at} onChange={(e) => set({ warranty_agreed_at: e.target.value })} /></div>
              {text("warranty_evidence", "Nachweis *")}
              <p className="hint">Den Chat-Screenshot oder das unterschriebene Blatt danach unter „Gewährleistungsverkürzungen“ ablegen.</p>
            </>
          )}
        </fieldset>
        <div className="field"><label htmlFor="note">Notiz (intern)</label><textarea id="note" value={v.note} onChange={(e) => set({ note: e.target.value })} /></div>
        <button type="submit" className="wide main" disabled={busy || data.next === null || data.missing.length > 0}>{busy ? "Wird erstellt …" : "Rechnung erstellen"}</button>
      </form>
    </>
  );
}
