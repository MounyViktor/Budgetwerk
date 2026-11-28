import { useEffect, useMemo, useState, type FormEvent, type ReactElement } from "react";
import { createPortal } from "react-dom";
import { Check, FocusTimer, longDate, PRIO, ProjectForm, TaskForm, TaskRow, useToggle } from "../components/TaskParts";
import { dateLabel, today } from "../lib/format";
import { clearDone, getDayPlan, loadTasks, moveTasks, projectByName, saveDayPlan, saveTask, toggleTask, type NewTask } from "../lib/store";
import { addDays, DEFAULT_MIN, durationLabel, groupOpen, minutesOf, nowRounded, orderDay, parseQuick, plannedMinutes, scheduleDay, sortTasks, timeOf, weekday, WEEKDAYS } from "../lib/tasks";
import type { Project, Task } from "../lib/types";
import { Bar, Empty, Sheet, useAction, useData } from "../ui";

type View = "tag" | "liste" | "projekte";
type SheetState = { kind: "task"; task?: Task; preset?: Partial<NewTask> } | { kind: "project"; project?: Project } | null;


export function TasksPage({ initialView }: { initialView?: View }) {
  const data = useData(loadTasks);
  const [view, setView] = useState<View>(initialView ?? "tag");
  const [day, setDay] = useState(today());
  const [sheet, setSheet] = useState<SheetState>(null);
  const [focus, setFocus] = useState<Task | null>(null);
  const [projectFilter, setProjectFilter] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const toggle = useToggle();
  if (!data) return null;
  const { tasks, projects } = data;
  const proj = (id: number | null) => projects.find((p) => p.id === id);
  const open = (task: Task) => setSheet({ kind: "task", task });
  const onToggle = (task: Task) => (el: HTMLElement) => { void toggle(task, el, toggleTask); };
  const row = (t: Task, showDate = false) => (
    <TaskRow key={t.id} task={t} project={proj(t.project_id)} onToggle={onToggle(t)} onOpen={() => open(t)} showDate={showDate} />
  );

  return (
    <div className="stagger">
      <h1>Aufgaben</h1>
      <div className="seg onbgseg">
        <button className={view === "tag" ? "on" : ""} onClick={() => setView("tag")}>Tagesablauf</button>
        <button className={view === "liste" ? "on" : ""} onClick={() => setView("liste")}>Alle</button>
        <button className={view === "projekte" ? "on" : ""} onClick={() => setView("projekte")}>Projekte</button>
      </div>

      {view !== "projekte" && <QuickAdd defaultDate={view === "tag" ? day : null} projectId={view === "liste" ? projectFilter : null} />}

      {view === "tag" && <DayFlow tasks={tasks} day={day} setDay={setDay} row={row} onNew={(preset) => setSheet({ kind: "task", preset })} onOpen={open} proj={proj} onToggle={onToggle} />}

      {view === "liste" && (
        <ListView tasks={tasks} projects={projects} row={row} search={search} setSearch={setSearch} projectFilter={projectFilter} setProjectFilter={setProjectFilter} />
      )}

      {view === "projekte" && (
        <>
          <div className="actions"><button onClick={() => setSheet({ kind: "project" })}>＋ Projekt</button></div>
          {!projects.length && <Empty icon="📁" title="Noch keine Projekte">Projekte bündeln Aufgaben, z. B. „Haushalt“, „Arbeit“ oder „Roller“. Tipp: In der Schnelleingabe legt „#name“ ein Projekt an.</Empty>}
          <div className="projgrid">
            {projects.map((p, i) => {
              const list = tasks.filter((t) => t.project_id === p.id);
              const done = list.filter((t) => t.done).length;
              return (
                <div key={p.id} className="card projcard" style={{ animationDelay: `${i * 50}ms`, borderTop: `4px solid ${p.color}` }}
                  onClick={() => { setProjectFilter(p.id); setView("liste"); }} role="button" tabIndex={0}>
                  <div className="spread"><span className="pemoji">{p.emoji}</span>
                    <button type="button" className="ghost small" onClick={(e) => { e.stopPropagation(); setSheet({ kind: "project", project: p }); }} aria-label="Projekt bearbeiten">✎</button></div>
                  <strong>{p.name}</strong>
                  <div className="muted small">{list.length - done} offen · {done} erledigt</div>
                  <Bar value={done} max={list.length || 1} />
                </div>
              );
            })}
          </div>
        </>
      )}

      {view !== "projekte" && createPortal(
        <button className="fab" onClick={() => setSheet({ kind: "task", preset: { date: view === "tag" ? day : null, project_id: view === "liste" ? projectFilter : null } })} aria-label="Neue Aufgabe">＋</button>,
        document.body,
      )}

      <Sheet open={sheet?.kind === "task"} onClose={() => setSheet(null)} title={sheet?.kind === "task" && sheet.task ? "Aufgabe" : "Neue Aufgabe"}>
        {sheet?.kind === "task" && <TaskForm key={sheet.task?.id ?? "neu"} task={sheet.task} preset={sheet.preset} projects={projects} onFocus={setFocus} />}
      </Sheet>
      <Sheet open={sheet?.kind === "project"} onClose={() => setSheet(null)} title={sheet?.kind === "project" && sheet.project ? "Projekt bearbeiten" : "Neues Projekt"}>
        {sheet?.kind === "project" && <ProjectForm project={sheet.project} />}
      </Sheet>
      {focus && <FocusTimer task={focus} onClose={() => setFocus(null)} />}
    </div>
  );
}

// --- Schnelleingabe ---

function QuickAdd({ defaultDate, projectId }: { defaultDate: string | null; projectId: number | null }) {
  const [text, setText] = useState("");
  const { busy, run } = useAction();
  const q = useMemo(() => (text.trim() ? parseQuick(text, today()) : null), [text]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!q) return;
    void run(async () => {
      const pid = q.project ? await projectByName(q.project) : projectId;
      const date = q.date ?? defaultDate;
      await saveTask({ title: q.title, notes: "", kind: "aufgabe", project_id: pid, date, time: null,
        duration_min: q.duration, priority: q.priority, repeat: "nie", subtasks: [] });
      setText("");
      return `„${q.title}“ ${date ? `für ${longDate(date).replace(/^(Heute|Morgen|Gestern)$/, (x) => x.toLowerCase())} ` : ""}angelegt.`;
    });
  };
  return (
    <form className="quick-add" onSubmit={submit}>
      <div className="qa-row">
        <input type="text" value={text} onChange={(e) => setText(e.target.value)} placeholder="Neu: z. B. Wäsche 45min !! #Haushalt" aria-label="Schnelleingabe" enterKeyHint="done" />
        <button disabled={busy || !q} aria-label="Hinzufügen">＋</button>
      </div>
      {q && (q.date || q.duration || q.priority || q.project) && (
        <div className="qa-preview">
          {q.date && <span>📅 {longDate(q.date)}</span>}
          {q.duration && <span>⏱ {durationLabel(q.duration)}</span>}
          {q.priority > 0 && <span><i className="dot" style={{ background: PRIO[q.priority].color }} />{PRIO[q.priority].label}</span>}
          {q.project && <span>#{q.project}</span>}
        </div>
      )}
    </form>
  );
}

// --- Tagesablauf ---

function DayFlow({ tasks, day, setDay, row, onNew, onOpen, proj, onToggle }: {
  tasks: Task[]; day: string; setDay: (d: string) => void; row: (t: Task, showDate?: boolean) => ReactElement;
  onNew: (preset: Partial<NewTask>) => void; onOpen: (t: Task) => void; proj: (id: number | null) => Project | undefined;
  onToggle: (t: Task) => (el: HTMLElement) => void;
}) {
  const { busy, run } = useAction();
  const plan = useData(() => getDayPlan(day), [day]);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const id = setInterval(() => setNow(new Date()), 30_000); return () => clearInterval(id); }, []);
  const [dir, setDir] = useState<"l" | "r">("r");
  if (!plan) return null;
  const t0 = today();
  const isToday = day === t0;
  const ofDay = tasks.filter((t) => t.date === day);
  const open = orderDay(ofDay.filter((t) => !t.done), plan.order);
  const done = ofDay.filter((t) => t.done).sort((a, b) => (a.completed_at ?? "").localeCompare(b.completed_at ?? ""));
  const overdue = isToday ? tasks.filter((t) => !t.done && t.date && t.date < t0).sort(sortTasks) : [];
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const floating = !plan.start; // ohne feste Startzeit: heute ab jetzt, sonst ab 9 Uhr
  const startMin = plan.start ? minutesOf(plan.start) : isToday ? nowRounded(now) : 9 * 60;
  const slots = scheduleDay(open, startMin);
  const endMin = slots.length ? slots[slots.length - 1].end : startMin;
  const go = (d: string) => { setDir(d > day ? "r" : "l"); setDay(d); };
  const move = (idx: number, by: -1 | 1) => {
    const ids = open.map((t) => t.id);
    const j = idx + by;
    if (j < 0 || j >= ids.length) return;
    [ids[idx], ids[j]] = [ids[j], ids[idx]];
    void run(() => saveDayPlan(day, { order: ids }));
  };
  const dayName = isToday ? "Heute" : day === addDays(t0, 1) ? "Morgen" : day === addDays(t0, -1) ? "Gestern" : WEEKDAYS[weekday(day)];
  const current = isToday ? slots.find((x) => x.start <= nowMin && nowMin < x.end) : undefined;

  return (
    <>
      <div className="monthnav daynav">
        <button className="ghost" onClick={() => go(addDays(day, -1))} aria-label="Vortag">‹</button>
        <strong key={day} className={`slide-${dir}`}>{dayName}<small>{WEEKDAYS[weekday(day)]}, {dateLabel(day)}</small></strong>
        <button className="ghost" onClick={() => go(addDays(day, 1))} aria-label="Nächster Tag">›</button>
      </div>

      <div className={`card daycard slide-${dir}`} key={day}>
        <div className="dayrange">
          <label className="timebox">
            <small>Start</small>
            <input type="time" value={timeOf(startMin)} onChange={(e) => e.target.value && void run(() => saveDayPlan(day, { start: e.target.value }))} aria-label="Startzeit" />
          </label>
          <span className="arrow" aria-hidden="true">→</span>
          <div className="timebox end"><small>Fertig um</small><b>{open.length ? timeOf(endMin) : "–"}</b></div>
        </div>
        <div className="muted small center" style={{ marginTop: 6 }}>
          {open.length ? `${open.length} offen · ${durationLabel(plannedMinutes(open))}` : ofDay.length ? "Alles erledigt 🎉" : "Noch nichts für diesen Tag"}
          {done.length > 0 && ` · ${done.length} erledigt`}
          {floating && isToday && open.length > 0 && " · Start ab jetzt"}
        </div>
        {open.length > 0 && (
          <div className="row center-row" style={{ marginTop: 10 }}>
            {isToday && <button className="small secondary" disabled={busy} onClick={() => run(() => saveDayPlan(day, { start: timeOf(nowRounded()) }))}>⟳ Ab jetzt</button>}
            {plan.start && <button className="small secondary" disabled={busy} onClick={() => run(() => saveDayPlan(day, { start: null }))}>Startzeit lösen</button>}
          </div>
        )}
      </div>

      {overdue.length > 0 && (
        <>
          <div className="spread"><h2>Von früher offen</h2>
            <button className="small onbgbtn" disabled={busy} onClick={() => run(async () => { await moveTasks(overdue.map((t) => t.id), t0); return `${overdue.length} auf heute geholt.`; })}>Alle auf heute</button>
          </div>
          <div className="card list tasklist">{overdue.map((t) => row(t, true))}</div>
        </>
      )}

      <div className="spread"><h2>Ablauf</h2>
        <button className="small onbgbtn" disabled={busy} onClick={() => run(async () => {
          await saveTask({ title: "Pause", notes: "", kind: "aufgabe", project_id: null, date: day, time: null, duration_min: 15, priority: 0, repeat: "nie", subtasks: [] });
        })}>☕ Pause</button>
      </div>
      {!open.length && <Empty icon="🧭" title="Kein Ablauf geplant">Füge oben Aufgaben hinzu. Sie werden hintereinander eingeplant – mit Beginn und Ende.</Empty>}
      <ol className="flow-list">
        {slots.map((sl, i) => {
          const p = proj(sl.task.project_id);
          const late = isToday && sl.end <= nowMin;
          const isNow = current?.task.id === sl.task.id;
          return (
            <li key={sl.task.id} className={`flow-step${isNow ? " now" : ""}${late ? " late" : ""}`} style={{ animationDelay: `${i * 40}ms` }}>
              <div className="flow-time"><b>{timeOf(sl.start)}</b><span>{timeOf(sl.end)}</span></div>
              <div className="flow-card card" onClick={() => onOpen(sl.task)} role="button" tabIndex={0}>
                <div className="flow-head">
                  <Check done={false} onToggle={onToggle(sl.task)} color={p?.color} />
                  <div className="grow">
                    <div className="tt">{sl.task.title}</div>
                    <div className="meta">
                      <span>⏱ {sl.estimated ? `~${DEFAULT_MIN} min` : durationLabel(sl.task.duration_min)}</span>
                      {isNow && <span className="nowtag">läuft · noch {durationLabel(sl.end - nowMin)}</span>}
                      {late && !isNow && <span className="neg">Zeit vorbei</span>}
                      {sl.task.subtasks.length > 0 && <span>☑ {sl.task.subtasks.filter((x) => x.done).length}/{sl.task.subtasks.length}</span>}
                      {p && <span className="pchip" style={{ background: p.color + "26" }}>{p.emoji} {p.name}</span>}
                    </div>
                  </div>
                  <div className="movebtns" onClick={(e) => e.stopPropagation()}>
                    <button type="button" className="ghost" disabled={i === 0 || busy} onClick={() => move(i, -1)} aria-label="Nach oben">▲</button>
                    <button type="button" className="ghost" disabled={i === slots.length - 1 || busy} onClick={() => move(i, 1)} aria-label="Nach unten">▼</button>
                  </div>
                </div>
              </div>
            </li>
          );
        })}
      </ol>
      {open.length > 0 && <p className="onbg small center">Reihenfolge mit ▲▼ ändern. Aufgaben ohne Dauer zählen mit {DEFAULT_MIN} min.</p>}

      {done.length > 0 && (
        <details className="donebox">
          <summary>Erledigt ({done.length})</summary>
          <div className="card list tasklist">{done.map((t) => row(t))}</div>
        </details>
      )}
    </>
  );
}

