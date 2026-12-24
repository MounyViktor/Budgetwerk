import { useState, useSyncExternalStore, type FormEvent } from "react";
import { backupStatus, buildBackup, buildYearExport, checkReport, importTeilewerk, markBackupDone, restoreBackup, verify, type Check } from "../lib/archive";
import { cloudStatus, connectCloud, disconnectCloud, listCloudBackups, onCloud, restoreFromCloud, setWithPrivate, startAuth, syncCloud, type CloudBackup } from "../lib/cloud";
import { isInstalled, saveFile, storageInfo } from "../lib/device";
import { dateTime, todayBerlin } from "../lib/format";
import { allDocs, loadSettings, nextNumber, saveSettings } from "../lib/store";
import type { Settings } from "../lib/types";
import { verfahrensdokumentation } from "../lib/verfahren";
import { CopyButton, Link, Notice, useAction, useApp, useData } from "../ui";

function ZipButton({ label, busy, onFile }: { label: string; busy: boolean; onFile: (f: File) => void }) {
  return <label className={`btn secondary wide${busy ? " disabled" : ""}`}>{label}
    <input type="file" accept=".zip,application/zip" hidden disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onFile(f); }} /></label>;
}

function CloudCard({ empty, reload }: { empty: boolean; reload: () => void }) {
  const s = useSyncExternalStore(onCloud, cloudStatus);
  const { show } = useApp();
  const { busy, run } = useAction();
  const [url, setUrl] = useState<string>();
  const [code, setCode] = useState("");
  const [priv, setPriv] = useState(true);
  const [found, setFound] = useState<CloudBackup[] | null>(null);
  const working = busy || s.busy;
  if (!s.connected) {
    return (
      <div className="card">
        <p>Jedes Dokument wird automatisch als eigene Datei in deine Dropbox kopiert, sobald Internet da ist. Die App sieht dort nur ihren eigenen Ordner unter <strong>Apps</strong>.</p>
        <label className="check"><input type="checkbox" checked={priv} onChange={(e) => setPriv(e.target.checked)} /><span>Auch private Dokumente kopieren (z. B. Ausweise, Gesundheit)</span></label>
        {!url
          ? <button type="button" className="wide" disabled={busy} onClick={() => void run(async () => setUrl(await startAuth()))}>Mit Dropbox verbinden</button>
          : (
            <>
              <p className="hint">Anmelden, „Zulassen“ tippen, den Code kopieren und hier einfügen.</p>
              <a className="btn wide" href={url} target="_blank" rel="noopener noreferrer">1. Bei Dropbox anmelden</a>
              <form className="row nowrap" style={{ marginTop: 10 }} onSubmit={(e) => { e.preventDefault(); void run(async () => { await connectCloud(code, priv); setCode(""); setUrl(undefined); show({ ok: "Mit Dropbox verbunden." }); reload(); }); }}>
                <input type="text" value={code} onChange={(e) => setCode(e.target.value)} aria-label="Code von Dropbox" placeholder="2. Code einfügen" autoComplete="off" />
                <button type="submit" disabled={busy || !code.trim()}>Verbinden</button>
              </form>
            </>
          )}
      </div>
    );
  }
  return (
    <div className="card">
      <p><strong>{s.busy ? `Überträgt … ${s.progress}` : s.error ? "Noch nicht alles kopiert" : "Verbunden"}</strong>{s.lastAt && <span className="muted"> · zuletzt {dateTime(s.lastAt)}</span>}</p>
      {s.error && <div className="notice warn">{s.error}</div>}
      {s.folder && <p className="hint">Ordner in Dropbox unter Apps: {s.folder.slice(1)}. Geschäftliche Dateien löscht oder überschreibt die App dort nie. Bitte dort nichts umbenennen.</p>}
      <label className="check"><input type="checkbox" checked={s.withPrivate} disabled={working} onChange={(e) => {
        const on = e.target.checked;
        if (!on && !window.confirm("Private Dokumente nicht mehr kopieren? Die Kopien der privaten Dokumente in Dropbox werden gelöscht, hier bleiben sie.")) return;
        void run(async () => { await setWithPrivate(on); reload(); });
      }} /><span>Auch private Dokumente kopieren</span></label>
      <div className="row">
        <button type="button" className="secondary small" disabled={working} onClick={() => void run(async () => { await syncCloud(); reload(); })}>Jetzt kopieren</button>
        {empty && <button type="button" className="secondary small" disabled={working} onClick={() => void run(async () => setFound(await listCloudBackups()))}>Aus Dropbox wiederherstellen</button>}
        <button type="button" className="danger small" disabled={working} onClick={() => { if (window.confirm("Von Dropbox trennen? Die Dateien hier und in Dropbox bleiben erhalten.")) void run(disconnectCloud); }}>Trennen</button>
      </div>
      {empty && found?.length === 0 && <p className="muted">In Dropbox liegt noch keine Aktenwerk-Ablage.</p>}
      {empty && found?.map((b) => (
        <div key={b.folder} className="listrow"><span>{dateTime(b.at)}<span className="muted small block">{b.docs} Dokumente</span></span>
          <button type="button" className="small" disabled={working} onClick={() => void run(async () => { const n = await restoreFromCloud(b); show({ ok: `${n} Dokument(e) wiederhergestellt.` }); reload(); })}>Holen</button></div>
      ))}
    </div>
  );
}

