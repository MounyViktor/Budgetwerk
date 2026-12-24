import { useMemo, useState } from "react";
import { backupStatus, invoiceSum } from "../lib/archive";
import { get } from "../lib/db";
import { saveFile } from "../lib/device";
import { date, dateTime, euro, todayBerlin } from "../lib/format";
import { amountDe, parseEInvoice, type EInvoice } from "../lib/einvoice";
import { jpegsInPdf } from "../lib/scan";
import { allDocs, cancelInvoice, deletePrivateDoc, filterDocs, keepUntil, updateDoc, voidDoc, type DocInput } from "../lib/store";
import { AREA_LABEL, CATEGORIES, category, type Area, type Doc, type StoredFile } from "../lib/types";
import { AreaSwitch, JpegImage, Link, Notice, useAction, useApp, useData } from "../ui";

/** Trennstellen für die langen Ordnernamen, nur in der Anzeige. */
const soft = (s: string) => s.replace(/(Ausgangs|Eingangs|Gewährleistungs)(?=[a-zü])/g, "$1\u00AD");

function DocRow({ d }: { d: Doc }) {
  const c = category(d.area, d.category);
  return (
    <Link to={`/dokument/${d.id}`} className={`listrow docrow${d.voided_at ? " void" : ""}`}>
      <span className="docthumb" aria-hidden="true">{d.thumb ? <JpegImage data={d.thumb} /> : c.icon}</span>
      <span className="grow">
        <strong>{d.title}</strong>
        <span className="muted small block">{date(d.date)} · {c.label}{d.voided_at && " · storniert"}</span>
      </span>
      {d.amount_cents !== null && <strong className="nowrap">{euro(d.amount_cents)}</strong>}
    </Link>
  );
}

export function Library({ folder }: { folder: string | null }) {
  const { area } = useApp();
  const [q, setQ] = useState("");
  const [year, setYear] = useState("");
  const { data } = useData(async () => ({ docs: await allDocs(), backup: await backupStatus() }));
  if (!data) return null;
  const mine = data.docs.filter((d) => d.area === area);
  const cats = CATEGORIES[area];
  const cat = cats.find((c) => c.id === folder);
  const list = filterDocs(mine, { category: cat?.id, q, year });
  const years = [...new Set(mine.map((d) => d.date.slice(0, 4)))].sort().reverse();
  const y = todayBerlin().slice(0, 4);
  const browsing = !cat && !q && !year;
  return (
    <>
      {cat && <p className="back"><Link to="/">‹ Alle Ordner</Link></p>}
      <h1>{cat ? soft(cat.label) : "Aktenwerk"}</h1>
      <Notice />
      {!cat && <AreaSwitch />}
      {data.backup.overdue && <div className="notice warn"><strong>Sicherung fällig.</strong> {data.backup.changes} Änderung(en) liegen nur auf diesem Gerät. <Link to="/mehr">Jetzt sichern</Link></div>}
      <div className="filters">
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Suchen: Name, Nummer, Betrag …" aria-label="Suchen" />
        {years.length > 1 && (
          <select value={year} onChange={(e) => setYear(e.target.value)} aria-label="Jahr"><option value="">Alle Jahre</option>{years.map((x) => <option key={x}>{x}</option>)}</select>
        )}
      </div>
      {browsing && (
        <>
          {area === "geschaeft" && mine.some((d) => d.category === "rechnung_aus") && (
            <div className="card spread"><span className="muted">Rechnungssumme {y}</span><strong>{euro(invoiceSum(mine, y))}</strong></div>
          )}
          <div className="folders">
            {cats.map((c) => {
              const n = mine.filter((d) => d.category === c.id && !d.voided_at).length;
              return <Link key={c.id} to={`/?ordner=${c.id}`} className={`card plain folder${n ? "" : " empty"}`}><span className="ficon" aria-hidden="true">{c.icon}</span><strong>{soft(c.label)}</strong><span className="muted small">{n}</span></Link>;
            })}
          </div>
          {mine.length > 0 && <h2>Zuletzt abgelegt</h2>}
        </>
      )}
      <div className="card list">
        {(browsing ? [...mine].sort((a, b) => b.id - a.id).slice(0, 8) : list).map((d) => <DocRow key={d.id} d={d} />)}
      </div>
      {!browsing && !list.length && <p className="muted">Nichts gefunden.</p>}
      {browsing && !mine.length && (
        <div className="card center">
          <p>Hier ist noch nichts abgelegt.</p>
          <Link to="/scannen" className="btn">Erstes Dokument scannen</Link>
          {area === "geschaeft" && <p className="hint">Rechnungen und Belege aus Teilewerk holst du unter <Link to="/mehr">Mehr → Aus Teilewerk übernehmen</Link>.</p>}
        </div>
      )}
      {cat && <Link to={`/scannen?ordner=${cat.id}`} className="btn wide">In diesen Ordner scannen</Link>}
    </>
  );
}