// --- Alle Aufgaben ---

function ListView({ tasks, projects, row, search, setSearch, projectFilter, setProjectFilter }: {
  tasks: Task[]; projects: Project[]; row: (t: Task, showDate?: boolean) => ReactElement;
  search: string; setSearch: (s: string) => void; projectFilter: number | null; setProjectFilter: (id: number | null) => void;
}) {
  const { busy, run } = useAction();
  const q = search.trim().toLowerCase();
  const filtered = tasks.filter((t) => (projectFilter == null || t.project_id === projectFilter)
    && (!q || t.title.toLowerCase().includes(q) || t.notes.toLowerCase().includes(q) || t.subtasks.some((s) => s.title.toLowerCase().includes(q))));
  const sections = groupOpen(filtered, today());
  const done = filtered.filter((t) => t.done).sort((a, b) => (b.completed_at ?? "").localeCompare(a.completed_at ?? ""));
  return (
    <>
      <input type="search" className="searchbox" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="🔍 Suchen" aria-label="Aufgaben durchsuchen" />
      {projects.length > 0 && (
        <div className="chips onbgchips">
          <button className={`chip${projectFilter == null ? " on" : ""}`} onClick={() => setProjectFilter(null)}>Alle</button>
          {projects.map((p) => <button key={p.id} className={`chip${projectFilter === p.id ? " on" : ""}`} onClick={() => setProjectFilter(projectFilter === p.id ? null : p.id)}>{p.emoji} {p.name}</button>)}
        </div>
      )}
      {!sections.length && <Empty icon={q ? "🔍" : "🎉"} title={q ? "Nichts gefunden" : "Alles erledigt!"}>{q ? "Versuch einen anderen Suchbegriff." : "Keine offenen Aufgaben."}</Empty>}
      {sections.map((s) => (
        <section key={s.key}>
          <h2 className={s.key === "ueber" ? "warn-h" : ""}>{s.label} <small className="count">{s.tasks.length}</small></h2>
          <div className="card list tasklist">{s.tasks.map((t) => row(t, s.key !== "heute" && s.key !== "morgen"))}</div>
        </section>
      ))}
      {done.length > 0 && (
        <details className="donebox">
          <summary>Erledigt ({done.length})</summary>
          <div className="card list tasklist">{done.slice(0, 100).map((t) => row(t, true))}</div>
          <button className="danger" disabled={busy} onClick={() => run(async () => {
            if (!window.confirm("Alle erledigten Aufgaben endgültig löschen?")) return;
            const n = await clearDone(); return `${n} erledigte Aufgaben gelöscht.`;
          })}>Erledigte löschen</button>
        </details>
      )}
    </>
  );
}

