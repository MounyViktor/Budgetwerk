// Reine Regeln für Aufgaben und Zeitplanung, ohne Speicherzugriff. Getestet in test/tasks.test.ts.
import type { Repeat, Task } from "./types";

const pad = (n: number) => String(n).padStart(2, "0");
const toDate = (d: string) => new Date(`${d}T12:00:00Z`);
const fromDate = (x: Date) => x.toISOString().slice(0, 10);

export function addDays(date: string, n: number): string {
  const x = toDate(date);
  x.setUTCDate(x.getUTCDate() + n);
  return fromDate(x);
}

/** 0 = Montag … 6 = Sonntag */
export const weekday = (date: string) => (toDate(date).getUTCDay() + 6) % 7;
export const weekStart = (date: string) => addDays(date, -weekday(date));
export const WEEKDAYS = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"];
export const WD_SHORT = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];

export function addMonthsClamped(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1 + n, 1, 12));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0, 12)).getUTCDate();
  first.setUTCDate(Math.min(d, last));
  return fromDate(first);
}

export function nextDate(date: string, repeat: Repeat): string | null {
  switch (repeat) {
    case "taeglich": return addDays(date, 1);
    case "werktags": { let x = addDays(date, 1); while (weekday(x) > 4) x = addDays(x, 1); return x; }
    case "woechentlich": return addDays(date, 7);
    case "monatlich": return addMonthsClamped(date, 1);
    case "jaehrlich": return addMonthsClamped(date, 12);
    default: return null;
  }
}

export const REPEAT_LABEL: Record<Repeat, string> = {
  nie: "Nie", taeglich: "Täglich", werktags: "Werktags", woechentlich: "Wöchentlich", monatlich: "Monatlich", jaehrlich: "Jährlich",
};

export const minutesOf = (time: string) => { const [h, m] = time.split(":").map(Number); return h * 60 + m; };
export const timeOf = (min: number) => `${pad(Math.floor(min / 60) % 24)}:${pad(min % 60)}`;

export function durationLabel(min: number | null | undefined): string {
  if (!min) return "";
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60), m = min % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

// --- Schnelleingabe ---

export interface Quick { title: string; date: string | null; duration: number | null; priority: 0 | 1 | 2 | 3; project: string | null }

/**
 * Liest z. B. "Steuer machen morgen 1h !! #privat" →
 * Titel "Steuer machen", morgen, 60 min, Priorität mittel, Projekt "privat".
 */
