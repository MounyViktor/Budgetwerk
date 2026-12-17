import { beforeEach, describe, expect, it } from "vitest";
import { budgetMonthOf, monthSummary, periodOf, recurringDate, yearlyFixed } from "../src/lib/budget";
import { resetForTests } from "../src/lib/db";
import { parseEuro } from "../src/lib/format";
import { loadAll } from "../src/lib/load";
import { executeSaving, saveAccount, savePlanItem, saveRecurring, saveSettings, spendOnPlan, syncRecurring, transfer } from "../src/lib/store";
import type { Recurring } from "../src/lib/types";

describe("parseEuro", () => {
  it("liest deutsche und englische Schreibweisen", () => {
    expect(parseEuro("12,50")).toBe(1250);
    expect(parseEuro("1.250,00")).toBe(125000);
    expect(parseEuro("1.250")).toBe(125000);
    expect(parseEuro("12.5")).toBe(1250);
    expect(parseEuro("-3")).toBe(-300);
    expect(parseEuro("abc")).toBeNull();
  });
});

const rec = (type: Recurring["type"], amount: number, extra: Partial<Recurring> = {}): Recurring =>
  ({ id: Math.floor(Math.random() * 1e9), type, name: type, amount_cents: amount, account_id: 1, day: 1, category: "x", active: true, ...extra });

describe("Budgetmonat", () => {
  it("zählt das Gehalt ab dem Gehaltstag für den Folgemonat", () => {
    expect(budgetMonthOf("2026-11-26", 26)).toBe("2026-12");
    expect(budgetMonthOf("2026-11-25", 26)).toBe("2026-11");
    expect(budgetMonthOf("2026-11-26", null)).toBe("2026-11");
    expect(periodOf("2026-12", 26)).toEqual({ start: "2026-11-26", end: "2026-12-25" });
    expect(recurringDate(rec("einnahme", 1, { day: 26 }), "2026-12", 26)).toBe("2026-11-26");
    expect(recurringDate(rec("fix", 1, { day: 3 }), "2026-12", 26)).toBe("2026-12-03");
  });
  it("bucht jährliche Kosten nur in ihrem Monat", () => {
    const r = rec("fix", 1, { interval: "jahr", month_of_year: 3, day: 15 });
    expect(recurringDate(r, "2027-03", null)).toBe("2027-03-15");
    expect(recurringDate(r, "2027-04", null)).toBeNull();
  });
});

describe("Monatsrechnung", () => {
  it("rechnet jährliche Fixkosten mit 1/12 ein", () => {
    const r = [rec("einnahme", 300000), rec("fix", 100000), rec("fix", 60000, { interval: "jahr", month_of_year: 1 }), rec("fix", 5000, { active: false })];
    const s = monthSummary(r, [
      { id: 1, month: "2026-11", type: "ausgabe", name: "a", emoji: "", amount_cents: 40000, account_id: 1, target_account_id: null, done: false },
    ], [{ id: 1, account_id: 1, date: "2026-11-02", amount_cents: -1234, note: "", kind: "plan", plan_id: 1 }], "2026-11");
    expect(s.fixed).toBe(105000);
    expect(s.free).toBe(195000);
    expect(s.rest).toBe(155000);
    expect(s.spentByPlan[1]).toBe(1234);
    expect(yearlyFixed(r)).toEqual({ monthly: 1200000, yearly: 60000, total: 1260000 });
  });
});

describe("Buchungen", () => {
  beforeEach(resetForTests);
  it("bucht ab dem Start automatisch, ohne das schon erhaltene Gehalt doppelt zu zählen", async () => {
    const giro = await saveAccount({ name: "Giro", bank: "sparkasse", kind: "giro", balance_cents: 250000 });
    const spar = await saveAccount({ name: "Spar", bank: "ing", kind: "spar", balance_cents: 0 });
    await saveRecurring({ type: "einnahme", name: "Gehalt", amount_cents: 200000, account_id: giro, day: 26, category: "Gehalt", active: true });
    await saveRecurring({ type: "fix", name: "Miete", amount_cents: 80000, account_id: giro, day: 1, category: "Wohnen", active: true });
    await saveRecurring({ type: "fix", name: "Kfz", amount_cents: 36000, account_id: giro, day: 10, category: "Mobilität", active: true, interval: "jahr", month_of_year: 1 });
    expect(await syncRecurring("2026-11-26")).toBe(0); // Start: Gehalt vom 26.11. steckt schon im Kontostand
    expect((await loadAll()).month).toBe("2026-12");
    expect(await syncRecurring("2026-12-02")).toBe(1); // Miete 1.12.
    expect(await syncRecurring("2026-12-02")).toBe(0); // nicht doppelt
    expect(await syncRecurring("2027-01-12")).toBe(3); // Gehalt 26.12., Miete 1.1., Kfz 10.1.
    let d = await loadAll();
    expect(d.accounts.find((a) => a.id === giro)!.balance_cents).toBe(250000 - 80000 + 200000 - 80000 - 36000);

    await saveSettings({ payday: null });
    await savePlanItem({ month: "2027-01", type: "sparen", name: "Topf", emoji: "🐷", amount_cents: 30000, account_id: giro, target_account_id: spar, done: false });
    await savePlanItem({ month: "2027-01", type: "ausgabe", name: "Essen", emoji: "🛒", amount_cents: 20000, account_id: giro, target_account_id: null, done: false });
    d = await loadAll();
    await executeSaving(d.plan.find((p) => p.type === "sparen")!);
    await spendOnPlan(d.plan.find((p) => p.type === "ausgabe")!, 4500, giro, "");
    await transfer(giro, spar, 500, "");
    d = await loadAll();
    expect(d.accounts.find((a) => a.id === spar)!.balance_cents).toBe(30500);
    expect(d.plan.find((p) => p.type === "sparen")!.done).toBe(true);
  });
});