export function More() {
  const { show } = useApp();
  const { busy, run } = useAction();
  const [built, setBuilt] = useState<Awaited<ReturnType<typeof buildBackup>> | null>(null);
  const { data, reload } = useData(async () => ({ status: await backupStatus(), storage: await storageInfo(), count: (await allDocs()).length }));
  return (
    <>
      <h1>Mehr</h1>
      <Notice />
      <h2>Dropbox</h2>
      <CloudCard empty={data?.count === 0} reload={reload} />
      <h2>Sicherung als Datei</h2>
      <div className="card">
        <p>Deine Dokumente liegen auf diesem Gerät. Wird die App gelöscht, sind sie dort weg. Sichere zusätzlich zur Dropbox ab und zu auch in iCloud Drive.</p>
        <p className="muted">Letzte Sicherung: {data?.status.lastAt ? dateTime(data.status.lastAt) : "noch keine"} · Änderungen seitdem: {data?.status.changes ?? "–"}</p>
        {!built
          ? <button type="button" className="wide" disabled={busy} onClick={() => void run(async () => setBuilt(await buildBackup()))}>{busy ? "Moment …" : "Sicherung erstellen"}</button>
          : <button type="button" className="wide" disabled={busy} onClick={() => void run(async () => {
            if (await saveFile(built.file) === "cancelled") return;
            await markBackupDone(built.auditId);
            setBuilt(null);
            show({ ok: "Sicherung weitergegeben. Prüfe in der Dateien-App, ob sie angekommen ist." });
            reload();
          })}>Jetzt speichern ({built.docs} Dokumente, {(built.file.size / 1048576).toFixed(1)} MB)</button>}
        {data?.count === 0 && <div style={{ marginTop: 8 }}><ZipButton label="Sicherung einspielen" busy={busy} onFile={(f) => void run(async () => {
          const n = await restoreBackup(await f.arrayBuffer());
          show({ ok: `${n} Dokument(e) eingespielt.` }); reload();
        })} /></div>}
      </div>
      <h2>Aus Teilewerk übernehmen</h2>
      <div className="card">
        <p className="hint">Holt Rechnungen, Belege, Verträge, Info-Angaben und die Rechnungsnummer. In Budgetwerk unter Teilewerk → Mehr → Alte Rechnungen und Belege die Umzugsdatei erstellen, in Dateien sichern und hier auswählen. Nichts wird doppelt übernommen, in Teilewerk bleibt alles erhalten.</p>
        <ZipButton label={busy ? "Moment …" : "Umzugsdatei auswählen"} busy={busy} onFile={(f) => void run(async () => {
          const r = await importTeilewerk(await f.arrayBuffer());
          show({ ok: [`${r.added} Dokument(e) übernommen`, r.skipped && `${r.skipped} waren schon da`, r.settings && "Einstellungen und Info übernommen", r.withoutFile && `${r.withoutFile} Einträge ohne Beleg stehen nur in der Datei „Teilewerk-Daten und Protokoll“`,
            r.conflicts.length && `Nicht übernommen, weil die Nummer schon vergeben ist: ${r.conflicts.join(", ")}`].filter(Boolean).join(". ") + "." });
          reload();
        })} />
      </div>
      <h2>App</h2>
      <div className="card list">
        <Link to="/einstellungen" className="listrow"><span>Einstellungen (Rechnung und Info)</span><span aria-hidden="true">›</span></Link>
        <Link to="/archiv" className="listrow"><span>Archiv und Prüfung (GoBD)</span><span aria-hidden="true">›</span></Link>
      </div>
      <p className="hint">Installiert: {isInstalled() ? "ja" : "nein, läuft im Browser"} · Dauerhafter Speicher: {data?.storage.persisted ? "bestätigt" : "nicht bestätigt"} · Belegt: {data?.storage.usedMb ?? "?"} MB</p>
    </>
  );
}

