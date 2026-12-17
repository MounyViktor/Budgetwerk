import { useState } from "react";
import { PlanForm, SpendForm, useSaveNow } from "../components/Forms";
import { budgetMonthOf, cardDue, groupSums, isCardItem, monthSummary, periodOf } from "../lib/budget";
import { addMonths, dateLabel, euro, monthLabel } from "../lib/format";
import { loadAll } from "../lib/load";
import { copyPlan, deleteBooking, deletePlanItem, saveGroupName, settleCard, undoSaving } from "../lib/store";
import type { Booking, PlanItem } from "../lib/types";
import { Bar, BankLogo, Empty, Link, Sheet, useAction, useData, useSheetClose } from "../ui";
import { SalaryFlow } from "../components/SalaryFlow";

type SheetState = { kind: "form"; type: PlanItem["type"]; item?: PlanItem } | { kind: "spend"; item: PlanItem } | { kind: "group"; emoji: string; name: string } | null;

export function PlanPage() {
  const data = useData(loadAll);
  const [picked, setMonth] = useState<string | null>(null);
  const [dir, setDir] = useState<"l" | "r">("r");
  const [sheet, setSheet] = useState<SheetState>(null);
  const [openId, setOpenId] = useState<number | null>(null);
  const { busy, run } = useAction();
  const saveNow = useSaveNow();
  if (!data) return null;
  const { accounts, recurring, plan, bookings, payday, groups } = data;
  const month = picked ?? data.month;
  const period = periodOf(month, payday);
  const s = monthSummary(recurring, plan, bookings, month, accounts, payday);
  const prevLabel = monthLabel(addMonths(month, -1)).split(" ")[0];
  const carryItems = plan.filter((p) => p.month === addMonths(month, -1) && isCardItem(p, accounts));
  const items = plan.filter((p) => p.month === month);
  const saves = items.filter((p) => p.type === "sparen");
  const spends = items.filter((p) => p.type === "ausgabe");
  const acc = (id: number | null) => accounts.find((a) => a.id === id);
  const gsums = groupSums(plan, bookings, month, groups).filter((g) => g.name || g.items > 1);
  const cards = accounts.filter((a) => a.kind === "kredit");
  /** Was zu einem Posten per Kreditkarte bezahlt wurde */
  const viaCard = (id: number) => bookings.filter((b) => b.plan_id === id && b.kind === "plan" && acc(b.account_id)?.kind === "kredit").reduce((a, b) => a - b.amount_cents, 0);
  // Ungeplante Ausgaben dieses Monats: Auszahlungen ohne Planposten. Per Karte zählt erst im Folgemonat.
  const unplannedAll = bookings.filter((b) => b.kind === "auszahlung" && b.amount_cents < 0 && budgetMonthOf(b.date, payday) === month)
    .sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
  const unplannedAcc = unplannedAll.filter((b) => acc(b.account_id)?.kind !== "kredit");
  const unplannedCard = unplannedAll.filter((b) => acc(b.account_id)?.kind === "kredit");
  const usedEmojis = [...new Set(plan.filter((p) => p.type === "ausgabe").map((p) => p.emoji))];
  const shift = (n: number) => { setDir(n > 0 ? "r" : "l"); setMonth(addMonths(month, n)); };

  if (!accounts.length) {
    return <div className="stagger"><h1>Planen</h1><Empty icon="🏦" title="Zuerst ein Konto anlegen"><Link to="/konten">Zu den Konten</Link></Empty></div>;
  }

  return (
    <div className="stagger">
      <h1>Planen</h1>
      <PlanTabs active="budget" />
      <div className="monthnav">
        <button className="ghost" onClick={() => shift(-1)} aria-label="Vormonat">‹</button>
        <strong key={month} className={`slide-${dir}`}>{monthLabel(month)}<small>{dateLabel(period.start)} – {dateLabel(period.end)}</small></strong>
        <button className="ghost" onClick={() => shift(1)} aria-label="Nächster Monat">›</button>
      </div>

      <div className="card planhero" key={`hero-${month}`}>
        <h3 className="cardtitle">Vom Gehalt</h3>
        <SalaryFlow s={s} prevLabel={prevLabel} />
        {s.income <= 0 && <p className="hint">Trag unter <Link to="/fix">Gehalt & Fixkosten</Link> dein Gehalt und deine Fixkosten ein, dann siehst du hier, was übrig bleibt.</p>}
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

<div className="cols">
      <section>
      <div className="spread"><h2>Ausgaben</h2><button className="small onbgbtn" onClick={() => setSheet({ kind: "form", type: "ausgabe" })}>＋ Posten</button></div>
      {s.cardCarry > 0 && (
        <div className="card planitem carry">
          <div className="rowbtn">
            <span className="emoji">💳</span>
            <span className="grow"><strong>Kreditkarte (offenes Minus)</strong><br />
              <span className="muted small">Aktuelles Minus auf der Karte{carryItems.length ? ` · u. a. ${carryItems.map((p) => `${p.emoji} ${p.name}`).join(", ")}` : ""}</span></span>
            <b>{euro(s.cardCarry)}</b>
          </div>
          <p className="hint" style={{ marginBottom: 0 }}>So viel steht auf der Karte im Minus und geht vom Konto ab. Ist die Karte ausgeglichen, verschwindet die Zeile. Den Ausgleich buchst du bei „Kreditkarten“.</p>
        </div>
      )}
      {!spends.length && items.length > 0 && <Empty icon="🛒" title="Keine Ausgaben geplant">Lebensmittel, Tanken, Freizeit …</Empty>}
      {spends.length > 0 && (
        <div className="card list compactlist">
          {spends.map((p) => {
            const spent = s.spentByPlan[p.id] ?? 0;
            const left = p.amount_cents - spent;
            const from = acc(p.account_id);
            const card = viaCard(p.id);
            const isOpen = openId === p.id;
            const cc = isCardItem(p, accounts);
            return (
              <div key={p.id} className={`citem${isOpen ? " open" : ""}`}>
                <button type="button" className="crow" onClick={() => setOpenId(isOpen ? null : p.id)} aria-expanded={isOpen}>
                  <span className="cemoji">{p.emoji}</span>
                  <span className="grow">
                    <span className="cname">{p.name}{cc && <span className="ccmark" title="Kreditkarte">💳</span>}{!from && <span className="neg small"> · Konto fehlt</span>}</span>
                    <span className="cbar"><span className={left < 0 ? "over" : ""} style={{ width: `${Math.min(100, p.amount_cents ? (spent / p.amount_cents) * 100 : 0)}%` }} /></span>
                  </span>
                  <span className="camt"><b className={left < 0 ? "neg" : ""}>{euro(spent)}</b><small>/ {euro(p.amount_cents)}</small></span>
                  <span className="chev" aria-hidden="true">›</span>
                </button>
                {isOpen && (
                  <div className="cdetail">
                    <div className="muted small">
                      {left >= 0 ? `Noch ${euro(left)} übrig` : `${euro(-left)} drüber`}
                      {from && <> · <BankLogo id={from.bank} size={16} /> {from.name}</>}
                    </div>
                    {cc ? <div className="small cardnote">💳 per Kreditkarte</div>
                      : card > 0 && <div className="small cardnote">💳 {euro(card)} per Kreditkarte bezahlt</div>}
                    <PlanSpends list={bookings.filter((b) => b.plan_id === p.id && b.kind === "plan")} accName={(id) => acc(id)?.name ?? "–"}
                      busy={busy} onUndo={(b) => {
                        if (!window.confirm(`Ausgabe „${b.note}“ über ${euro(-b.amount_cents)} rückgängig machen? Der Betrag kommt zurück aufs Konto.`)) return;
                        void run(async () => { await deleteBooking(b.id); return "Ausgabe rückgängig gemacht."; });
                      }} onAdd={() => setSheet({ kind: "spend", item: p })} onEdit={() => setSheet({ kind: "form", type: "ausgabe", item: p })} />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {unplannedAll.length > 0 && (
        <>
          <div className="spread" style={{ marginTop: 18 }}><h2>Ungeplante Ausgaben</h2><b className="neg">{euro(s.unplanned)}</b></div>
          <div className="card list compactlist">
            {unplannedAcc.map((b) => <UnplannedRow key={b.id} b={b} account={acc(b.account_id)} />)}
            {unplannedCard.length > 0 && (
              <>
                <div className="muted small" style={{ padding: "10px 0 4px" }}>
                  💳 Per Kreditkarte, zählt erst im Folgemonat: {euro(unplannedCard.reduce((a, b) => a - b.amount_cents, 0))}
                </div>
                {unplannedCard.map((b) => <UnplannedRow key={b.id} b={b} account={acc(b.account_id)} />)}
              </>
            )}
          </div>
          <p className="hint">Ausgaben ohne Planposten, z. B. aus dem Kontoauszug. Soll etwas regelmäßig mit eingeplant werden, leg dafür einen Posten an.</p>
        </>
      )}

</section>
      <section>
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


</section>
      </div>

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

function PlanSpends({ list, accName, busy, onUndo, onAdd, onEdit }: {
  list: Booking[]; accName: (id: number) => string; busy: boolean; onUndo: (b: Booking) => void; onAdd: () => void; onEdit?: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className="spread" style={{ marginTop: 8 }}>
        {list.length > 0
          ? <button type="button" className="linkbtn spends-toggle" onClick={() => setOpen(!open)}>{open ? "▾" : "▸"} {list.length} {list.length === 1 ? "Ausgabe" : "Ausgaben"}</button>
          : <span />}
        <span className="row nowrap">
          {onEdit && <button className="small ghost" onClick={onEdit} aria-label="Posten bearbeiten">✎</button>}
          <button className="small" onClick={onAdd}>− Ausgabe erfassen</button>
        </span>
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

/** Umschalter zwischen Monatsplan und Einnahmen/Fixkosten (beide unter „Planen“). */
export function PlanTabs({ active }: { active: "budget" | "fix" }) {
  return (
    <div className="seg onbgseg plantabs">
      <a href="#/planen" className={active === "budget" ? "on" : ""}>Monatsplan</a>
      <a href="#/fix" className={active === "fix" ? "on" : ""}>Gehalt & Fixkosten</a>
    </div>
  );
}

/** Eine ungeplante Ausgabe: Datum, wofür, Konto, Betrag. */
function UnplannedRow({ b, account }: { b: Booking; account?: { name: string; bank: string; kind: string } }) {
  return (
    <div className="citem">
      <div className="crow">
        <span className="cemoji">{account?.kind === "kredit" ? "💳" : "💸"}</span>
        <span className="grow">
          <span className="cname">{b.note || "Ausgabe"}</span>
          <span className="muted small block">{dateLabel(b.date)}{account && <> · {account.name}</>}</span>
        </span>
        <span className="camt"><b>{euro(-b.amount_cents)}</b></span>
      </div>
    </div>
  );
}
