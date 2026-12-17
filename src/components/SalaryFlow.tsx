// Die Rechnung „vom Gehalt“ – überall gleich: Startseite, Planen, Gehalt & Fixkosten.
// Einnahmen (+ weitere) − Fixkosten − Sparen − Kreditkarte − geplante und ungeplante Ausgaben = übrig
import type { MonthSummary } from "../lib/budget";
import { euro } from "../lib/format";
import { Money } from "../ui";

export const FLOW_COLORS = { fix: "#FF6B8B", spend: "#8C6CFF", save: "#3EF0B1", free: "#FFC857", card: "#4AA8FF", unplanned: "#FF9F43" };

export function salaryParts(s: MonthSummary) {
  return [
    { key: "fix", label: "Fixkosten", value: s.fixed, color: FLOW_COLORS.fix },
    { key: "save", label: "Sparen", value: s.plannedSave, color: FLOW_COLORS.save },
    { key: "card", label: "Kreditkarte (offenes Minus)", value: s.cardCarry, color: FLOW_COLORS.card },
    { key: "spend", label: "Geplante Ausgaben vom Konto", value: s.plannedSpend, color: FLOW_COLORS.spend },
    { key: "unplanned", label: "Ungeplante Ausgaben", value: s.unplanned, color: FLOW_COLORS.unplanned },
  ].filter((p) => (p.key !== "card" && p.key !== "unplanned") || p.value > 0); // nichts offen: Zeile weglassen
}

export function SalaryFlow({ s, prevLabel, compact }: { s: MonthSummary; prevLabel?: string; compact?: boolean }) {
  const parts = salaryParts(s);
  return (
    <div className={`salaryflow${compact ? " compact" : ""}`}>
      <div className="sfrow income"><span>Einnahmen</span><b className="pos"><Money cents={s.income} /></b></div>
      {s.extraIncome > 0 && <div className="sfrow income"><span>+ Weitere Einnahmen</span><b className="pos"><Money cents={s.extraIncome} /></b></div>}
      {parts.map((p) => (
        <div key={p.key} className="sfrow">
          <span><i style={{ background: p.color }} />− {p.label}</span>
          <b>{euro(p.value)}</b>
        </div>
      ))}
      {s.fixedYearlyShare > 0 && <div className="sfrow sub"><span>Fixkosten inkl. {euro(s.fixedYearlyShare)} Rücklage für jährliche</span></div>}
      <div className="sfbar" aria-hidden="true">
        {parts.map((p) => <span key={p.key} style={{ flex: Math.max(0, p.value), background: p.color }} />)}
        <span style={{ flex: Math.max(0, s.rest), background: "#3A3A3A" }} />
      </div>
      <div className="sfrow total"><span>= Übrig</span><b className={s.rest < 0 ? "neg" : "pos"}><Money cents={s.rest} /></b></div>
    </div>
  );
}
