// Reine Rechenregeln ohne Speicherzugriff. Getestet in test/budget.test.ts.
import { addMonths } from "./format";
import type { Account, Booking, PlanItem, Recurring, Settings } from "./types";

export const isYearly = (r: Recurring) => r.interval === "jahr";
/** Monatlicher Anteil: jährliche Kosten zählen mit 1/12 in jeden Monat. */
export const monthlyShare = (r: Recurring) => (isYearly(r) ? Math.round(r.amount_cents / 12) : r.amount_cents);
export const yearlyAmount = (r: Recurring) => (isYearly(r) ? r.amount_cents : r.amount_cents * 12);

// --- Budgetmonat ---

/**
 * Gehaltstag, mit dem der Budgetmonat beginnt. Ohne eigene Einstellung: der Tag des ersten Gehalts,
 * wenn er in der zweiten Monatshälfte liegt (dann ist das Gehalt fürs nächste Monat gedacht).
 */
export function effectivePayday(settings: Settings, recurring: Recurring[]): number | null {
  if (settings.payday !== undefined) return settings.payday;
  const salary = recurring.filter((r) => r.active && r.type === "einnahme" && !isYearly(r)).sort((a, b) => b.amount_cents - a.amount_cents)[0];
  return salary && salary.day >= 15 ? salary.day : null;
}

const pad = (n: number) => String(n).padStart(2, "0");
const lastDay = (month: string) => { const [y, m] = month.split("-").map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); };
const dayIn = (month: string, day: number) => `${month}-${pad(Math.min(day, lastDay(month)))}`;

/** Zu welchem Budgetmonat ein Tag gehört. Mit Gehaltstag 26: der 26.11. gehört schon zum Dezember. */
export function budgetMonthOf(date: string, payday: number | null): string {
  const m = date.slice(0, 7);
  const d = Number(date.slice(8, 10));
  return payday && d >= Math.min(payday, lastDay(m)) ? addMonths(m, 1) : m;
}

/** Erster und letzter Tag eines Budgetmonats */
export function periodOf(month: string, payday: number | null): { start: string; end: string } {
  if (!payday) return { start: `${month}-01`, end: dayIn(month, 31) };
  const start = dayIn(addMonths(month, -1), payday);
  const next = new Date(`${dayIn(month, payday)}T12:00:00Z`);
  next.setUTCDate(next.getUTCDate() - 1);
  return { start, end: next.toISOString().slice(0, 10) };
}

/** Tag, an dem ein Eintrag im Budgetmonat fällig ist. Jährliche Einträge nur in ihrem Monat, sonst null. */
export function recurringDate(r: Recurring, month: string, payday: number | null): string | null {
  const cal = payday && r.day >= payday ? addMonths(month, -1) : month;
  if (isYearly(r) && Number(cal.slice(5, 7)) !== (r.month_of_year ?? 1)) return null;
  return dayIn(cal, r.day);
}

export const recKey = (month: string, id: number) => `rec:${month}:${id}`;