const amountText = (c: number | null) => (c === null ? "" : (c / 100).toFixed(2).replace(".", ","));

/** Angaben zum Dokument, beim Ablegen und beim Bearbeiten gleich. */
export function DocFields({ value: v, onChange, lockArea }: { value: DocInput; onChange: (v: DocInput) => void; lockArea?: boolean }) {
  const set = (p: Partial<DocInput>) => onChange({ ...v, ...p });
  const isInvoice = v.area === "geschaeft" && v.category === "rechnung_aus";
  return (
    <>
      <div className="seg" role="group" aria-label="Bereich">
        {(Object.keys(AREA_LABEL) as Area[]).map((a) => (
          <button key={a} type="button" className={v.area === a ? "on" : ""} aria-pressed={v.area === a} disabled={lockArea && a !== v.area}
            onClick={() => { if (a !== v.area) set({ area: a, category: CATEGORIES[a].some((c) => c.id === v.category) ? v.category : CATEGORIES[a][0].id }); }}>{AREA_LABEL[a]}</button>
        ))}
      </div>
      <div className="field"><label htmlFor="category">Ordner</label>
        <select id="category" value={v.category} onChange={(e) => set({ category: e.target.value })}>
          {CATEGORIES[v.area].map((c) => <option key={c.id} value={c.id}>{c.icon} {c.label}</option>)}
        </select></div>
      <div className="field"><label htmlFor="partner">{isInvoice ? "Kunde" : "Von / mit wem"}</label>
        <input id="partner" type="text" autoComplete="off" value={v.partner} onChange={(e) => set({ partner: e.target.value })} placeholder="z. B. Laden, Kunde, Versicherung" /></div>
      <div className="grid two">
        <div className="field"><label htmlFor="date">Datum auf dem Dokument</label><input id="date" type="date" required value={v.date} onChange={(e) => set({ date: e.target.value })} /></div>
        <div className="field"><label htmlFor="amount">Betrag (€){isInvoice && " *"}</label><input id="amount" type="text" inputMode="decimal" autoComplete="off" value={v.amount} onChange={(e) => set({ amount: e.target.value })} /></div>
      </div>
      <div className="field"><label htmlFor="number">{isInvoice ? "Rechnungsnummer *" : "Beleg- oder Vertragsnummer"}</label>
        <input id="number" type="text" autoComplete="off" value={v.number} onChange={(e) => set({ number: e.target.value })} /></div>
      <div className="field"><label htmlFor="title">Titel <span className="hint">– leer lassen, dann entsteht er von selbst</span></label>
        <input id="title" type="text" autoComplete="off" value={v.title} onChange={(e) => set({ title: e.target.value })} /></div>
      <div className="field"><label htmlFor="note">Notiz</label><textarea id="note" value={v.note} onChange={(e) => set({ note: e.target.value })} /></div>
    </>
  );
}

export function DocPage({ id }: { id: number }) {
  const { data, reload } = useData(async () => {
    const [doc, file, docs] = await Promise.all([get<Doc>("docs", id), get<StoredFile>("files", id), allDocs()]);
    return { doc, file, cancelledBy: doc?.snapshot && docs.find((x) => x.cancels === doc.number), original: doc?.cancels ? docs.find((x) => x.number === doc.cancels) : undefined };
  }, [id]);
  if (!data) return null;
  if (!data.doc || !data.file) return <><h1>Nicht gefunden</h1><Link to="/">Zurück zu den Akten</Link></>;
  return <DocView key={data.doc.updated_at} doc={data.doc} file={data.file} cancelledBy={data.cancelledBy || undefined} original={data.original} reload={reload} />;
}