import { groupSums, outlook } from "../src/lib/budget";
import type { Account, PlanItem } from "../src/lib/types";

describe("Kreditkarte und Gruppen", () => {
  const acc = (id: number, kind: Account["kind"], bal: number, extra: Partial<Account> = {}): Account =>
    ({ id, name: String(id), bank: "sparkasse", kind, balance_cents: bal, created_at: "", ...extra });
  const item = (id: number, emoji: string, amount: number, account_id: number): PlanItem =>
    ({ id, month: "2026-12", type: "ausgabe", name: "x", emoji, amount_cents: amount, account_id, target_account_id: null, done: false });
  it("reserviert Kreditkarten-Ausgaben beim Ausgleichskonto", () => {
    const accounts = [acc(1, "giro", 100000), acc(2, "kredit", -18000, { settle_account_id: 1 })];
    const plan = [item(1, "🎁", 30000, 1)];
    const bookings = [{ id: 1, account_id: 2, date: "2026-12-01", amount_cents: -18000, note: "", kind: "plan" as const, plan_id: 1 }];
    // Im Dezember gekauft: Ausgleich erst im Januar
    const dez = outlook({ accounts, recurring: [], plan, bookings, month: "2026-12", payday: null, startDate: null, done: new Set() });
    const g1 = dez.rows.find((r) => r.account?.id === 1)!;
    expect([g1.spendOpen, g1.cardDue, g1.cardNext, g1.free]).toEqual([12000, 0, 18000, 88000]);
    // Im Januar ist der Ausgleich fällig
    const jan = outlook({ accounts, recurring: [], plan, bookings, month: "2027-01", payday: null, startDate: null, done: new Set() });
    const g2 = jan.rows.find((r) => r.account?.id === 1)!;
    expect([g2.cardDue, g2.free]).toEqual([18000, 82000]);
  });
  it("rechnet Emoji-Gruppen zusammen", () => {
    const plan = [item(1, "🎁", 20000, 1), item(2, "🎁", 10000, 1), item(3, "🛒", 5000, 1)];
    const bookings = [{ id: 1, account_id: 1, date: "2026-12-01", amount_cents: -7000, note: "", kind: "plan" as const, plan_id: 2 }];
    const g = groupSums(plan, bookings, "2026-12", { "🎁": "Geschenke" });
    expect(g[0]).toMatchObject({ emoji: "🎁", name: "Geschenke", plannedMonth: 30000, spentMonth: 7000, spentYear: 7000, items: 2 });
  });
});

