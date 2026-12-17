// Startseite am PC: alles auf einen Blick im Raster – Aufgaben, Konten, Verlauf, Gehaltsrechnung, Teilewerk.
import { useState, type ReactNode } from "react";
import { AccountForm } from "../components/Forms";
import { SalaryFlow, FLOW_COLORS } from "../components/SalaryFlow";
import { cardDue, monthHistory, monthSummary, netWorth, outlook, recurringStatus } from "../lib/budget";
import { addMonths, dateLabel, euro, monthLabel, today } from "../lib/format";
import { loadAll } from "../lib/load";
import { loadTasks } from "../lib/store";
import { all as twAll } from "../../teilewerk/src/lib/db";
import { backupStatus as twBackupStatus } from "../../teilewerk/src/lib/backup";
import type { Invoice, Part, Sale } from "../../teilewerk/src/lib/types";
import { BankLogo, Donut, Link, Money, Sheet, useData } from "../ui";

const loadWerk = async () => {
  try {
    const [parts, sales, invoices, backup] = await Promise.all([twAll<Part>("parts"), twAll<Sale>("sales"), twAll<Invoice>("invoices"), twBackupStatus()]);
    return { parts, sales, invoices, backup };
  } catch {
    return null;
  }
};

export function Dashboard() {
  const data = useData(loadAll);
  const tasks = useData(loadTasks);
  const werk = useData(loadWerk);
  const [newAcc, setNewAcc] = useState(false);
  if (!data) return null;
  const { accounts, recurring, plan, bookings, month, payday, settings, done } = data;
    const s = monthSummary(recurring, plan, bookings, month, accounts, payday);
  const o = outlook({ accounts, recurring, plan, bookings, month, payday, startDate: settings.start_date ?? null, done }).total;
  const prevLabel = monthLabel(addMonths(month, -1)).split(" ")[0];
  const t0 = today();

  // --- Aufgaben-Karte ---
  const fixDue = recurring.filter((r) => r.active && r.type === "fix" && recurringStatus(r, month, payday, settings.start_date ?? null, done).kind === "faellig");
  const savesOpen = plan.filter((p) => p.month === month && p.type === "sparen" && !p.done);
  const overItems = plan.filter((p) => p.month === month && p.type === "ausgabe" && (s.spentByPlan[p.id] ?? 0) > p.amount_cents);
  const cardsDue = accounts.filter((a) => cardDue(a) > 0);
  const tlist = tasks?.tasks ?? [];
  const todayOpen = tlist.filter((t) => t.date === t0 && !t.done).length;
  const overdue = tlist.filter((t) => !t.done && t.date && t.date < t0).length;
  const berlinYear = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin", year: "numeric" }).format(new Date(iso));
  const noInvoice = werk ? werk.sales.filter((x) => !werk.invoices.some((i) => i.sale_id === x.id)).length : 0;
  const lager = werk ? werk.parts.filter((p) => p.status === "lager") : [];
  const umsatz = werk ? werk.invoices.filter((i) => berlinYear(i.issued_at) === t0.slice(0, 4)).reduce((a, i) => a + i.total_cents, 0) : 0;

  const spendAll = s.fixed + s.plannedSave + s.cardCarry + s.plannedSpend + s.unplanned;
  const hist = monthHistory(bookings, month, payday);
  // Laufender Monat: was schon gebucht ist – oder das Geplante, wenn das mehr ist
  const cur = hist[hist.length - 1];
  cur.income = Math.max(cur.income, s.income);
  cur.spend = Math.max(cur.spend, spendAll);
  const spendItems = plan.filter((p) => p.month === month && p.type === "ausgabe").sort((a, b) => b.amount_cents - a.amount_cents);
  const liquid = accounts.filter((a) => a.kind === "giro" || a.kind === "bargeld").reduce((a, x) => a + x.balance_cents, 0);

  return (
    <div className="dash">
      <div className="dashhead">
        <div>
          <div className="muted small">Gesamtvermögen</div>
          <h1 className="worth"><Money cents={netWorth(accounts)} /></h1>
        </div>
        <div className="row nowrap">
          <button className="secondary" onClick={() => setNewAcc(true)}>＋ Konto</button>
          <Link to="/planen" className="btn">Monat planen</Link>
        </div>
      </div>

      <div className="dashgrid">
        <section className="card d-todo">
          <h3 className="cardtitle">Aufgaben</h3>
          <TodoGroup title="Geld">
            <Todo ok={!fixDue.length} to="/fix">{fixDue.length ? `${fixDue.length} Fixkosten noch fällig (${euro(o.fixDue)})` : "Fixkosten erledigt"}</Todo>
            <Todo ok={!savesOpen.length} to="/planen">{savesOpen.length ? `${savesOpen.length} ${savesOpen.length === 1 ? "Sparrate" : "Sparraten"} umbuchen` : "Sparen erledigt"}</Todo>
            <Todo ok={!cardsDue.length} to="/planen">{cardsDue.length ? `Kreditkarte ausgleichen (${euro(cardsDue.reduce((a, c) => a + cardDue(c), 0))})` : "Keine Kreditkarte offen"}</Todo>
            {overItems.length > 0 && <Todo ok={false} to="/planen">{overItems.length} {overItems.length === 1 ? "Posten" : "Posten"} überzogen</Todo>}
          </TodoGroup>
          <TodoGroup title="Aufgaben" right={<Link to="/aufgaben" className="small">Öffnen</Link>}>
            <Todo ok={!todayOpen} to="/aufgaben">{todayOpen ? `${todayOpen} heute offen` : "Heute nichts offen"}</Todo>
            {overdue > 0 && <Todo ok={false} to="/aufgaben">{overdue} von früher</Todo>}
          </TodoGroup>
          {werk && (
            <TodoGroup title="Teilewerk">
              <Todo ok={!noInvoice} to="/teilewerk/verkaeufe">{noInvoice ? `${noInvoice} ${noInvoice === 1 ? "Verkauf" : "Verkäufe"} ohne Rechnung` : "Alle Verkäufe abgerechnet"}</Todo>
              <Todo ok={!werk.backup.overdue} to="/mehr">{werk.backup.overdue ? "Sicherung fällig" : "Sicherung aktuell"}</Todo>
            </TodoGroup>
          )}
        </section>

        <section className="card d-acc">
          <h3 className="cardtitle">Kontenübersicht</h3>
          <div className="accrow total"><span>Gesamtkontostand</span><b><Money cents={netWorth(accounts)} /></b></div>
          {accounts.map((a) => (
            <Link key={a.id} to={`/konten/${a.id}`} className="accrow plain">
              <span className="row nowrap"><BankLogo id={a.bank} size={24} />{a.name}</span>
              <b className={a.balance_cents < 0 ? "neg" : ""}>{euro(a.balance_cents)}</b>
            </Link>
          ))}
          {!accounts.length && <p className="muted small">Noch kein Konto angelegt.</p>}
          <Link to="/konten" className="small more">Konten anzeigen →</Link>
        </section>

        <section className="card d-chart">
          <div className="spread"><h3 className="cardtitle">Übersicht</h3><span className="muted small">Einnahmen und Ausgaben je Monat</span></div>
          <Chart data={hist} />
          <div className="row legend-inline small">
            <span><i style={{ background: FLOW_COLORS.save }} />Einnahmen</span>
            <span><i style={{ background: FLOW_COLORS.fix }} />Ausgaben</span>
          </div>
        </section>

        <section className="card d-salary">
          <h3 className="cardtitle">Vom Gehalt <span className="muted small">· {monthLabel(month)}</span></h3>
          <SalaryFlow s={s} prevLabel={prevLabel} compact />
          <Link to="/planen" className="small more">Zum Plan →</Link>
        </section>

        <div className="d-right">
          <div className="d-kpi">
            <Link to="/fix" className="card plain kpi"><span className="muted small">Einnahmen</span><b><Money cents={s.income + s.extraIncome} /></b></Link>
            <Link to="/planen" className="card plain kpi"><span className="muted small">Ausgaben</span><b><Money cents={spendAll} /></b></Link>
            <Link to="/planen" className="card plain kpi"><span className="muted small">Übrig</span><b className={s.rest < 0 ? "neg" : "pos"}><Money cents={s.rest} /></b></Link>
          </div>
          <section className="card d-spend">
            <div className="spread"><h3 className="cardtitle">Ausgaben im {monthLabel(month).split(" ")[0]}</h3><span className="muted small">{euro(s.spentTotal)} ausgegeben</span></div>
            {!spendItems.length && <p className="muted small">Noch nichts geplant. <Link to="/planen">Jetzt planen</Link></p>}
            <div className="spendgrid">
              {spendItems.slice(0, 8).map((p) => {
                const spent = s.spentByPlan[p.id] ?? 0;
                return (
                  <Link key={p.id} to="/planen" className="spenditem plain">
                    <span className="row nowrap"><span className="cemoji">{p.emoji}</span><span className="ellipsis">{p.name}</span></span>
                    <span className="cbar"><span className={spent > p.amount_cents ? "over" : ""} style={{ width: `${Math.min(100, p.amount_cents ? (spent / p.amount_cents) * 100 : 0)}%` }} /></span>
                    <span className="muted small">{euro(spent)} / {euro(p.amount_cents)}</span>
                  </Link>
                );
              })}
            </div>
          </section>
        </div>
      </div>

      <div className="dashgrid2">
        <section className="card">
          <h3 className="cardtitle">Alle Geldmittel</h3>
          <div className="monthbody">
            <Donut size={150} stroke={18} parts={[
              { label: "Fixkosten noch fällig", value: o.fixDue, color: FLOW_COLORS.fix },
              { label: "Geplante Ausgaben offen", value: o.spendOpen, color: FLOW_COLORS.spend },
              { label: "Sparen offen", value: o.saveOpen, color: FLOW_COLORS.save },
              { label: "Kreditkarten offen", value: o.cardDue, color: FLOW_COLORS.card },
              { label: "Übrig", value: Math.max(0, o.free), color: FLOW_COLORS.free },
            ]}>
              <small>Übrig</small>
              <strong className={o.free < 0 ? "neg" : ""}><Money cents={o.free} /></strong>
            </Donut>
            <ul className="legend">
              <li>Giro + Bargeld <b>{euro(liquid)}</b></li>
              {o.incomeDue > 0 && <li>Einnahmen erwartet <b>+{euro(o.incomeDue)}</b></li>}
              {o.fixDue > 0 && <li>Fixkosten fällig <b>−{euro(o.fixDue)}</b></li>}
              {o.spendOpen > 0 && <li>Ausgaben offen <b>−{euro(o.spendOpen)}</b></li>}
              {o.saveOpen > 0 && <li>Sparen offen <b>−{euro(o.saveOpen)}</b></li>}
              {o.cardDue > 0 && <li>Kreditkarten <b>−{euro(o.cardDue)}</b></li>}
            </ul>
          </div>
        </section>

        <section className="card">
          <div className="spread"><h3 className="cardtitle">Letzte Buchungen</h3><Link to="/konten" className="small">Alle</Link></div>
          {!bookings.length && <p className="muted small">Noch keine Buchungen.</p>}
          {bookings.slice(0, 7).map((b) => {
            const a = accounts.find((x) => x.id === b.account_id);
            return (
              <div key={b.id} className="accrow">
                <span className="ellipsis"><strong>{b.note}</strong> <span className="muted small">{a?.name ?? "–"} · {dateLabel(b.date)}</span></span>
                <b className={b.amount_cents < 0 ? "neg" : "pos"}>{b.amount_cents > 0 ? "+" : ""}{euro(b.amount_cents)}</b>
              </div>
            );
          })}
        </section>

        <section className="card werkcard">
          <div className="spread">
            <h3 className="cardtitle row nowrap"><img src="./logo-rund.png" alt="" className="werklogo" />Teilewerk</h3>
            <Link to="/teilewerk" className="small">Öffnen</Link>
          </div>
          {werk ? (
            <>
              <div className="accrow"><span>Im Lager</span><b>{lager.length} · {euro(lager.reduce((a, p) => a + p.price_cents, 0))}</b></div>
              <div className="accrow"><span>Reserviert</span><b>{werk.parts.filter((p) => p.status === "reserviert").length}</b></div>
              <div className="accrow"><span>Ohne Rechnung</span><b className={noInvoice ? "neg" : ""}>{noInvoice}</b></div>
              <div className="accrow"><span>Rechnungen {t0.slice(0, 4)}</span><b>{euro(umsatz)}</b></div>
              <div className="row" style={{ marginTop: 10 }}>
                <Link to="/teilewerk/teile/neu" className="btn small">📷 Teil erfassen</Link>
                <Link to="/teilewerk/verkaeufe/neu" className="btn small secondary">Verkauf</Link>
              </div>
            </>
          ) : <p className="muted small">Teilewerk ist nicht verfügbar.</p>}
        </section>
      </div>

      <Sheet open={newAcc} onClose={() => setNewAcc(false)} title="Neues Konto"><AccountForm accounts={accounts} /></Sheet>
    </div>
  );
}

