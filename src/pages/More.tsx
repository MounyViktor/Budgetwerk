import { loadAll } from "../lib/load";
import { isInstalled, isIos, saveFile } from "../lib/device";
import { loadDemo, wipeAll } from "../lib/store";
import { buildFullBackup, restoreFullBackup } from "../lib/fullbackup";
import { BANKS } from "../lib/banks";
import { BankLogo, useAction } from "../ui";
import { useState } from "react";
import { SyncCard } from "../components/SyncCard";
import { disablePush, enablePush, pushState, syncNow, testPush } from "../lib/push";

export function More() {
  const { busy, run } = useAction();
  return (
    <div className="stagger">
      <h1>Mehr</h1>

      <div className="card list menu">
        <a href="#/konten" className="listrow menurow"><span className="row nowrap"><span className="menuicon emoji">🏦</span><span><strong>Konten</strong><br /><span className="muted small">Kontostände, Buchungen, Umbuchen</span></span></span><span className="chev">›</span></a>
        <a href="#/bargeld" className="listrow menurow"><span className="row nowrap"><img className="menuicon" src="./banks/bargeld.png" alt="" /><span><strong>Bargeld</strong><br /><span className="muted small">Geldbeutel und Abhebungen</span></span></span><span className="chev">›</span></a>
        <a href="#/fix" className="listrow menurow"><span className="row nowrap"><span className="menuicon emoji">🔁</span><span><strong>Gehalt & Fixkosten</strong><br /><span className="muted small">Budgetmonat, monatlich und jährlich</span></span></span><span className="chev">›</span></a>
      </div>

      <div className="card">
        <h3>Aktenwerk</h3>
        <p className="muted">Dokumente scannen, Rechnungen schreiben, Verträge und Infos: eine eigene App mit eigener Sicherung.</p>
        {/* Kein direkter Link: In der installierten App würde er in Budgetwerks Speicher aufgehen, nicht im eigenen von Aktenwerk. */}
        <div className="actions"><button className="secondary" disabled={busy} onClick={() => run(async () => {
          await navigator.clipboard.writeText(new URL("./aktenwerk/", window.location.href).href);
          return "Link kopiert. Jetzt in Safari einfügen.";
        })}>Link kopieren</button></div>
        <p className="hint">In Safari öffnen, dort „Zum Home-Bildschirm“ wählen und Aktenwerk danach nur über sein Icon öffnen.</p>
      </div>

      <SyncCard />

      <Reminders />

      <div className="card" id="sicherung">
        <h3>Datensicherung</h3>
        <p className="muted">Eine Datei für alles: Budgetwerk (Konten, Planung, Aufgaben) und Teilewerk (Lager, Verkäufe, Fotos und alte Rechnungen). Alle Daten liegen nur auf diesem Gerät – speichere regelmäßig, am besten in iCloud Drive oder Dropbox.</p>
        <div className="actions">
          <button disabled={busy} onClick={() => run(async () => {
            const b = await buildFullBackup();
            const r = await saveFile(b.file);
            if (r === "cancelled") return undefined;
            await b.done();
            return "Sicherung erstellt (Budgetwerk + Teilewerk).";
          })}>Sicherung speichern</button>
          <label className={`btn secondary${busy ? " disabled" : ""}`}>
            Sicherung einspielen
            <input type="file" accept="application/zip,.zip,application/json,.json" hidden disabled={busy} onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (!f) return;
              if (!window.confirm("Die Budgetwerk-Daten werden durch die Sicherung ersetzt. Teilewerk wird nur eingespielt, wenn es noch leer ist. Fortfahren?")) return;
              void run(() => restoreFullBackup(f));
            }} />
          </label>
        </div>
        <p className="hint">Ältere Sicherungen (Budgetwerk-JSON oder Teilewerk-ZIP) lassen sich weiter einspielen.</p>
      </div>

      <div className="card">
        <h3>Banken</h3>
        <p className="muted">Diese Banken stehen beim Anlegen eines Kontos zur Auswahl.</p>
        <div className="bankrow">
          {BANKS.map((b) => <span key={b.id} className="bankmini"><BankLogo id={b.id} size={40} /><small>{b.name}</small></span>)}
        </div>
      </div>

      {isIos() && !isInstalled() && (
        <div className="card">
          <h3>Auf den Home-Bildschirm</h3>
          <p className="muted">In Safari auf das Teilen-Symbol tippen und „Zum Home-Bildschirm“ wählen. Danach Budgetwerk nur noch über das Icon öffnen – iOS trennt die Daten von Safari und der Home-Bildschirm-App.</p>
        </div>
      )}

      <div className="card">
        <h3>Ausprobieren</h3>
        <div className="actions">
          <button className="secondary" disabled={busy} onClick={() => run(async () => { await loadDemo((await loadAll()).month); return "Beispieldaten hinzugefügt."; })}>Beispieldaten laden</button>
          <button className="danger" disabled={busy} onClick={() => {
            if (!window.confirm("Wirklich alle Konten, Buchungen und Pläne löschen?")) return;
            void run(async () => { await wipeAll(); return "Alles gelöscht."; });
          }}>Alles löschen</button>
        </div>
      </div>

      <p className="onbg small center">Budgetwerk · offline · ohne Bankverbindung<br />Keine Daten verlassen dieses Gerät.</p>
    </div>
  );
}

function Reminders() {
  const { busy, run } = useAction();
  const [state, setState] = useState(pushState);
  const refresh = () => setState(pushState());
  return (
    <div className="card">
      <div className="spread">
        <h3>Erinnerungen</h3>
        {(state === "an" || state === "aus") && (
          <label className="switch" title={state === "an" ? "An" : "Aus"}>
            <input type="checkbox" checked={state === "an"} disabled={busy} onChange={() => run(async () => {
              try {
                if (state === "an") { await disablePush(); return "Erinnerungen aus."; }
                await enablePush(); await syncNow(true); return "Erinnerungen an.";
              } finally { refresh(); }
            })} aria-label="Erinnerungen ein- oder ausschalten" />
            <span />
          </label>
        )}
      </div>
      <p className="muted">Um 8:00 und 14:00 Uhr eine Mitteilung, wenn für heute noch Aufgaben offen sind. Ist nichts offen oder alles erledigt, kommt nichts.</p>
      {state === "an" && (
        <button className="secondary small" disabled={busy} onClick={() => run(async () => { await testPush(); return "Test geschickt – kommt in wenigen Sekunden."; })}>Test-Mitteilung schicken</button>
      )}
      {state === "installieren" && <p className="hint">Auf dem iPhone gehen Mitteilungen nur, wenn Budgetwerk über das Icon auf dem Home-Bildschirm geöffnet ist (ab iOS 16.4).</p>}
      {state === "blockiert" && <p className="hint err">Mitteilungen sind blockiert. Einschalten unter iPhone-Einstellungen → Mitteilungen → Budgetwerk.</p>}
      {state === "nicht-eingerichtet" && <p className="hint">Der Erinnerungs-Server ist noch nicht eingerichtet.</p>}
      {state === "nicht-unterstuetzt" && <p className="hint">Dieser Browser unterstützt keine Mitteilungen.</p>}
      <p className="hint">Gemeldet wird nur die Anzahl offener Aufgaben pro Tag, keine Titel.</p>
    </div>
  );
}