describe("Kreditkarte geplant", () => {
  const acc = (id: number, kind: Account["kind"], bal: number, extra: Partial<Account> = {}): Account =>
    ({ id, name: String(id), bank: "sparkasse", kind, balance_cents: bal, created_at: "", ...extra });
  const it2 = (id: number, month: string, amount: number, account_id: number): PlanItem =>
    ({ id, month, type: "ausgabe", name: "x", emoji: "🎁", amount_cents: amount, account_id, target_account_id: null, done: false });
  it("Kreditkarte zählt erst im Folgemonat mit dem Minus vom Monatsanfang", () => {
    const r = [{ id: 1, type: "einnahme" as const, name: "G", amount_cents: 200000, account_id: 1, day: 26, category: "", active: true }];
    const card = (bal: number) => [acc(1, "giro", 100000), acc(2, "kredit", bal, { settle_account_id: 1 })];
    const pay = (id: number, date: string, amount_cents: number) => ({ id, account_id: 2, date, amount_cents, note: "", kind: "auszahlung" as const, plan_id: null });
    // Im Dezember (26.11.–25.12.) 300 € per Karte: zählt im Dezember nicht …
    const bookings = [pay(1, "2026-12-05", -30000)];
    const dez = monthSummary(r, [], bookings, "2026-12", card(-30000), 26);
    expect([dez.cardCarry, dez.rest]).toEqual([0, 200000]);
    // … sondern im Januar
    const jan = monthSummary(r, [], bookings, "2027-01", card(-30000), 26);
    expect(jan.cardCarry).toBe(30000);
    // Im Januar wird ausgeglichen und neu per Karte gezahlt: Januar zieht weiter die 300 € vom Monatsanfang ab
    const more = [...bookings, { ...pay(2, "2026-12-28", 30000), kind: "umbuchung" as const }, pay(3, "2027-01-02", -5000)];
    expect(monthSummary(r, [], more, "2027-01", card(-5000), 26).cardCarry).toBe(30000);
    // Guthaben auf der Karte zählt nicht
    expect(monthSummary(r, [], [], "2027-01", [acc(2, "kredit", 5000)], 26).cardCarry).toBe(0);
  });
  it("passt zu den Kontoständen: Kartenausgleich und Umbuchung auf die Karte zählen, Karten-Fixkosten bei der Karte", () => {
    const accounts = [acc(1, "giro", 0), acc(2, "kredit", -10000), acc(3, "giro", 0)];
    const r = [
      { id: 1, type: "einnahme" as const, name: "G", amount_cents: 200000, account_id: 1, day: 26, category: "", active: true },
      { id: 2, type: "fix" as const, name: "Miete", amount_cents: 50000, account_id: 1, day: 1, category: "", active: true },
      { id: 3, type: "fix" as const, name: "Abo", amount_cents: 2200, account_id: 2, day: 1, category: "", active: true },
    ];
    const bk = (id: number, account_id: number, date: string, amount_cents: number, kind: "auszahlung" | "einzahlung" | "fix" | "umbuchung" | "korrektur", note = "") =>
      ({ id, account_id, date, amount_cents, note, kind, plan_id: null });
    const bookings = [
      bk(1, 1, "2026-11-26", 200030, "einzahlung", "Gehalt"),
      bk(2, 3, "2026-11-26", 5000, "korrektur", "Startguthaben"),
      bk(3, 1, "2026-11-27", -68200, "auszahlung", "Kreditkarte"), // Kartenausgleich
      bk(4, 3, "2026-12-04", -2200, "umbuchung"), bk(5, 2, "2026-12-04", 2200, "umbuchung"), // Umbuchung auf die Karte
      bk(6, 1, "2026-12-05", -4500, "auszahlung", "Döner"),
      bk(7, 2, "2026-12-06", -7800, "auszahlung", "Temu"), // per Karte: erst nächsten Monat
      bk(8, 2, "2026-12-01", -2200, "fix", "Abo"),
      bk(9, 1, "2026-12-01", -50000, "fix", "Miete"),
      bk(10, 1, "2026-12-02", -10000, "umbuchung"), bk(11, 3, "2026-12-02", 10000, "umbuchung"), // zwischen eigenen Konten: neutral
    ];
    const s = monthSummary(r, [], bookings, "2026-12", accounts, 26);
    expect([s.fixed, s.cardCarry, s.unplanned, s.extraIncome]).toEqual([50000, 70400, 4500, 5030]);
    // Übrig = was auf Konto und Bargeld liegt (Konten 1 und 3), wenn alles Geplante bezahlt ist
    const balances = bookings.filter((b) => b.account_id !== 2).reduce((a, b) => a + b.amount_cents, 0);
    expect(s.rest).toBe(balances);
    expect(s.details.card.map((d) => d.cents)).toEqual([68200, 2200]);
  });
  it("Gehaltsrechnung: Einnahmen − Fixkosten − Sparen − Kreditkarte Vormonat − Ausgaben vom Konto", () => {
    const accounts = [acc(1, "giro", 100000), acc(2, "kredit", -35000, { settle_account_id: 1 })];
    const r = [
      { id: 1, type: "einnahme" as const, name: "G", amount_cents: 300000, account_id: 1, day: 1, category: "", active: true },
      { id: 2, type: "fix" as const, name: "Miete", amount_cents: 100000, account_id: 1, day: 1, category: "", active: true },
    ];
    const save: PlanItem = { id: 9, month: "2027-01", type: "sparen", name: "S", emoji: "🐷", amount_cents: 40000, account_id: 1, target_account_id: null, done: false };
    // Karte steht mit 35.000 im Minus → so viel geht ab
    const plan = [it2(1, "2026-12", 30000, 2), it2(2, "2027-01", 20000, 1), it2(3, "2027-01", 15000, 2), save];
    const bookings = [
      { id: 1, account_id: 2, date: "2026-12-10", amount_cents: -35000, note: "", kind: "plan" as const, plan_id: 1 },
      { id: 2, account_id: 1, date: "2027-01-10", amount_cents: -25000, note: "", kind: "plan" as const, plan_id: 2 },
    ];
    const jan = monthSummary(r, plan, bookings, "2027-01", accounts);
    expect([jan.income, jan.fixed, jan.plannedSave, jan.cardCarry, jan.plannedSpend]).toEqual([300000, 100000, 40000, 35000, 25000]);
    expect(jan.rest).toBe(300000 - 100000 - 40000 - 35000 - 25000);
  });
});