/** Fällige, noch nicht gebuchte Einträge eines Budgetmonats */
export function dueRecurring(recurring: Recurring[], month: string, payday: number | null, today: string, startDate: string, done: Set<string>) {
  const out: { r: Recurring; date: string }[] = [];
  for (const r of recurring) {
    if (!r.active) continue;
    const date = recurringDate(r, month, payday);
    if (!date || date > today || date <= startDate || done.has(recKey(month, r.id))) continue;
    out.push({ r, date });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

export type RecStatus = { kind: "gebucht" | "kontostand" | "faellig" | "nicht"; date: string | null };

export function recurringStatus(r: Recurring, month: string, payday: number | null, startDate: string | null, done: Set<string>): RecStatus {
  const date = recurringDate(r, month, payday);
  if (!date) return { kind: "nicht", date: null };
  if (done.has(recKey(month, r.id))) return { kind: "gebucht", date };
  if (startDate && date <= startDate) return { kind: "kontostand", date };
  return { kind: "faellig", date };
}

// --- Monatsrechnung ---

export interface MonthSummary {
  income: number;
  /** Monatliche Fixkosten plus 1/12 der jährlichen */
  fixed: number;
  fixedYearlyShare: number;
  free: number;
  /** Geplante Ausgaben, die diesen Monat vom Gehalt bezahlt werden (ohne Kreditkarten-Posten) */
  plannedSpend: number;
  plannedSave: number;
  /** Diesen Monat per Kreditkarte geplant – zählt erst im Folgemonat */
  cardDeferred: number;
  /** Kreditkarte: diesen Monat an die Karten gezahlt – oder, solange noch nicht bezahlt, das Minus zu Beginn des Monats */
  cardCarry: number;
  /** Ausgaben ohne Planposten in diesem Monat, von Konto oder Bargeld (Kreditkarte zählt über cardCarry) */
  unplanned: number;
  /** Was über das geplante Gehalt hinaus reingekommen ist (Rückzahlungen, Geldgeschenke …) */
  extraIncome: number;
  /** Einzelposten hinter jeder Zeile der Gehaltsrechnung, zum Antippen */
  details: Record<string, DetailRow[]>;
  rest: number;
  spentByPlan: Record<number, number>;
  spentTotal: number;
}

/** Planposten, die per Kreditkarte bezahlt werden */
export const isCardItem = (p: PlanItem, accounts: Account[]) => p.type === "ausgabe" && accounts.some((a) => a.id === p.account_id && a.kind === "kredit");

/** Eine Auszahlung vom Konto, mit der eine Kreditkarte ausgeglichen wurde (z. B. „Kreditkarte“, „Advanzia“). Zählt nicht als Ausgabe. */
export function isCardSettlement(b: Booking, accounts: Account[]): boolean {
  if (b.kind !== "auszahlung" || accounts.some((a) => a.id === b.account_id && a.kind === "kredit")) return false;
  const note = b.note.toLowerCase();
  return /kreditkarte|credit ?card/.test(note) || accounts.some((a) => a.kind === "kredit" && a.name.trim() && note.includes(a.name.trim().toLowerCase()));
}

/** Ungeplante Ausgaben eines Budgetmonats: Auszahlungen von Konto oder Bargeld ohne Planposten. Kreditkarte und Kartenausgleich zählen hier nicht. */
export function unplannedBookings(bookings: Booking[], accounts: Account[], month: string, payday: number | null): Booking[] {
  const isCard = (id: number) => accounts.some((a) => a.id === id && a.kind === "kredit");
  return bookings
    .filter((b) => b.kind === "auszahlung" && b.amount_cents < 0 && !isCard(b.account_id) && !isCardSettlement(b, accounts) && budgetMonthOf(b.date, payday) === month)
    .sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
}

export interface DetailRow { label: string; sub?: string; cents: number }

export function monthSummary(recurring: Recurring[], plan: PlanItem[], bookings: Booking[], month: string, accounts: Account[] = [], payday: number | null = null): MonthSummary {
  const active = recurring.filter((r) => r.active);
  const income = active.filter((r) => r.type === "einnahme").reduce((a, r) => a + monthlyShare(r), 0);
  const viaCard = (r: Recurring) => accounts.some((a) => a.id === r.account_id && a.kind === "kredit");
  // Fixkosten, die über die Kreditkarte laufen, gehen erst mit der Kartenabrechnung vom Konto: sie zählen bei der Kreditkarte.
  const fixed = active.filter((r) => r.type === "fix" && !viaCard(r)).reduce((a, r) => a + monthlyShare(r), 0);
  const fixedYearlyShare = active.filter((r) => r.type === "fix" && isYearly(r) && !viaCard(r)).reduce((a, r) => a + monthlyShare(r), 0);
  const items = plan.filter((p) => p.month === month);
  const ids = new Set(items.map((p) => p.id));
  const spentByPlan: Record<number, number> = {};
  let spentTotal = 0;
  for (const b of bookings) {
    if (b.kind !== "plan" || b.plan_id == null) continue;
    if (ids.has(b.plan_id)) {
      spentByPlan[b.plan_id] = (spentByPlan[b.plan_id] ?? 0) - b.amount_cents;
      spentTotal -= b.amount_cents;
    }
  }
  // Ein Posten zählt mit dem Geplanten – oder mit mehr, wenn schon mehr ausgegeben wurde.
  const counted = (p: PlanItem, spent: Record<number, number>) => Math.max(p.amount_cents, spent[p.id] ?? 0);
  const spendItems = items.filter((p) => p.type === "ausgabe");
  const plannedSpend = spendItems.filter((p) => !isCardItem(p, accounts)).reduce((a, p) => a + counted(p, spentByPlan), 0);
  const cardDeferred = spendItems.filter((p) => isCardItem(p, accounts)).reduce((a, p) => a + counted(p, spentByPlan), 0);
  // Echte Buchungen dieses Budgetmonats, damit „Übrig“ zu den Kontoständen passt.
  const isCard = (id: number) => accounts.some((a) => a.id === id && a.kind === "kredit");
  const inMonth = bookings.filter((b) => budgetMonthOf(b.date, payday) === month);
  function inMonthNonCard() { return inMonth.filter((b) => !isCard(b.account_id)); }
  const unplannedList = [...unplannedBookings(bookings, accounts, month, payday),
    ...inMonthNonCard().filter((b) => b.kind === "korrektur" && b.amount_cents < 0)];
  const unplanned = -unplannedList.reduce((a, b) => a + b.amount_cents, 0);
  // Alles, was auf Konto oder Bargeld reinkam – auch Startguthaben und Korrekturen, damit „Übrig“ zu den Kontoständen passt.
  const receivedList = inMonth.filter((b) => (b.kind === "einzahlung" || b.kind === "gehalt" || b.kind === "korrektur") && b.amount_cents > 0 && !isCard(b.account_id));
  const received = receivedList.reduce((a, b) => a + b.amount_cents, 0);
  const extraIncome = Math.max(0, received - income);
  // Kreditkarte zählt erst im Folgemonat: abgezogen wird das Minus, das zu Beginn dieses Monats auf der Karte stand.
  // Was in diesem Monat per Karte bezahlt wird, kommt erst im nächsten Monat dran.
  const cardRows: DetailRow[] = accounts.filter((a) => a.kind === "kredit").map((a) => {
    const later = bookings.filter((b) => b.account_id === a.id && budgetMonthOf(b.date, payday) >= month).reduce((x, b) => x + b.amount_cents, 0);
    return { label: a.name, sub: "Minus zu Beginn des Monats", cents: Math.max(0, -(a.balance_cents - later)) };
  }).filter((r) => r.cents > 0);
  const startDebt = cardRows.reduce((a, r) => a + r.cents, 0);
  // Diesen Monat tatsächlich an die Karten gezahlt: Ausgleich per Auszahlung („Kreditkarte“) oder Umbuchung auf die Karte.
  const paidList = inMonth.filter((b) => (isCardSettlement(b, accounts) && b.amount_cents < 0) || (b.kind === "umbuchung" && b.amount_cents > 0 && isCard(b.account_id)));
  const paidToCards = paidList.reduce((a, b) => a + Math.abs(b.amount_cents), 0);
  // Geplant wird mit dem Minus vom Monatsanfang; ist schon mehr bezahlt, zählt das Bezahlte.
  const cardCarry = Math.max(startDebt, paidToCards);
  const plannedSave = items.filter((p) => p.type === "sparen").reduce((a, p) => a + p.amount_cents, 0);
  const free = income - fixed;
  // Einnahmen (+ weitere) − Fixkosten − Sparen − Kreditkarte − geplante Ausgaben vom Konto − ungeplante Ausgaben
  const accName = (id: number | null) => accounts.find((a) => a.id === id)?.name ?? "";
  const dayLabel = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.`;
  const details: Record<string, DetailRow[]> = {
    income: active.filter((r) => r.type === "einnahme").map((r) => ({ label: r.name, sub: isYearly(r) ? "jährlich, anteilig" : accName(r.account_id), cents: monthlyShare(r) })),
    extra: receivedList.map((b) => ({ label: b.note || "Einzahlung", sub: `${dayLabel(b.date)} · ${accName(b.account_id)}`, cents: b.amount_cents })),
    fix: active.filter((r) => r.type === "fix" && !viaCard(r)).sort((a, b) => monthlyShare(b) - monthlyShare(a))
      .map((r) => ({ label: r.name, sub: isYearly(r) ? `jährlich ${(r.amount_cents / 100).toFixed(2).replace(".", ",")} €, anteilig` : accName(r.account_id), cents: monthlyShare(r) })),
    save: items.filter((p) => p.type === "sparen").map((p) => ({ label: `${p.emoji} ${p.name}`, cents: p.amount_cents })),
    card: paidToCards >= startDebt && paidToCards > 0
      ? paidList.map((b) => ({ label: b.note || "Kartenausgleich", sub: `${dayLabel(b.date)} · ${isCard(b.account_id) ? `auf ${accName(b.account_id)}` : `von ${accName(b.account_id)}`}`, cents: Math.abs(b.amount_cents) }))
      : cardRows,
    spend: spendItems.filter((p) => !isCardItem(p, accounts)).sort((a, b) => counted(b, spentByPlan) - counted(a, spentByPlan)).map((p) => {
      const spent = spentByPlan[p.id] ?? 0;
      const euroS = (c: number) => (c / 100).toFixed(2).replace(".", ",");
      return { label: `${p.emoji} ${p.name}`, sub: `${euroS(spent)} € von ${euroS(p.amount_cents)} € ausgegeben`, cents: counted(p, spentByPlan) };
    }),
    unplanned: unplannedList.map((b) => ({ label: b.note || (b.kind === "korrektur" ? "Korrektur" : "Ausgabe"), sub: `${dayLabel(b.date)} · ${accName(b.account_id)}`, cents: -b.amount_cents })),
  };
  return { income, fixed, fixedYearlyShare, free, plannedSpend, plannedSave, cardDeferred, cardCarry, unplanned, extraIncome, details,
    rest: income + extraIncome - fixed - plannedSave - cardCarry - plannedSpend - unplanned, spentByPlan, spentTotal };
}

/** Echte Einnahmen und Ausgaben je Budgetmonat aus den Buchungen (für das Diagramm am PC). Umbuchungen und Sparen zählen nicht. */
export function monthHistory(bookings: Booking[], month: string, payday: number | null, count = 8) {
  const months = Array.from({ length: count }, (_, i) => addMonths(month, i - count + 1));
  const idx = new Map(months.map((m, i) => [m, i]));
  const income = months.map(() => 0);
  const spend = months.map(() => 0);
  for (const b of bookings) {
    const i = idx.get(budgetMonthOf(b.date, payday));
    if (i === undefined) continue;
    if (b.amount_cents > 0 && (b.kind === "gehalt" || b.kind === "einzahlung")) income[i] += b.amount_cents;
    else if (b.amount_cents < 0 && (b.kind === "fix" || b.kind === "plan" || b.kind === "auszahlung")) spend[i] -= b.amount_cents;
  }
  return months.map((m, i) => ({ month: m, income: income[i], spend: spend[i] }));
}

/** Fixkosten aufs Jahr gerechnet */
export function yearlyFixed(recurring: Recurring[]) {
  const fix = recurring.filter((r) => r.active && r.type === "fix");
  const monthly = fix.filter((r) => !isYearly(r)).reduce((a, r) => a + r.amount_cents * 12, 0);
  const yearly = fix.filter(isYearly).reduce((a, r) => a + r.amount_cents, 0);
  return { monthly, yearly, total: monthly + yearly };
}

export function netWorth(accounts: Account[]): number {
  return accounts.reduce((a, x) => a + x.balance_cents, 0);
}

export function totalsByKind(accounts: Account[]) {
  const sum = (k: Account["kind"]) => accounts.filter((a) => a.kind === k).reduce((s, a) => s + a.balance_cents, 0);
  return { giro: sum("giro"), spar: sum("spar"), kredit: sum("kredit"), bargeld: sum("bargeld") };
}

export const ratio = (part: number, whole: number) => (whole <= 0 ? 0 : Math.max(0, Math.min(1, part / whole)));

// --- Gesamte Geldmittel und Sicht pro Konto ---

export const isLiquid = (a: Account) => a.kind === "giro" || a.kind === "bargeld";

/** Offener Betrag einer Kreditkarte (positiv = zu begleichen) */
export const cardDue = (a: Account) => (a.kind === "kredit" ? Math.max(0, -a.balance_cents) : 0);

/** Konto, das eine Ausgabe am Ende trägt: bei Kreditkarten das Ausgleichskonto */
export function payingAccount(accounts: Account[], id: number | null): number | null {
  const a = accounts.find((x) => x.id === id);
  if (!a) return null;
  return a.kind === "kredit" ? a.settle_account_id ?? null : a.id;
}

export interface Outlook {
  account: Account | null;
  balance: number;
  incomeDue: number;
  fixDue: number;
  spendOpen: number;
  saveOpen: number;
  /** Kreditkarte: diesen Monat auszugleichen (Käufe aus früheren Monaten) */
  cardDue: number;
  /** Nur zur Info: wird erst im Folgemonat abgebucht (Käufe und Kreditkarten-Planung dieses Monats) */
  cardNext: number;
  /** Was nach allem Geplanten übrig bleibt */
  free: number;
}

export function outlook(args: {
  accounts: Account[]; recurring: Recurring[]; plan: PlanItem[]; bookings: Booking[];
  month: string; payday: number | null; startDate: string | null; done: Set<string>;
}): { rows: Outlook[]; total: Outlook } {
  const { accounts, recurring, plan, bookings, month, payday, startDate, done } = args;
  const s = monthSummary(recurring, plan, bookings, month, accounts, payday);
  const period = periodOf(month, payday);
  const rows = new Map<number | null, Outlook>();
  const row = (id: number | null): Outlook => {
    if (!rows.has(id)) {
      const a = accounts.find((x) => x.id === id) ?? null;
      rows.set(id, { account: a, balance: a ? a.balance_cents : 0, incomeDue: 0, fixDue: 0, spendOpen: 0, saveOpen: 0, cardDue: 0, cardNext: 0, free: 0 });
    }
    return rows.get(id)!;
  };
  accounts.filter(isLiquid).forEach((a) => row(a.id));
  for (const r of recurring) {
    if (!r.active) continue;
    const st = recurringStatus(r, month, payday, startDate, done);
    if (st.kind !== "faellig") continue;
    const target = row(payingAccount(accounts, r.account_id));
    if (r.type === "einnahme") target.incomeDue += r.amount_cents; else target.fixDue += r.amount_cents;
  }
  for (const p of plan) {
    if (p.month !== month) continue;
    if (p.type === "ausgabe") {
      const open = Math.max(0, p.amount_cents - (s.spentByPlan[p.id] ?? 0));
      if (!open) continue;
      if (isCardItem(p, accounts)) row(payingAccount(accounts, p.account_id)).cardNext += open;
      else row(payingAccount(accounts, p.account_id)).spendOpen += open;
    } else if (!p.done && p.account_id) {
      const src = accounts.find((a) => a.id === p.account_id);
      if (src && isLiquid(src)) row(src.id).saveOpen += p.amount_cents;
    }
  }
  for (const c of accounts) {
    const debt = cardDue(c);
    if (!debt) continue;
    // Käufe in diesem Budgetmonat werden erst im Folgemonat ausgeglichen
    const thisPeriod = bookings.filter((b) => b.account_id === c.id && b.amount_cents < 0 && b.kind !== "korrektur" && b.date >= period.start && b.date <= period.end)
      .reduce((a, b) => a - b.amount_cents, 0);
    const later = Math.min(debt, thisPeriod);
    const r = row(c.settle_account_id ?? null);
    r.cardDue += debt - later;
    r.cardNext += later;
  }
  const list = [...rows.values()].filter((r) => r.account || r.spendOpen || r.cardDue || r.cardNext || r.fixDue || r.incomeDue);
  for (const r of list) r.free = r.balance + r.incomeDue - r.fixDue - r.spendOpen - r.saveOpen - r.cardDue;
  const total: Outlook = { account: null, balance: 0, incomeDue: 0, fixDue: 0, spendOpen: 0, saveOpen: 0, cardDue: 0, cardNext: 0, free: 0 };
  for (const r of list) for (const k of ["balance", "incomeDue", "fixDue", "spendOpen", "saveOpen", "cardDue", "cardNext", "free"] as const) total[k] += r[k];
  return { rows: list, total };
}

// --- Emoji-Gruppen ---

export interface GroupSum { emoji: string; name: string; plannedMonth: number; spentMonth: number; spentYear: number; items: number }

/** Summen je Emoji: geplant und ausgegeben im Monat, ausgegeben im Jahr des Monats */
export function groupSums(plan: PlanItem[], bookings: Booking[], month: string, names: Record<string, string>): GroupSum[] {
  const byId = new Map(plan.map((p) => [p.id, p]));
  const map = new Map<string, GroupSum>();
  const g = (emoji: string) => {
    if (!map.has(emoji)) map.set(emoji, { emoji, name: names[emoji] ?? "", plannedMonth: 0, spentMonth: 0, spentYear: 0, items: 0 });
    return map.get(emoji)!;
  };
  for (const p of plan) {
    if (p.type !== "ausgabe" || p.month !== month) continue;
    const x = g(p.emoji);
    x.plannedMonth += p.amount_cents;
    x.items++;
  }
  const year = month.slice(0, 4);
  for (const b of bookings) {
    if (b.kind !== "plan" || b.plan_id == null) continue;
    const p = byId.get(b.plan_id);
    if (!p || p.type !== "ausgabe") continue;
    if (p.month.slice(0, 4) === year) g(p.emoji).spentYear -= b.amount_cents;
    if (p.month === month) g(p.emoji).spentMonth -= b.amount_cents;
  }
  return [...map.values()].sort((a, b) => b.plannedMonth - a.plannedMonth || b.spentYear - a.spentYear);
}