/** Lesbare Ansicht der E-Rechnung. Verbindlich bleibt die gespeicherte XML-Datei. */
function EInvoiceCard({ e }: { e: EInvoice }) {
  const money = (s: string) => (s ? `${amountDe(s)} ${!e.currency || e.currency === "EUR" ? "€" : e.currency}` : "");
  const day = (s: string) => (s ? date(s) : "");
  return (
    <div className="card">
      <strong>{e.credit ? "Gutschrift" : "E-Rechnung"} {e.number}</strong>
      <p className="hint">{e.format}, Ansicht aus der Originaldatei</p>
      <table>
        <thead><tr><th>Position</th><th className="num">Menge</th><th className="num">Netto</th></tr></thead>
        <tbody>{e.lines.map((l, i) => <tr key={i}><td>{l.name}</td><td className="num">{l.quantity && Number(l.quantity).toLocaleString("de-DE")}</td><td className="num">{money(l.total)}</td></tr>)}</tbody>
      </table>
      {([["Von", e.seller], ["An", e.buyer], ["Datum", day(e.date)], ["Netto", money(e.net)], ["Umsatzsteuer", money(e.tax)], ["Gesamt", money(e.total)], ["Zu zahlen", money(e.payable)], ["Fällig", day(e.due)], ["IBAN", e.iban], ["Hinweis", e.note]] as const)
        .filter(([, x]) => x).map(([l, x]) => <div key={l} className="listrow"><span className="muted small">{l}</span><span className="right pre">{x}</span></div>)}
    </div>
  );
}

