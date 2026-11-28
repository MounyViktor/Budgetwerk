import { useState } from "react";
import { PlanForm, SpendForm, useSaveNow } from "../components/Forms";
import { cardDue, groupSums, isCardItem, monthSummary, outlook, periodOf, type Outlook } from "../lib/budget";
import { addMonths, dateLabel, euro, monthLabel } from "../lib/format";
import { loadAll } from "../lib/load";
import { copyPlan, deleteBooking, deletePlanItem, saveGroupName, settleCard, undoSaving } from "../lib/store";
import type { Booking, PlanItem } from "../lib/types";
import { Bar, BankLogo, Empty, Link, Money, Sheet, useAction, useData, useSheetClose } from "../ui";
import { COLORS } from "./Home";

type SheetState = { kind: "form"; type: PlanItem["type"]; item?: PlanItem } | { kind: "spend"; item: PlanItem } | { kind: "group"; emoji: string; name: string } | null;

export function PlanPage() {
  const data = useData(loadAll);
  const [picked, setMonth] = useState<string | null>(null);
  const [dir, setDir] = useState<"l" | "r">("r");
  const [sheet, setSheet] = useState<SheetState>(null);
  const { busy, run } = useAction();
  const saveNow = useSaveNow();
  if (!data) return null;
  const { accounts, recurring, plan, bookings, payday, groups } = data;
  const month = picked ?? data.month;
  const period = periodOf(month, payday);
  const s = monthSummary(recurring, plan, bookings, month, accounts);
  const prevLabel = monthLabel(addMonths(month, -1)).split(" ")[0];
  const nextLabel = monthLabel(addMonths(month, 1)).split(" ")[0];
  const carryItems = plan.filter((p) => p.month === addMonths(month, -1) && isCardItem(p, accounts));
  const items = plan.filter((p) => p.month === month);
  const saves = items.filter((p) => p.type === "sparen");
  const spends = items.filter((p) => p.type === "ausgabe");
  const acc = (id: number | null) => accounts.find((a) => a.id === id);
  const view = outlook({ accounts, recurring, plan, bookings, month, payday, startDate: data.settings.start_date ?? null, done: data.done });
  const gsums = groupSums(plan, bookings, month, groups).filter((g) => g.name || g.items > 1);
  const cards = accounts.filter((a) => a.kind === "kredit");
  /** Was zu einem Posten per Kreditkarte bezahlt wurde */
  const viaCard = (id: number) => bookings.filter((b) => b.plan_id === id && b.kind === "plan" && acc(b.account_id)?.kind === "kredit").reduce((a, b) => a - b.amount_cents, 0);
  const usedEmojis = [...new Set(plan.filter((p) => p.type === "ausgabe").map((p) => p.emoji))];
  const shift = (n: number) => { setDir(n > 0 ? "r" : "l"); setMonth(addMonths(month, n)); };

  if (!accounts.length) {
    return <div className="stagger"><h1>Planen</h1><Empty icon="🏦" title="Zuerst ein Konto anlegen"><Link to="/konten">Zu den Konten</Link></Empty></div>;
  }

  return (
    <div className="stagger">
      <h1>Planen</h1>
      <div className="monthnav">
        <button className="ghost" onClick={() => shift(-1)} aria-label="Vormonat">‹</button>
        <strong key={month} className={`slide-${dir}`}>{monthLabel(month)}<small>{dateLabel(period.start)} – {dateLabel(period.end)}</small></strong>
        <button className="ghost" onClick={() => shift(1)} aria-label="Nächster Monat">›</button>
      </div>

      <div className="card planhero" key={`hero-${month}`}>
        <div className="spread">
          <div><div className="muted small">Frei verfügbar{s.fixedYearlyShare > 0 ? "*" : ""}</div><div className="stat"><Money cents={s.free} /></div></div>
          <div className="right"><div className="muted small">Noch unverplant</div><div className={`stat ${s.rest < 0 ? "neg" : "pos"}`}><Money cents={s.rest} /></div></div>
        </div>
        <div className="stack" aria-hidden="true">
          <span style={{ flex: Math.max(0, s.plannedSpend), background: COLORS.spend }} />
          <span style={{ flex: Math.max(0, s.plannedSave), background: COLORS.save }} />
          <span style={{ flex: Math.max(0, s.cardCarry), background: COLORS.card }} />
          <span style={{ flex: Math.max(0, s.rest), background: "rgba(6,20,50,.12)" }} />
        </div>
        <div className="row legend-inline small">
          <span><i style={{ background: COLORS.spend }} />Ausgaben {euro(s.plannedSpend)}</span>
          <span><i style={{ background: COLORS.save }} />Sparen {euro(s.plannedSave)}</span>
          {s.cardCarry > 0 && <span><i style={{ background: COLORS.card }} />Kreditkarte aus {prevLabel} {euro(s.cardCarry)}</span>}
        </div>
        {s.cardDeferred > 0 && <p className="hint">💳 {euro(s.cardDeferred)} per Kreditkarte geplant – zählt erst im {nextLabel}.</p>}
        {s.fixedYearlyShare > 0 && <p className="hint">* nach {euro(s.fixedYearlyShare)} Rücklage für jährliche Fixkosten</p>}
        {s.free <= 0 && <p className="hint">Trag unter <Link to="/fix">Fix</Link> dein Gehalt und deine Fixkosten ein, dann siehst du hier, wie viel frei ist.</p>}
        {s.rest < 0 && <p className="hint err">Überplant um {euro(-s.rest)}.</p>}
      </div>

      {!items.length && (
        <div className="card empty">
          <div className="empty-ico" aria-hidden="true">🗓️</div>
          <strong>Noch nichts geplant für {monthLabel(month)}</strong>
          <div className="actions" style={{ width: "100%", marginTop: 10 }}>
            <button onClick={() => setSheet({ kind: "form", type: "ausgabe" })}>＋ Ausgabe planen</button>
            <button className="secondary" disabled={busy} onClick={() => run(async () => { const n = await copyPlan(addMonths(month, -1), month); return `${n} Posten aus dem Vormonat übernommen.`; })}>Vormonat übernehmen</button>
          </div>
        </div>
      )}

      <div className="spread"><h2>Sparen</h2><button className="small onbgbtn" onClick={() => setSheet({ kind: "form", type: "sparen" })}>＋ Sparrate</button></div>
      {!saves.length && <Empty icon="🐷" title="Noch keine Sparrate">Lege fest, wie viel diesen Monat aufs Sparkonto geht.</Empty>}
      {saves.map((p, i) => {
        const to = acc(p.target_account_id);
        const from = acc(p.account_id);
        return (
          <div key={p.id} className={`card planitem save${p.done ? " done" : ""}`} style={{ animationDelay: `${i * 60}ms` }}>
            <button type="button" className="rowbtn" onClick={() => setSheet({ kind: "form", type: "sparen", item: p })}>
              <span className="emoji">{p.emoji}</span>
              <span className="grow"><strong>{p.name}</strong><br /><span className="muted small">{from ? `${from.name} → ` : ""}{to?.name ?? "Sparkonto fehlt"}</span></span>
              <b>{euro(p.amount_cents)}</b>
            </button>
            <div className="spread">
              {to && <span className="row nowrap small muted"><BankLogo id={to.bank} size={22} /> {euro(to.balance_cents)}{to.goal_cents ? ` von ${euro(to.goal_cents)}` : ""}</span>}
              {p.done
                ? <span className="row nowrap"><span className="badge ok">✓ umgebucht</span>
                    <button className="small ghost undo" disabled={busy} onClick={() => {
                      if (!window.confirm(`Sparrate „${p.name}“ zurücknehmen? Das Geld wird zurückgebucht.`)) return;
                      void run(async () => { await undoSaving(p); return "Sparrate zurückgenommen."; });
                    }}>↶</button></span>
                : <button className="small" disabled={busy || !to} onClick={(e) => { void saveNow(p, e.currentTarget); }}>Jetzt umbuchen</button>}
            </div>
          </div>
        );
      })}

      <div className="spread"><h2>Ausgaben</h2><button className="small onbgbtn" onClick={() => setSheet({ kind: "form", type: "ausgabe" })}>＋ Posten</button></div>
      {s.cardCarry > 0 && (
        <div className="card planitem carry">
          <div className="rowbtn">
            <span className="emoji">💳</span>
            <span className="grow"><strong>Kreditkarte aus {prevLabel}</strong><br />
              <span className="muted small">{carryItems.map((p) => `${p.emoji} ${p.name}`).join(", ")}</span></span>
            <b>{euro(s.cardCarry)}</b>
          </div>
          <p className="hint" style={{ marginBottom: 0 }}>Im {prevLabel} per Karte geplant, wird diesen Monat ausgeglichen. Den Ausgleich buchst du unten bei „Kreditkarten“.</p>
        </div>
      )}
      {!spends.length && items.length > 0 && <Empty icon="🛒" title="Keine Ausgaben geplant">Lebensmittel, Tanken, Freizeit …</Empty>}
      {spends.map((p, i) => {
        const spent = s.spentByPlan[p.id] ?? 0;
        const left = p.amount_cents - spent;
        const from = acc(p.account_id);
        const card = viaCard(p.id);
        return (
          <div key={p.id} className="card planitem" style={{ animationDelay: `${i * 60}ms` }}>
            <button type="button" className="rowbtn" onClick={() => setSheet({ kind: "form", type: "ausgabe", item: p })}>
              <span className="emoji">{p.emoji}{from && <span className="emoji-bank"><BankLogo id={from.bank} size={18} /></span>}</span>
              <span className="grow"><strong>{p.name}</strong><br />
                <span className={`small ${left < 0 ? "neg" : "muted"}`}>{left >= 0 ? `noch ${euro(left)}` : `${euro(-left)} drüber`}{from ? ` · ${from.name}` : ""}</span>
                {!from && <><br /><span className="small neg">Konto fehlt – antippen und wählen</span></>}
                {isCardItem(p, accounts)
                  ? <><br /><span className="small cardnote">💳 Kreditkarte · zählt im {nextLabel}</span></>
                  : card > 0 && <><br /><span className="small cardnote">💳 {euro(card)} per Kreditkarte</span></>}
              </span>
              <b>{euro(spent)} <span className="muted small">/ {euro(p.amount_cents)}</span></b>
            </button>
            <Bar value={spent} max={p.amount_cents} over={left < 0} />
            <PlanSpends list={bookings.filter((b) => b.plan_id === p.id && b.kind === "plan")} accName={(id) => acc(id)?.name ?? "–"}
              busy={busy} onUndo={(b) => {
                if (!window.confirm(`Ausgabe „${b.note}“ über ${euro(-b.amount_cents)} rückgängig machen? Der Betrag kommt zurück aufs Konto.`)) return;
                void run(async () => { await deleteBooking(b.id); return "Ausgabe rückgängig gemacht."; });
              }} onAdd={() => setSheet({ kind: "spend", item: p })} />
          </div>
        );
      })}

      {cards.length > 0 && (
        <>
          <h2>Kreditkarten</h2>
          {cards.map((c) => {
            const due = cardDue(c);
            const from = acc(c.settle_account_id ?? null);
            return (
              <div key={c.id} className="card planitem">
                <div className="rowbtn">
                  <BankLogo id={c.bank} size={40} />
                  <span className="grow"><strong>{c.name}</strong><br />
                    <span className="muted small">{from ? `Ausgleich von ${from.name}${c.settle_day ? ` am ${c.settle_day}.` : ""} im Folgemonat` : "Ausgleichskonto fehlt"}</span></span>
                  <b className={due ? "neg" : ""}>{euro(due)}</b>
                </div>
                <div className="row" style={{ justifyContent: "flex-end", marginTop: 8 }}>
                  {!from && <Link to={`/konten/${c.id}`} className="btn small secondary">Einstellen</Link>}
                  {from && due > 0 && <button className="small" disabled={busy} onClick={() => {
                    if (!window.confirm(`${euro(due)} von ${from.name} auf ${c.name} umbuchen?`)) return;
                    void run(async () => { await settleCard(c.id); return "Karte ausgeglichen."; });
                  }}>Jetzt ausgleichen</button>}
                </div>
              </div>
            );
          })}
        </>
      )}

      {gsums.length > 0 && (
        <>
          <h2 className="withsub">Gruppen<small>Posten mit gleichem Emoji zusammengerechnet · antippen zum Umbenennen</small></h2>
          <div className="card list">
            {gsums.map((g) => (
              <button key={g.emoji} type="button" className="listrow grouprow" onClick={() => setSheet({ kind: "group", emoji: g.emoji, name: g.name })}>
                <span className="emoji">{g.emoji}</span>
                <span className="grow">
                  <strong>{g.name || <span className="muted">Ohne Namen</span>}</strong>
                  <span className="muted small"> · {g.items} {g.items === 1 ? "Posten" : "Posten"}</span>
                  {g.plannedMonth > 0 && <Bar value={g.spentMonth} max={g.plannedMonth} over={g.spentMonth > g.plannedMonth} />}
                </span>
                <span className="amt">
                  <b>{euro(g.spentMonth)}<span className="muted small"> / {euro(g.plannedMonth)}</span></b>
                  <small className="muted">{month.slice(0, 4)}: {euro(g.spentYear)}</small>
                </span>
              </button>
            ))}
          </div>
        </>
      )}

      <h2 className="withsub">Pro Konto<small>Kontostand minus alles, was diesen Monat noch geplant oder fällig ist</small></h2>
      {view.rows.map((r) => <OutlookCard key={r.account?.id ?? "none"} o={r} />)}
      {view.rows.length > 1 && <OutlookCard o={view.total} totalLabel="Alle Geldmittel" />}

      <Sheet open={sheet?.kind === "group"} onClose={() => setSheet(null)} title={sheet?.kind === "group" ? `Gruppe ${sheet.emoji}` : ""}>
        {sheet?.kind === "group" && <GroupForm emoji={sheet.emoji} name={sheet.name} />}
      </Sheet>
      <Sheet open={sheet?.kind === "form"} onClose={() => setSheet(null)}
        title={sheet?.kind === "form" ? (sheet.item ? "Posten bearbeiten" : sheet.type === "sparen" ? "Neue Sparrate" : "Neue Ausgabe planen") : ""}>
        {sheet?.kind === "form" && (
          <>
            <PlanForm accounts={accounts} month={month} type={sheet.type} item={sheet.item} free={Math.max(0, sheet.item ? s.rest + sheet.item.amount_cents : s.rest)} groups={groups} usedEmojis={usedEmojis} />
            {sheet.item && (
              <button className="danger wide" style={{ marginTop: 8 }} disabled={busy}
                onClick={() => run(async () => { await deletePlanItem(sheet.item!.id); setSheet(null); return "Posten gelöscht."; })}>Posten löschen</button>
            )}
          </>
        )}
      </Sheet>
      <Sheet open={sheet?.kind === "spend"} onClose={() => setSheet(null)} title={sheet?.kind === "spend" ? `${sheet.item.emoji} ${sheet.item.name}` : ""}>
        {sheet?.kind === "spend" && <SpendForm accounts={accounts} item={sheet.item} left={sheet.item.amount_cents - (s.spentByPlan[sheet.item.id] ?? 0)} />}
      </Sheet>
    </div>
  );
}