/** Karte für die Übersicht: was heute ansteht */
export function TodayCard() {
  const data = useData(async () => ({ ...(await loadTasks()), plan: await getDayPlan(today()) }));
  const toggle = useToggle();
  if (!data || !data.tasks.length) return null;
  const t0 = today();
  const todays = data.tasks.filter((t) => t.date === t0);
  const openT = orderDay(todays.filter((t) => !t.done), data.plan.order);
  const overdue = data.tasks.filter((t) => !t.done && t.date && t.date < t0).length;
  const slots = scheduleDay(openT, data.plan.start ? minutesOf(data.plan.start) : nowRounded());
  const end = slots.length ? slots[slots.length - 1].end : null;
  return (
    <>
      <h2>Heute zu tun</h2>
      <div className="card todaycard">
        <a href="#/aufgaben" className="plain spread">
          <span><strong>{openT.length ? `${openT.length} offen` : "Alles erledigt 🎉"}</strong>{overdue > 0 && <span className="neg small"> · {overdue} von früher</span>}</span>
          <span className="muted small">{end != null ? `fertig um ${timeOf(end)}` : ""} ›</span>
        </a>
        {todays.length > 0 && <Bar value={todays.length - openT.length} max={todays.length} />}
        <div className="list tasklist flat">
          {slots.slice(0, 4).map((sl) => (
            <div key={sl.task.id} className="taskrow">
              <Check done={false} onToggle={(el) => { void toggle(sl.task, el, toggleTask); }} />
              <a href="#/aufgaben" className="grow plain"><div className="tt">{sl.task.title}</div><div className="meta"><span>{timeOf(sl.start)}–{timeOf(sl.end)}</span></div></a>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