export function ArchivePage() {
  const { busy, run } = useAction();
  const [check, setCheck] = useState<Check | null>(null);
  const [year, setYear] = useState(todayBerlin().slice(0, 4));
  const [exp, setExp] = useState<{ file: File; count: number } | null>(null);
  const { data: doku } = useData(async () => verfahrensdokumentation(await loadSettings()));
  const { data: years } = useData(async () => [...new Set([todayBerlin().slice(0, 4), ...(await allDocs()).filter((d) => d.area === "geschaeft").map((d) => d.date.slice(0, 4))])].sort().reverse());
  return (
    <>
      <p className="back"><Link to="/mehr">‹ Mehr</Link></p>
      <h1>Archiv und Prüfung</h1>
      <Notice />
      <div className="card">
        <p>Geschäftliche Dokumente bekommen beim Ablegen eine Prüfsumme und lassen sich in der App weder löschen noch ersetzen. Jede Änderung steht im Protokoll, dessen Einträge miteinander verkettet sind.</p>
        <button type="button" className="wide" disabled={busy} onClick={() => void run(async () => setCheck(await verify()))}>{busy ? "Moment …" : "Jetzt prüfen"}</button>
        {check && (
          <div className={`notice ${check.ok ? "ok" : "err"}`} style={{ marginTop: 12 }}>
            <strong>{check.ok ? "Alles in Ordnung" : "Probleme gefunden"}</strong> · {check.docs} Dokumente, {check.entries} Protokolleinträge
            {check.problems.map((p) => <div key={p}>– {p}</div>)}
            {check.lastHash && <p className="hint">Kontrollwert: {check.lastHash.slice(0, 16)}… <CopyButton text={checkReport(check)} label="Bericht kopieren" /></p>}
          </div>
        )}
      </div>
      <h2>Verfahrensdokumentation</h2>
      <div className="card">
        <p>Vorlage mit dem Ablauf für ersetzendes Scannen. Kopiere sie zum Beispiel in Notizen, Pages oder Word, fülle die Stellen in eckigen Klammern aus und lege sie als PDF im Ordner „Sonstiges“ ab.</p>
        {doku && <CopyButton text={doku} label="Vorlage kopieren" />}
      </div>
      <h2>Jahres-Export</h2>
      <div className="card">
        <p className="hint">ZIP mit allen geschäftlichen Dokumenten, Liste (CSV), Protokoll, Prüfsummen und der leeren Vorlage der Verfahrensdokumentation. Für Steuerberater oder Finanzamt. Private Dokumente sind nicht dabei.</p>
        <div className="field"><select value={year} aria-label="Jahr" onChange={(e) => { setYear(e.target.value); setExp(null); }}>{years?.map((y) => <option key={y}>{y}</option>)}</select></div>
        {!exp ? <button type="button" className="wide" disabled={busy} onClick={() => void run(async () => setExp(await buildYearExport(year)))}>Export erstellen</button>
          : <button type="button" className="wide" disabled={busy} onClick={() => void run(async () => { await saveFile(exp.file); })}>Jetzt speichern ({exp.count} Dokumente)</button>}
      </div>
      <p className="hint">Der Schutz wirkt innerhalb der App. Wer die App oder ihre Daten löscht, umgeht ihn. Ob das für dich ausreicht, klärst du am besten mit einem Steuerberater. </p>
    </>
  );
}