function OutlookCard({ o, totalLabel }: { o: Outlook; totalLabel?: string }) {
  const line = (label: string, v: number, sign: "+" | "−") => v > 0 && <div className="flowrow sub"><span>{sign} {label}</span><span>{sign}{euro(v)}</span></div>;
  return (
    <div className={`card outlook${totalLabel ? " total" : ""}`}>
      <div className="spread">
        <span className="row nowrap">{o.account && <BankLogo id={o.account.bank} size={32} />}<strong>{totalLabel ?? o.account?.name ?? "Ohne Konto"}</strong></span>
        <span className="muted small">{euro(o.balance)}</span>
      </div>
      {line("Einnahmen erwartet", o.incomeDue, "+")}
      {line("Fixkosten noch fällig", o.fixDue, "−")}
      {line("Geplante Ausgaben offen", o.spendOpen, "−")}
      {line("Sparen offen", o.saveOpen, "−")}
      {line("Kreditkarte ausgleichen", o.cardDue, "−")}
      {o.cardNext > 0 && <div className="flowrow sub info"><span>💳 Kreditkarte nächsten Monat</span><span>{euro(o.cardNext)}</span></div>}
      <div className="flowrow total"><span>Übrig</span><b className={o.free < 0 ? "neg" : ""}>{euro(o.free)}</b></div>
    </div>
  );
}