export function parseQuick(input: string, today: string): Quick {
  let s = ` ${input.trim()} `;
  const take = (re: RegExp): RegExpMatchArray | null => {
    const m = s.match(re);
    if (m) s = s.replace(re, " ");
    return m;
  };
  let priority: Quick["priority"] = 0;
  const pr = take(/\s(!{1,3})(?=\s)/);
  if (pr) priority = pr[1].length as 1 | 2 | 3;

  const pj = take(/\s#([\p{L}\d_-]+)(?=\s)/u);
  const project = pj ? pj[1] : null;

  let date: string | null = null;
  const dm = take(/\s(\d{1,2})\.(\d{1,2})\.(\d{4}|\d{2})?(?=\s)/);
  if (dm) {
    const y0 = Number(today.slice(0, 4));
    let y = dm[3] ? Number(dm[3].length === 2 ? `20${dm[3]}` : dm[3]) : y0;
    let d = `${y}-${pad(Number(dm[2]))}-${pad(Number(dm[1]))}`;
    if (!dm[3] && d < today) { y += 1; d = `${y}-${pad(Number(dm[2]))}-${pad(Number(dm[1]))}`; }
    date = d;
  }
  if (!date && take(/\s(übermorgen|uebermorgen)(?=\s)/i)) date = addDays(today, 2);
  if (!date && take(/\s(morgen)(?=\s)/i)) date = addDays(today, 1);
  if (!date && take(/\s(heute)(?=\s)/i)) date = today;
  if (!date && take(/\s(gestern)(?=\s)/i)) date = addDays(today, -1);
  if (!date && take(/\s(nächste|naechste)\s+woche(?=\s)/i)) date = addDays(weekStart(today), 7);
  if (!date) {
    const wd = take(/\s(?:am\s+)?(montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag)(?=\s)/i);
    if (wd) {
      const target = WEEKDAYS.findIndex((w) => w.toLowerCase() === wd[1].toLowerCase());
      date = addDays(today, (target - weekday(today) + 7) % 7);
    }
  }

  let duration: number | null = null;
  const dmin = take(/\s(\d{1,3})\s*(?:min|minuten)(?=\s)/i);
  if (dmin) duration = Number(dmin[1]);
  const dh = !dmin ? take(/\s(\d{1,2}(?:[.,]\d)?)\s*(?:h|std|stunden?)(?=\s)/i) : null;
  if (dh) duration = Math.round(parseFloat(dh[1].replace(",", ".")) * 60);

  const title = s.replace(/\s+/g, " ").trim() || input.trim();
  return { title, date, duration, priority, project };
}

// --- Gruppierung ---

export type Section = { key: string; label: string; tasks: Task[] };

export function sortTasks(a: Task, b: Task): number {
  if (a.done !== b.done) return a.done ? 1 : -1;
  const ad = a.date ?? "9999", bd = b.date ?? "9999";
  if (ad !== bd) return ad.localeCompare(bd);
  const at = a.time ?? "99", bt = b.time ?? "99";
  if (at !== bt) return at.localeCompare(bt);
  return b.priority - a.priority || a.id - b.id;
}

export function groupOpen(tasks: Task[], today: string): Section[] {
  const open = tasks.filter((t) => !t.done).sort(sortTasks);
  const tomorrow = addDays(today, 1);
  const weekEnd = addDays(weekStart(today), 6);
  const sections: Section[] = [
    { key: "ueber", label: "Überfällig", tasks: open.filter((t) => t.date && t.date < today) },
    { key: "heute", label: "Heute", tasks: open.filter((t) => t.date === today) },
    { key: "morgen", label: "Morgen", tasks: open.filter((t) => t.date === tomorrow) },
    { key: "woche", label: "Diese Woche", tasks: open.filter((t) => t.date && t.date > tomorrow && t.date <= weekEnd) },
    { key: "spaeter", label: "Später", tasks: open.filter((t) => t.date && t.date > weekEnd && t.date > tomorrow) },
    { key: "ohne", label: "Ohne Datum", tasks: open.filter((t) => !t.date) },
  ];
  return sections.filter((x) => x.tasks.length);
}

// --- Tagesablauf ---

/** Angenommene Dauer, wenn bei einer Aufgabe keine eingetragen ist */
export const DEFAULT_MIN = 30;

export interface Slot { task: Task; start: number; end: number; estimated: boolean; fixed: boolean }

/** Aufgaben eines Tages in der gespeicherten Reihenfolge; neue hinten, nach Priorität. */
export function orderDay(tasks: Task[], order: number[]): Task[] {
  const pos = new Map(order.map((id, i) => [id, i]));
  return [...tasks].sort((a, b) => {
    const pa = pos.get(a.id), pb = pos.get(b.id);
    if (pa != null && pb != null) return pa - pb;
    if (pa != null) return -1;
    if (pb != null) return 1;
    return b.priority - a.priority || a.id - b.id;
  });
}

/**
 * Beginn und Ende je Aufgabe: Hat eine Aufgabe eine eigene Startzeit, gilt die.
 * Sonst schließt sie an die vorherige an (die erste ab startMin).
 */
export function scheduleDay(tasks: Task[], startMin: number): Slot[] {
  let t = startMin;
  return tasks.map((task) => {
    const d = task.duration_min || DEFAULT_MIN;
    const start = task.time ? minutesOf(task.time) : t;
    const slot = { task, start, end: start + d, estimated: !task.duration_min, fixed: Boolean(task.time) };
    t = start + d;
    return slot;
  });
}

/** Geplante Minuten (offene Aufgaben, ohne Dauer zählen mit 30 min) */
export const plannedMinutes = (tasks: Task[]) => tasks.filter((t) => !t.done).reduce((a, t) => a + (t.duration_min || DEFAULT_MIN), 0);

/** Aktuelle Uhrzeit auf 5 Minuten aufgerundet */
export function nowRounded(d = new Date()): number {
  return Math.ceil((d.getHours() * 60 + d.getMinutes()) / 5) * 5;
}