type Field = { key: keyof Settings; label: string; hint?: string; type?: string; mode?: "tel" | "numeric" | "email" | "url" };
const FIELDS: Field[] = [
  { key: "owner_name", label: "Name Inhaber *" }, { key: "business_name", label: "Firmen-/Geschäftsbezeichnung" }, { key: "street", label: "Straße, Nr. *" },
  { key: "zip", label: "PLZ *", mode: "numeric" }, { key: "city", label: "Ort *" }, { key: "phone", label: "Telefon", mode: "tel" }, { key: "email", label: "E-Mail", mode: "email" },
  { key: "tax_number", label: "Steuernummer" }, { key: "bank_name", label: "Bank" }, { key: "iban", label: "IBAN" }, { key: "bic", label: "BIC" }, { key: "paypal", label: "PayPal-Adresse", mode: "email" },
  { key: "invoice_prefix", label: "Präfix Rechnungsnummer", hint: "VS + Jahr + Monat + laufende Nummer" },
];
const INFO_FIELDS: Field[] = [
  { key: "website", label: "Website", mode: "url" }, { key: "tax_office", label: "Finanzamt" }, { key: "vat_status", label: "Umsatzsteuer", hint: "z. B. „Kleinunternehmer (§ 19 UStG)“" },
  { key: "vat_id", label: "USt-IdNr." }, { key: "econ_id", label: "Wirtschafts-Identifikationsnummer (W-IdNr.)" }, { key: "tax_id", label: "Steuer-ID (persönlich)", mode: "numeric" },
  { key: "business_start", label: "Gewerbe angemeldet seit", type: "date" }, { key: "trade_office", label: "Gewerbeamt" }, { key: "trade_ref", label: "Aktenzeichen Gewerbeanmeldung" },
  { key: "lucid_number", label: "LUCID-Registrierungsnummer", hint: "oder „nicht erforderlich“" },
];

export function SettingsPage({ back }: { back: string }) {
  const { go } = useApp();
  const { busy, run } = useAction();
  const { data } = useData(async () => ({ s: await loadSettings(), next: await nextNumber() }));
  if (!data) return null;
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const next = { ...data.s } as Settings;
    for (const f of [...FIELDS, ...INFO_FIELDS]) (next as unknown as Record<string, string>)[f.key] = String(fd.get(f.key) ?? "").trim();
    void run(async () => { await saveSettings(next, String(fd.get("next") ?? "")); go(back, { ok: "Gespeichert. Gilt für neue Rechnungen, bestehende bleiben unverändert." }); });
  };
  const row = (f: Field) => (
    <div className="field" key={f.key}><label htmlFor={f.key}>{f.label}{f.hint && <span className="hint"> – {f.hint}</span>}</label>
      <input id={f.key} name={f.key} type={f.type ?? "text"} inputMode={f.mode} defaultValue={(data.s[f.key] as string | undefined) ?? ""} /></div>
  );
  return (
    <>
      <p className="back"><Link to={back}>‹ {back === "/info" ? "Info" : "Mehr"}</Link></p>
      <h1>Einstellungen</h1>
      <Notice />
      <form className="card" onSubmit={submit}>
        <p className="hint">Diese Angaben stehen auf Rechnungen und Vorlagen.</p>
        {FIELDS.map(row)}
        <div className="field"><label htmlFor="next">Nächste laufende Rechnungsnummer <span className="hint">– z. B. 8 für …00008. Prüfe deine letzte Rechnung!</span></label>
          <input id="next" name="next" type="text" inputMode="numeric" defaultValue={data.next ?? ""} /></div>
        <h2>Nur für den Info-Bereich</h2>
        <p className="hint">Zum Nachschlagen und Kopieren, erscheint nicht auf Rechnungen.</p>
        {INFO_FIELDS.map(row)}
        <button type="submit" className="wide" disabled={busy}>Speichern</button>
      </form>
    </>
  );
}
