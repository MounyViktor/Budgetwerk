// Die Rechnung „vom Gehalt“ – überall gleich: Startseite, Planen, Gehalt & Fixkosten.
// Einnahmen (+ weitere) − Fixkosten − Sparen − Kreditkarte − geplante und ungeplante Ausgaben = übrig
import { useState } from "react";
import type { MonthSummary } from "../lib/budget";
import { euro } from "../lib/format";
import { Money, Sheet } from "../ui";

export const FLOW_COLORS = { fix: "#FF6B8B", spend: "#8C6CFF", save: "#3EF0B1", free: "#FFC857", card: "#4AA8FF", unplanned: "#FF9F43" };

export function salaryParts(s: MonthSummary) {
  return [
    { key: "fix", label: "Fixkosten", value: s.fixed, color: FLOW_COLORS.fix },
    { key: "save", label: "Sparen", value: s.plannedSave, color: FLOW_COLORS.save },
    { key: "card", label: "Kreditkarte", value: s.cardCarry, color: FLOW_COLORS.card },
    { key: "spend", label: "Geplante Ausgaben vom Konto", value: s.plannedSpend, color: FLOW_COLORS.spend },
    { key: "unplanned", label: "Ungeplante Ausgaben", value: s.unplanned, color: FLOW_COLORS.unplanned },
  ].filter((p) => (p.key !== "card" && p.key !== "unplanned") || p.value > 0); // nichts offen: Zeile weglassen
}

const DETAIL_TITLE: Record<string, string> = {
  income: "Einnahmen", extra: "Weitere Einnahmen", fix: "Fixkosten", save: "Sparen",
  card: "Kreditkarte", spend: "Geplante Ausgaben vom Konto", unplanned: "Ungeplante Ausgaben",
};
const DETAIL_HINT: Record<string, string> = {
  extra: "Alles, was diesen Monat auf Konto oder Bargeld reingekommen ist, auch Startguthaben. Als „weitere Einnahmen“ zählt, was über das geplante Gehalt hinausgeht.",
  fix: "Fixkosten, die über die Kreditkarte laufen, stehen bei der Kreditkarte – sie gehen erst mit der Kartenabrechnung vom Konto.",
  spend: "Jeder Posten zählt mit dem Geplanten – oder mit mehr, wenn schon mehr ausgegeben wurde. Per Karte geplante Posten zählen erst im Folgemonat.",
  unplanned: "Ausgaben ohne Planposten vom Konto oder Bargeld. Kartenausgaben stehen bei der Kreditkarte.",
  card: "Was diesen Monat an die Karte gezahlt wurde (Kartenausgleich, auch per Umbuchung). Solange noch nichts gezahlt ist: das Minus vom Monatsanfang. Kartenausgaben dieses Monats kommen erst im nächsten Monat dran.",
};

export function SalaryFlow({ s, compact }: { s: MonthSummary; prevLabel?: string; compact?: boolean }) {
  const parts = salaryParts(s);
  const [open, setOpen] = useState<string | null>(null);
  const rows = open ? s.details[open] ?? [] : [];
  const total = open === "extra" ? s.extraIncome : rows.reduce((a, r) => a + r.cents, 0);
  const Row = ({ k, className, children }: { k: string; className: string; children: React.ReactNode }) => (
    <button type="button" className={`sfrow sfbtn ${className}`} onClick={() => setOpen(k)} aria-label={`${DETAIL_TITLE[k]} einzeln ansehen`}>{children}</button>
  );
  return (
    <div className={`salaryflow${compact ? " compact" : ""}`}>
      <Row k="income" className="income"><span>Einnahmen</span><b className="pos"><Money cents={s.income} /> <i className="sfchev">›</i></b></Row>
      {s.extraIncome > 0 && <Row k="extra" className="income"><span>+ Weitere Einnahmen</span><b className="pos"><Money cents={s.extraIncome} /> <i className="sfchev">›</i></b></Row>}
      {parts.map((p) => (
        <Row key={p.key} k={p.key} className="">
          <span><i style={{ background: p.color }} />− {p.label}</span>
          <b>{euro(p.value)} <i className="sfchev">›</i></b>
        </Row>
      ))}
      {s.fixedYearlyShare > 0 && <div className="sfrow sub"><span>Fixkosten inkl. {euro(s.fixedYearlyShare)} Rücklage für jährliche</span></div>}
      <div className="sfbar" aria-hidden="true">
        {parts.map((p) => <span key={p.key} style={{ flex: Math.max(0, p.value), background: p.color }} />)}
        <span style={{ flex: Math.max(0, s.rest), background: "#3A3A3A" }} />
      </div>
      <div className="sfrow total"><span>= Übrig</span><b className={s.rest < 0 ? "neg" : "pos"}><Money cents={s.rest} /></b></div>
      <Sheet open={open !== null} onClose={() => setOpen(null)} title={open ? DETAIL_TITLE[open] : ""}>
        {open && DETAIL_HINT[open] && <p className="hint">{DETAIL_HINT[open]}</p>}
        {rows.length === 0 && <p className="muted">Nichts in diesem Monat.</p>}
        {rows.length > 0 && (
          <div className="list sflist">
            {rows.map((r, i) => (
              <div key={i} className="listrow">
                <span><strong>{r.label}</strong>{r.sub && <span className="muted small block">{r.sub}</span>}</span>
                <b className={r.cents < 0 ? "neg" : ""} style={{ whiteSpace: "nowrap" }}>{euro(r.cents)}</b>
              </div>
            ))}
          </div>
        )}
        <div className="spread sftotal"><strong>{open === "extra" ? "Davon zählt (über dem Gehalt)" : "Zusammen"}</strong><strong>{euro(total)}</strong></div>
      </Sheet>
    </div>
  );
}
