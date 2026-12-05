import { beforeEach, describe, expect, it } from "vitest";
import { resetForTests } from "../src/lib/db";
import { exportBackup, importBackup, loadTasks, saveTask, toggleTask } from "../src/lib/store";
import { groupOpen, nextDate, orderDay, parseQuick, scheduleDay } from "../src/lib/tasks";
import type { Task } from "../src/lib/types";

const TODAY = "2026-11-28"; // Samstag

const task = (over: Partial<Task>): Task => ({
  id: 1, title: "x", notes: "", kind: "aufgabe", project_id: null, date: TODAY, time: null, duration_min: null,
  priority: 0, repeat: "nie", subtasks: [], done: false, completed_at: null, focus_min: 0, created_at: "", ...over,
});

describe("Schnelleingabe", () => {
  it("erkennt Datum, Dauer, Priorität und Projekt", () => {
    expect(parseQuick("Steuer machen morgen 1h !! #privat", TODAY)).toEqual(
      { title: "Steuer machen", date: "2026-11-29", duration: 60, priority: 2, project: "privat" });
  });
  it("versteht Wochentage und Datumsangaben", () => {
    expect(parseQuick("Sport montag", TODAY)).toMatchObject({ title: "Sport", date: "2026-11-30" });
    expect(parseQuick("Steuer 31.5.", TODAY).date).toBe("2027-05-31");
    expect(parseQuick("Party 24.12.", TODAY).date).toBe("2026-12-24");
    expect(parseQuick("Lesen 30 min", TODAY)).toMatchObject({ title: "Lesen", duration: 30, date: null });
    expect(parseQuick("Wäsche 1,5 h", TODAY)).toMatchObject({ title: "Wäsche", duration: 90 });
    expect(parseQuick("Rechnung gestern", TODAY).date).toBe("2026-11-27");
  });
});

describe("Wiederholung", () => {
  it("rechnet das nächste Datum", () => {
    expect(nextDate("2026-11-27", "werktags")).toBe("2026-11-30");
    expect(nextDate("2026-01-31", "monatlich")).toBe("2026-02-28");
    expect(nextDate("2026-11-28", "woechentlich")).toBe("2026-12-05");
    expect(nextDate("2026-11-28", "nie")).toBeNull();
  });
});

describe("Tagesablauf", () => {
  it("plant hintereinander mit Beginn und Ende", () => {
    const list = orderDay([task({ id: 1, duration_min: 60 }), task({ id: 2, duration_min: null, priority: 3 }), task({ id: 3, duration_min: 15 })], [3, 1]);
    expect(list.map((t) => t.id)).toEqual([3, 1, 2]);
    const s = scheduleDay(list, 9 * 60);
    expect(s.map((x) => [x.start, x.end, x.estimated])).toEqual([[540, 555, false], [555, 615, false], [615, 645, true]]);
  });
  it("nimmt eigene Von-Zeiten und schließt danach an", () => {
    const s = scheduleDay([task({ id: 1, duration_min: 60 }), task({ id: 2, time: "14:00", duration_min: 90 }), task({ id: 3, duration_min: 15 })], 9 * 60);
    expect(s.map((x) => [x.start, x.end, x.fixed])).toEqual([[540, 600, false], [840, 930, true], [930, 945, false]]);
  });
  it("gruppiert offene Aufgaben", () => {
    const s = groupOpen([task({ id: 1, date: "2026-11-20" }), task({ id: 2 }), task({ id: 3, date: null }), task({ id: 4, done: true })], TODAY);
    expect(s.map((x) => x.key)).toEqual(["ueber", "heute", "ohne"]);
  });
});

describe("Aufgaben speichern", () => {
  beforeEach(resetForTests);
  it("legt beim Abhaken einer Wiederholung die nächste an und sichert alles", async () => {
    const id = await saveTask({ title: "Müll", notes: "", kind: "aufgabe", project_id: null, date: "2026-11-27", time: null, duration_min: null,
      priority: 1, repeat: "woechentlich", subtasks: [{ id: "a", title: "Gelb", done: true }] });
    expect(await toggleTask(id)).toBe("2026-12-04");
    const { tasks } = await loadTasks();
    expect(tasks).toHaveLength(2);
    const next = tasks.find((t) => !t.done)!;
    expect(next.date).toBe("2026-12-04");
    expect(next.subtasks[0].done).toBe(false);
    const backup = await exportBackup();
    await resetForTests();
    await importBackup(backup);
    expect((await loadTasks()).tasks).toHaveLength(2);
  });
});

import { openPerDay } from "../src/lib/push";

describe("Erinnerungen", () => {
  it("zählt offene Aufgaben je Tag, Überfälliges zählt mit", () => {
    const d = openPerDay([task({ id: 1, date: "2026-11-27" }), task({ id: 2, date: TODAY }), task({ id: 3, date: TODAY, done: true }),
      task({ id: 4, date: "2026-11-30" }), task({ id: 5, date: null })], TODAY);
    expect(d[TODAY]).toBe(2);
    expect(d["2026-11-29"]).toBe(2);
    expect(d["2026-11-30"]).toBe(3);
    expect(Object.keys(d)).toHaveLength(21);
  });
});