function GroupForm({ emoji, name }: { emoji: string; name: string }) {
  const close = useSheetClose();
  const { busy, run } = useAction();
  const [v, setV] = useState(name);
  return (
    <form onSubmit={(e) => { e.preventDefault(); void run(async () => { await saveGroupName(emoji, v); close(); return "Gruppe gespeichert."; }); }}>
      <div className="field">
        <label htmlFor="gr-name">Name der Gruppe {emoji}</label>
        <input id="gr-name" type="text" value={v} onChange={(e) => setV(e.target.value)} placeholder="z. B. Geschenke" autoFocus />
      </div>
      <p className="hint calc">Alle geplanten Ausgaben mit {emoji} zählen zu dieser Gruppe.</p>
      <button className="wide" disabled={busy}>Speichern</button>
    </form>
  );
}

function PlanSpends({ list, accName, busy, onUndo, onAdd }: {
  list: Booking[]; accName: (id: number) => string; busy: boolean; onUndo: (b: Booking) => void; onAdd: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className="spread" style={{ marginTop: 8 }}>
        {list.length > 0
          ? <button type="button" className="linkbtn spends-toggle" onClick={() => setOpen(!open)}>{open ? "▾" : "▸"} {list.length} {list.length === 1 ? "Ausgabe" : "Ausgaben"}</button>
          : <span />}
        <button className="small secondary" onClick={onAdd}>− Ausgabe erfassen</button>
      </div>
      {open && list.map((b) => (
        <div key={b.id} className="spendrow">
          <span className="grow"><span>{b.note}</span><span className="muted small"> · {dateLabel(b.date)} · {accName(b.account_id)}</span></span>
          <b>{euro(-b.amount_cents)}</b>
          <button className="small ghost undo" disabled={busy} aria-label="Ausgabe rückgängig machen" onClick={() => onUndo(b)}>↶</button>
        </div>
      ))}
    </>
  );
}