function TodoGroup({ title, right, children }: { title: string; right?: ReactNode; children: ReactNode }) {
  return (
    <div className="todogroup">
      <div className="spread"><span className="todohead">{title}</span>{right}</div>
      {children}
    </div>
  );
}

function Todo({ ok, to, children }: { ok: boolean; to: string; children: ReactNode }) {
  return (
    <Link to={to} className={`todo plain${ok ? " ok" : " open"}`}>
      <span className="todoico" aria-hidden="true">{ok ? "✓" : "!"}</span>{children}
    </Link>
  );
}

/** Einnahmen (Fläche) und Ausgaben (Linie) je Monat als weiche Kurven */
function Chart({ data }: { data: { month: string; income: number; spend: number }[] }) {
  const W = 640, H = 230, L = 46, R = 12, T = 18, B = 26;
  const max = Math.max(1, ...data.flatMap((d) => [d.income, d.spend]));
  const step = niceStep(max / 4);
  const top = Math.ceil(max / step) * step;
  const x = (i: number) => L + (i * (W - L - R)) / Math.max(1, data.length - 1);
  const y = (v: number) => T + (1 - v / top) * (H - T - B);
  const path = (vals: number[]) => {
    const p = vals.map((v, i) => [x(i), y(v)] as const);
    let d = `M${p[0][0]},${p[0][1]}`;
    for (let i = 0; i < p.length - 1; i++) {
      const p0 = p[i - 1] ?? p[i], p1 = p[i], p2 = p[i + 1], p3 = p[i + 2] ?? p2;
      const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
      const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
      d += ` C${c1[0]},${Math.min(H - B, c1[1])} ${c2[0]},${Math.min(H - B, c2[1])} ${p2[0]},${p2[1]}`;
    }
    return d;
  };
  const solid = data.slice(0, -1);
  const inc = path(solid.map((d) => d.income));
  const sp = path(solid.map((d) => d.spend));
  const incAll = path(data.map((d) => d.income));
  const last = data.length - 1;
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
  const empty = data.every((d) => !d.income && !d.spend);
  return (
    <div className="chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={data.map((d) => `${monthLabel(d.month)}: Einnahmen ${euro(d.income)}, Ausgaben ${euro(d.spend)}`).join("; ")}>
        <defs>
          <linearGradient id="incfill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor={FLOW_COLORS.save} stopOpacity=".35" />
            <stop offset="1" stopColor={FLOW_COLORS.save} stopOpacity="0" />
          </linearGradient>
        </defs>
        {!empty && ticks.map((t) => (
          <g key={t}>
            <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="#2A2A2A" />
            <text x={L - 8} y={y(t) + 4} textAnchor="end" className="axis">{t >= 100000 ? `${Math.round(t / 100000)}k` : Math.round(t / 100)}</text>
          </g>
        ))}
        {data.map((d, i) => <text key={d.month} x={x(i)} y={H - 6} textAnchor="middle" className="axis">{monthLabel(d.month).slice(0, 3)}</text>)}
        {!empty && <>
          <path d={`${incAll} L${x(last)},${H - B} L${x(0)},${H - B} Z`} fill="url(#incfill)" />
          <path d={inc} fill="none" stroke={FLOW_COLORS.save} strokeWidth="3" strokeLinecap="round" />
          <path d={sp} fill="none" stroke={FLOW_COLORS.fix} strokeWidth="2.5" strokeLinecap="round" />
          <path d={`M${x(last - 1)},${y(data[last - 1].income)} L${x(last)},${y(data[last].income)}`} stroke={FLOW_COLORS.save} strokeWidth="3" strokeDasharray="5 6" strokeLinecap="round" />
          <path d={`M${x(last - 1)},${y(data[last - 1].spend)} L${x(last)},${y(data[last].spend)}`} stroke={FLOW_COLORS.fix} strokeWidth="2.5" strokeDasharray="5 6" strokeLinecap="round" />
          <text x={x(last) - 8} y={T + 2} textAnchor="end" className="axis">geplant</text>
          <line x1={x(last)} x2={x(last)} y1={T} y2={H - B} stroke="#555" strokeDasharray="3 4" />
          <circle cx={x(last)} cy={y(data[last].income)} r="5" fill="#121212" stroke={FLOW_COLORS.save} strokeWidth="3" />
          <circle cx={x(last)} cy={y(data[last].spend)} r="4.5" fill="#121212" stroke={FLOW_COLORS.fix} strokeWidth="2.5" />
        </>}
        {empty && <text x={W / 2} y={H / 2} textAnchor="middle" className="axis">Noch keine Buchungen</text>}
      </svg>
    </div>
  );
}

function niceStep(v: number) {
  const p = Math.pow(10, Math.floor(Math.log10(Math.max(1, v))));
  const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}