function DocView({ doc: d, file, cancelledBy, original, reload }: { doc: Doc; file: StoredFile; cancelledBy?: Doc; original?: Doc; reload: () => void }) {
  const { go, show } = useApp();
  const { busy, run } = useAction();
  const [edit, setEdit] = useState(false);
  const [reason, setReason] = useState<string | null>(null);
  const [v, setV] = useState<DocInput>({ area: d.area, category: d.category, title: d.title, partner: d.partner, date: d.date, amount: amountText(d.amount_cents), number: d.number, note: d.note });
  const pages = useMemo(() => (d.type === "image/jpeg" ? [new Uint8Array(file.data)] : d.source === "scan" ? jpegsInPdf(file.data) : []), [d.type, d.source, file.data]);
  const [photos, setPhotos] = useState(false);
  const xml = useMemo(() => (d.type === "application/xml" ? parseEInvoice(file.data) : null), [d.type, file.data]);
  const c = category(d.area, d.category);
  const keep = keepUntil(d);
  const isInvoice = d.snapshot?.kind === "rechnung";
  const undo = isInvoice && !cancelledBy;
  return (
    <>
      <p className="back"><Link to={`/?ordner=${d.category}`}>‹ {c.label}</Link></p>
      <h1>{d.title}</h1>
      <Notice />
      {d.voided_at && <div className="notice err">Storniert am {dateTime(d.voided_at)}: {d.void_reason}</div>}
      {cancelledBy && <div className="notice err">Storniert durch <Link to={`/dokument/${cancelledBy.id}`}>{cancelledBy.number}</Link>.</div>}
      <button type="button" className="wide main" onClick={() => void run(async () => {
        const r = await saveFile(new File([file.data], d.file_name, { type: d.type }));
        if (r === "downloaded") show({ ok: `${d.file_name} heruntergeladen.` });
      })}>Öffnen, teilen oder drucken</button>
      {xml && <EInvoiceCard e={xml} />}
      {pages.length > 0 && <div className="pages">{pages.map((p, i) => <JpegImage key={i} data={p} alt={`Seite ${i + 1}`} />)}</div>}
      {!!file.originals?.length && <button type="button" className="secondary wide" aria-expanded={photos} onClick={() => setPhotos(!photos)}>{photos ? "Originalfoto ausblenden" : "Originalfoto ansehen"}</button>}
      {photos && <div className="pages">{file.originals!.map((p, i) => <JpegImage key={i} data={p} alt={`Originalfoto Seite ${i + 1}`} />)}</div>}
      {!edit && (
        <div className="card list">
          {([["Bereich", AREA_LABEL[d.area]], ["Ordner", c.label], ["Von / mit", d.partner], ["Datum", date(d.date)], ["Betrag", d.amount_cents === null ? "" : euro(d.amount_cents)], ["Nummer", d.number],
            ["Aufbewahren mindestens bis", keep ?? ""], ["Notiz", d.note], ["Ablage-Nr.", String(d.id)], ["Abgelegt", dateTime(d.created_at)], ["Lesbar und vollständig", d.checked_at ? `bestätigt ${dateTime(d.checked_at)}` : ""], ["Datei", `${d.file_name} · ${(d.size / 1024).toFixed(0)} KB`]] as const)
            .filter(([, x]) => x).map(([l, x]) => <div key={l} className="listrow"><span className="muted small">{l}</span><span className="right pre">{x}</span></div>)}
          {original && <div className="listrow"><span className="muted small">Storniert Rechnung</span><Link to={`/dokument/${original.id}`}>{original.number}</Link></div>}
        </div>
      )}
      {!edit && !d.voided_at && <button type="button" className="secondary wide" onClick={() => setEdit(true)}>Angaben bearbeiten</button>}
      {edit && (
        <form className="card" onSubmit={(e) => { e.preventDefault(); void run(async () => { await updateDoc(d.id, v); show({ ok: "Gespeichert." }); setEdit(false); reload(); }); }}>
          {d.snapshot
            ? <><p className="hint">Eine erstellte Rechnung ist unveränderbar. Nur die interne Notiz lässt sich ändern.</p>
              <div className="field"><label htmlFor="note">Notiz</label><textarea id="note" value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} /></div></>
            : <DocFields value={v} onChange={setV} lockArea={d.area === "geschaeft"} />}
          <div className="row"><button type="submit" disabled={busy}>Speichern</button><button type="button" className="secondary" onClick={() => setEdit(false)}>Abbrechen</button></div>
        </form>
      )}
      {!edit && d.area === "privat" && (
        <button type="button" className="danger wide" disabled={busy} onClick={() => {
          if (!window.confirm(`„${d.title}“ endgültig löschen?`)) return;
          void run(async () => { await deletePrivateDoc(d.id); go("/", { ok: "Gelöscht." }); });
        }}>Löschen</button>
      )}
      {!edit && d.area === "geschaeft" && !d.voided_at && (undo || !d.snapshot) && (reason === null
        ? <button type="button" className="danger wide" onClick={() => setReason("")}>{undo ? "Rechnung stornieren" : "Dokument stornieren"}</button>
        : (
          <form className="card" onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              if (undo) { const nid = await cancelInvoice(d.id, reason); go(`/dokument/${nid}`, { ok: `Stornorechnung zu ${d.number} erstellt. Bitte an den Kunden geben.` }); }
              else { await voidDoc(d.id, reason); show({ ok: "Storniert. Das Dokument bleibt gespeichert, zählt aber nicht mehr." }); setReason(null); reload(); }
            });
          }}>
            <p className="hint">{undo ? "Es entsteht eine Stornorechnung mit eigener Nummer und Minusbetrag. Das lässt sich nicht zurücknehmen." : "Geschäftliche Dokumente werden nicht gelöscht, sondern als storniert markiert. Das lässt sich nicht zurücknehmen."}</p>
            <div className="field"><label htmlFor="reason">Grund *</label><input id="reason" type="text" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={undo ? "z. B. Widerruf, Ware zurück" : "z. B. doppelt abgelegt"} /></div>
            <div className="row"><button type="submit" className="danger" disabled={busy || !reason.trim()}>Stornieren</button><button type="button" className="secondary" onClick={() => setReason(null)}>Abbrechen</button></div>
          </form>
        ))}
    </>
  );
}
