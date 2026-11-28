import { useState } from "react";
import { BankCard } from "../components/BankCard";
import { AccountForm } from "../components/Forms";
import { monthSummary, netWorth, outlook, periodOf, ratio, totalsByKind } from "../lib/budget";
import { dateLabel, euro, monthLabel } from "../lib/format";
import { loadAll } from "../lib/load";
import { loadDemo } from "../lib/store";
import { Bar, Donut, Link, Money, Sheet, useAction, useData } from "../ui";
import { TodayCard } from "./Tasks";

export const COLORS = { fix: "#FF6B8B", spend: "#8C6CFF", save: "#3EF0B1", free: "#FFC857", card: "#4AA8FF" };

const MODE_KEY = "budgetwerk:donut";
const readMode = (): "gehalt" | "gesamt" => { try { return localStorage.getItem(MODE_KEY) === "gehalt" ? "gehalt" : "gesamt"; } catch { return "gesamt"; } };

export function Home() {
  const data = useData(loadAll);
  const [newAcc, setNewAcc] = useState(false);
  const [mode, setModeState] = useState(readMode);
  const setMode = (m: "gehalt" | "gesamt") => { setModeState(m); try { localStorage.setItem(MODE_KEY, m); } catch { /* egal */ } };
  const { busy, run } = useAction();
  if (!data) return null;
  const { accounts, recurring, plan, bookings, month, payday } = data;
  const period = periodOf(month, payday);
  const s = monthSummary(recurring, plan, bookings, month, accounts);
  const kinds = totalsByKind(accounts);
  const savers = accounts.filter((a) => a.kind === "spar");
  const goalSum = savers.reduce((a, x) => a + (x.goal_cents ?? 0), 0);

  if (!accounts.length) {
    return (
      <div className="stagger">
        <h1>Hallo!</h1>
        <div className="card welcome">
          <div className="welcome-art" aria-hidden="true"><span>💶</span><span>🐷</span><span>📊</span></div>
          <h3>Willkommen bei Budgetwerk</h3>
          <p className="muted">Konten anlegen, Gehalt und Fixkosten eintragen und dann planen, wofür das übrige Geld ausgegeben und wie viel gespart wird. Alles bleibt auf diesem Gerät.</p>
          <div className="actions">
            <button onClick={() => setNewAcc(true)}>Erstes Konto anlegen</button>
            <button className="secondary" disabled={busy} onClick={() => run(async () => { await loadDemo(month); return "Beispieldaten geladen."; })}>Beispiel ansehen</button>
          </div>
        </div>
        <TodayCard />
        <Sheet open={newAcc} onClose={() => setNewAcc(false)} title="Neues Konto"><AccountForm /></Sheet>
      </div>
    );
  }

  const o = outlook({ accounts, recurring, plan, bookings, month, payday, startDate: data.settings.start_date ?? null, done: data.done }).total;
  const totalParts = [
    { label: "Fixkosten noch fällig", value: o.fixDue, color: COLORS.fix },
    { label: "Geplante Ausgaben offen", value: o.spendOpen, color: COLORS.spend },
    { label: "Sparen offen", value: o.saveOpen, color: COLORS.save },
    { label: "Kreditkarten offen", value: o.cardDue, color: COLORS.card },
    { label: "Übrig", value: Math.max(0, o.free), color: COLORS.free },
  ];
  const parts = [
    { label: "Fixkosten", value: s.fixed, color: COLORS.fix },
    { label: "Ausgaben geplant", value: s.plannedSpend, color: COLORS.spend },
    { label: "Sparen", value: s.plannedSave, color: COLORS.save },
    ...(s.cardCarry > 0 ? [{ label: "Kreditkarte aus Vormonat", value: s.cardCarry, color: COLORS.card }] : []),
    { label: "Noch frei", value: Math.max(0, s.rest), color: COLORS.free },
  ];

  return (
    <div className="stagger">
      <div className="hero">
        <div>
          <div className="onbg small">Gesamtvermögen</div>
          <h1 className="worth"><Money cents={netWorth(accounts)} /></h1>
        </div>
        <img className="sticker" src="./icon-192.png" alt="" />
      </div>

      <div className="carousel" role="list">
        {accounts.map((a, i) => (
          <Link key={a.id} to={`/konten/${a.id}`} className="plain slide"><BankCard account={a} index={i} /></Link>
        ))}
        <button className="slide addcard" onClick={() => setNewAcc(true)}><span>＋</span>Konto</button>
      </div>

      <QuickLinks />

      <TodayCard />

      <h2 className="withsub">{monthLabel(month)}<small>{dateLabel(period.start)} – {dateLabel(period.end)}</small></h2>
      <div className="card monthcard">
        <div className="seg modeseg">
          <button className={mode === "gesamt" ? "on" : ""} onClick={() => setMode("gesamt")}>Alle Geldmittel</button>
          <button className={mode === "gehalt" ? "on" : ""} onClick={() => setMode("gehalt")}>Vom Gehalt</button>
        </div>
        {mode === "gesamt" ? (
          <div className="monthbody" key="gesamt">
            <Donut parts={totalParts}>
              <small>Übrig gesamt</small>
              <strong className={o.free < 0 ? "neg" : ""}><Money cents={o.free} /></strong>
            </Donut>
            <ul className="legend">
              <li><i style={{ background: "transparent", border: "2px solid currentColor" }} />Giro + Bargeld <b>{euro(o.balance)}</b></li>
              {o.incomeDue > 0 && <li><i style={{ background: "transparent", border: "2px dashed currentColor" }} />Einnahmen erwartet <b>+{euro(o.incomeDue)}</b></li>}
              {totalParts.filter((p) => p.value > 0 || p.label === "Übrig").map((p) => <li key={p.label}><i style={{ background: p.color }} />{p.label} <b>{p.label === "Übrig" ? euro(o.free) : `−${euro(p.value)}`}</b></li>)}
              {o.cardNext > 0 && <li className="info"><i style={{ background: "transparent", border: `2px dashed ${COLORS.card}` }} />Kreditkarte nächsten Monat <b>{euro(o.cardNext)}</b></li>}
            </ul>
          </div>
        ) : (
          <div className="monthbody" key="gehalt">
            <Donut parts={parts}>
              <small>Noch frei</small>
              <strong className={s.rest < 0 ? "neg" : ""}><Money cents={s.rest} /></strong>
            </Donut>
            <ul className="legend">
              <li><i style={{ background: "transparent", border: "2px solid currentColor" }} />Einnahmen <b>{euro(s.income)}</b></li>
              {parts.map((p) => <li key={p.label}><i style={{ background: p.color }} />{p.label} <b>{euro(p.value)}</b></li>)}
              {s.cardDeferred > 0 && <li className="info"><i style={{ background: "transparent", border: `2px dashed ${COLORS.card}` }} />Per Karte, zählt nächsten Monat <b>{euro(s.cardDeferred)}</b></li>}
            </ul>
          </div>
        )}
        <Link to="/planen" className="btn secondary small wide" style={{ marginTop: 12 }}>Zum Plan ›</Link>
      </div>
      {mode === "gesamt" && o.free < 0 && <div className="notice warn">Nach allem Geplanten fehlen {euro(-o.free)} auf deinen Konten.</div>}
      {mode === "gehalt" && s.rest < 0 && <div className="notice warn">Du hast {euro(-s.rest)} mehr verplant, als frei ist.</div>}

      <div className="stats">
        <Link to="/konten" className="card plain"><div className="muted">Girokonten</div><div className="stat"><Money cents={kinds.giro} /></div></Link>
        <Link to="/bargeld" className="card plain"><div className="muted">Bargeld</div><div className="stat"><Money cents={kinds.bargeld} /></div></Link>
        <Link to="/konten" className="card plain">
          <div className="muted">Erspartes</div><div className="stat"><Money cents={kinds.spar} /></div>
          {goalSum > 0 && <><Bar value={kinds.spar} max={goalSum} /><div className="muted small">{Math.round(ratio(kinds.spar, goalSum) * 100)} % vom Ziel {euro(goalSum)}</div></>}
        </Link>
        {kinds.kredit !== 0 && <Link to="/konten" className="card plain"><div className="muted">Kreditkarten</div><div className="stat"><Money cents={kinds.kredit} /></div></Link>}
        <Link to="/planen" className="card plain"><div className="muted">Diesen Monat ausgegeben</div><div className="stat"><Money cents={s.spentTotal} /></div>
          {s.plannedSpend > 0 && <><Bar value={s.spentTotal} max={s.plannedSpend} over={s.spentTotal > s.plannedSpend} /><div className="muted small">von {euro(s.plannedSpend)} geplant</div></>}
        </Link>
      </div>

      {bookings.length > 0 && (
        <>
          <h2>Letzte Buchungen</h2>
          <div className="card list">
            {bookings.slice(0, 6).map((b) => {
              const a = accounts.find((x) => x.id === b.account_id);
              return (
                <div key={b.id} className="listrow">
                  <span><strong>{b.note}</strong><br /><span className="muted small">{a?.name ?? "–"} · {b.date.split("-").reverse().join(".")}</span></span>
                  <b className={b.amount_cents < 0 ? "neg" : "pos"}>{b.amount_cents > 0 ? "+" : ""}{euro(b.amount_cents)}</b>
                </div>
              );
            })}
          </div>
        </>
      )}
      <Sheet open={newAcc} onClose={() => setNewAcc(false)} title="Neues Konto"><AccountForm accounts={accounts} /></Sheet>
    </div>
  );
}

/** Schnellzugriffe für alles, was nicht unten in der Leiste steht */
export function QuickLinks() {
  const items = [
    { to: "/konten", label: "Konten", icon: "🏦" },
    { to: "/bargeld", label: "Bargeld", icon: <img src="./banks/bargeld.png" alt="" /> },
    { to: "/fix", label: "Fixkosten", icon: "🔁" },
    { to: "/teilewerk", label: "Teilewerk", icon: <img src="./teilewerk/icon-192.png" alt="" onError={(e) => { (e.target as HTMLImageElement).style.display = "none"; }} /> },
  ];
  return (
    <div className="quicklinks">
      {items.map((x) => (
        <a key={x.to} href={`#${x.to}`} className="ql">
          <span className="qlicon">{x.icon}</span>
          <span>{x.label}</span>
        </a>
      ))}
    </div>
  );
}
