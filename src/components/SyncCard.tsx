// Karte unter „Mehr“: PC und Handy über Dropbox abgleichen.
import { useEffect, useState } from "react";
import { connect, disconnectSync, getSyncStatus, onSyncStatus, PART_LABEL, resolveConflict, startAuth, syncNow, type SyncStatus } from "../lib/sync";
import { useAction } from "../ui";

const time = (iso: string) => new Date(iso).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

export function useSyncStatus(): SyncStatus {
  const [s, setS] = useState(getSyncStatus());
  useEffect(() => onSyncStatus((x) => setS(x)), []);
  return s;
}

export function SyncCard() {
  const s = useSyncStatus();
  const { busy, run } = useAction();
  const [code, setCode] = useState("");
  const [opened, setOpened] = useState(false);
  const working = busy || s.busy;

  return (
    <div className="card" id="abgleich">
      <h3>PC und Handy abgleichen</h3>
      {!s.connected ? (
        <>
          <p className="muted">Über deine Dropbox haben PC und Handy dieselben Daten – Budgetwerk und Teilewerk. Die App schreibt nur in ihren eigenen Ordner <b>Dropbox/Apps/…</b> und sieht deine anderen Dateien nicht.</p>
          <p className="hint">Verbinde zuerst das Gerät mit dem vollständigsten Stand (meist das Handy), danach das andere.</p>
          <div className="actions">
            <button disabled={working} onClick={() => run(async () => {
              const url = await startAuth();
              window.open(url, "_blank", "noopener");
              setOpened(true);
              return undefined;
            })}>1. Bei Dropbox anmelden</button>
          </div>
          {opened && <p className="hint">Melde dich im neuen Fenster an und tippe auf „Zulassen“. Dropbox zeigt dir dann einen Code – den kopierst du hier hinein.</p>}
          <form className="row" style={{ marginTop: 10 }} onSubmit={(e) => {
            e.preventDefault();
            if (!code.trim()) return;
            void run(async () => { await connect(code); setCode(""); return "Mit Dropbox verbunden."; });
          }}>
            <input type="text" value={code} onChange={(e) => setCode(e.target.value)} placeholder="2. Code von Dropbox einfügen" autoComplete="off" style={{ flex: 1, minWidth: 0 }} />
            <button type="submit" className="secondary" disabled={working || !code.trim()}>Verbinden</button>
          </form>
        </>
      ) : (
        <>
          <p className="muted">
            {s.busy ? "Gleiche ab …" : s.lastAt ? `Mit Dropbox verbunden · zuletzt abgeglichen ${time(s.lastAt)}` : "Mit Dropbox verbunden."}
            {" "}Budgetwerk und Teilewerk liegen zusammen in einer Datei (budgetwerk-teilewerk.zip). Änderungen gehen automatisch an das andere Gerät, sobald es online ist.
          </p>
          {s.error && <div className="notice warn">{s.error}</div>}
          {s.conflicts.length > 0 && (
            <div className="notice warn">
              <p style={{ margin: "0 0 8px" }}>
                <b>{s.conflicts.map((p) => PART_LABEL[p]).join(" und ")}</b> wurde auf diesem und einem anderen Gerät geändert. Welcher Stand soll gelten?
                Der andere Stand wird überschrieben. Rechnungen in Teilewerk werden nie überschrieben – fehlt eine, bricht die App ab.
              </p>
              <div className="actions">
                <button disabled={working} onClick={() => run(() => resolveConflict("remote"))}>Stand aus Dropbox übernehmen</button>
                <button className="secondary" disabled={working} onClick={() => {
                  if (!window.confirm("Den Stand in Dropbox durch den Stand dieses Geräts ersetzen? Änderungen vom anderen Gerät gehen dann verloren.")) return;
                  void run(() => resolveConflict("local"));
                }}>Stand dieses Geräts behalten</button>
              </div>
            </div>
          )}
          <div className="actions">
            <button disabled={working} onClick={() => run(async () => { await syncNow(); const e = getSyncStatus().error; if (e) throw new Error(e); return "Abgeglichen."; })}>Jetzt abgleichen</button>
            <button className="secondary" disabled={working} onClick={() => {
              if (!window.confirm("Dieses Gerät von Dropbox trennen? Die Daten hier und in Dropbox bleiben erhalten.")) return;
              void run(async () => { await disconnectSync(); return "Von Dropbox getrennt."; });
            }}>Trennen</button>
          </div>
        </>
      )}
    </div>
  );
}
