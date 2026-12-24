import { useEffect, useState } from "react";
import { isInstalled, isIos, requestPersistence } from "./lib/device";
import { AccountDetail, AccountsList } from "./pages/Accounts";
import { CashPage } from "./pages/Cash";
import { FixedPage } from "./pages/Fixed";
import { Home } from "./pages/Home";
import { More } from "./pages/More";
import { PlanPage } from "./pages/Plan";
import { TasksPage } from "./pages/Tasks";
import { TeilewerkSection } from "../teilewerk/src/embed";
import { syncRecurring } from "./lib/store";
import { onChange as onDbChange } from "./lib/db";
import { onSyncStatus, syncNow as syncDropbox } from "./lib/sync";
import { useSyncStatus } from "./components/SyncCard";
import { startPushSync } from "./lib/push";
import { ToastProvider, useRoute, useToast } from "./ui";

const ICONS = {
  home: <><path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/></>,
  plan: <><circle cx="12" cy="12" r="9"/><path d="M12 3v9l6.4 6.4"/></>,
  tasks: <><rect x="4" y="4" width="16" height="17" rx="3"/><path d="M8 10l2 2 4-4M8 16h8M9 2v4M15 2v4"/></>,
  werk: <><path d="M14.7 6.3a4 4 0 0 0-5.4 5.1L3 17.7V21h3.3l6.3-6.3a4 4 0 0 0 5.1-5.4l-2.6 2.6-2.4-.6-.6-2.4z"/></>,
  more: <><circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/></>,
};

/** Handy: fünf Reiter unten */
const TABS = [
  { to: "/", label: "Start", icon: ICONS.home, match: (r: string) => r === "/" },
  { to: "/planen", label: "Planen", icon: ICONS.plan, match: (r: string) => r.startsWith("/planen") || r.startsWith("/fix") },
  { to: "/aufgaben", label: "Aufgaben", icon: ICONS.tasks, match: (r: string) => r.startsWith("/aufgaben") },
  { to: "/teilewerk", label: "Teilewerk", icon: ICONS.werk, match: (r: string) => r.startsWith("/teilewerk") },
  { to: "/mehr", label: "Mehr", icon: ICONS.more, match: (r: string) => ["/mehr", "/konten", "/bargeld"].some((p) => r.startsWith(p)) },
];

/** PC: Leiste oben mit allen Bereichen */
const TOP = [
  { to: "/", label: "Übersicht", match: (r: string) => r === "/" },
  { to: "/planen", label: "Planen", match: (r: string) => r.startsWith("/planen") || r.startsWith("/fix") },
  { to: "/konten", label: "Konten", match: (r: string) => r.startsWith("/konten") },
  { to: "/bargeld", label: "Bargeld", match: (r: string) => r.startsWith("/bargeld") },
  { to: "/aufgaben", label: "Aufgaben", match: (r: string) => r.startsWith("/aufgaben") },
  { to: "/teilewerk", label: "Teilewerk", match: (r: string) => r.startsWith("/teilewerk") },
  { to: "/mehr", label: "Mehr", match: (r: string) => r.startsWith("/mehr") },
];

function SyncBadge() {
  const s = useSyncStatus();
  if (!s.connected) return <a href="#/mehr" className="topbtn">Sicherung</a>;
  const label = s.busy ? "Gleiche ab …" : s.conflicts.length ? "Abgleich: bitte entscheiden" : s.error ? "Abgleich: offline" : "Abgeglichen";
  return <a href="#/mehr" className={`topbtn${s.conflicts.length || s.error ? " warn" : ""}`} title={s.lastAt ? `Zuletzt: ${new Date(s.lastAt).toLocaleString("de-DE")}` : undefined}>☁︎ {label}</a>;
}

function TopBar({ route }: { route: string }) {
  return (
    <header className="topbar">
      <div className="topbar-in">
        <a href="#/" className="brand plain"><img src="./icon-192.png" alt="" />Budgetwerk</a>
        <nav aria-label="Bereiche">
          {TOP.map((t) => (
            <a key={t.to} href={`#${t.to}`} className={t.match(route) ? "on" : ""} aria-current={t.match(route) ? "page" : undefined}>{t.label}</a>
          ))}
        </nav>
        <SyncBadge />
      </div>
    </header>
  );
}

function Page({ route }: { route: string }) {
  const seg = route.split("?")[0].split("/").filter(Boolean);
  if (!seg.length) return <Home />;
  if (seg[0] === "konten") {
    const id = Number(seg[1]);
    if (seg[1] && Number.isInteger(id)) return <AccountDetail id={id} />;
    return <AccountsList />;
  }
  if (seg[0] === "fix") return <FixedPage />;
  if (seg[0] === "planen") return <PlanPage />;
  if (seg[0] === "bargeld") return <CashPage />;
  if (seg[0] === "aufgaben") return <TasksPage />;
  if (seg[0] === "mehr") return <More />;
  if (seg[0] === "teilewerk") return <TeilewerkSection route={route} />;
  return <p className="onbg">Seite nicht gefunden.</p>;
}

/** Auf dem iPhone trennt iOS die Daten von Safari und Home-Bildschirm-App. Deshalb gleich zu Beginn darauf hinweisen. */
function InstallHint() {
  const [show, setShow] = useState(() => isIos() && !isInstalled());
  if (!show) return null;
  return (
    <div className="notice err">
      <strong>Tipp:</strong> In Safari auf Teilen → „Zum Home-Bildschirm“. Danach Budgetwerk nur noch über das Icon öffnen.
      <button className="ghost small" onClick={() => setShow(false)} aria-label="Ausblenden">✕</button>
    </div>
  );
}

/** Gleicht mit Dropbox ab und bucht danach fällige Gehälter und Fixkosten – beim Öffnen und wenn die App wieder in den Vordergrund kommt. */
function AutoSync() {
  const toast = useToast();
  useEffect(() => {
    const book = () => syncRecurring().then((n) => { if (n) toast(`${n} fällige ${n === 1 ? "Buchung" : "Buchungen"} automatisch erstellt.`); }).catch(() => undefined);
    // Erst den Stand vom anderen Gerät holen, dann buchen – sonst buchen beide Geräte dasselbe Gehalt.
    const run = async () => { await syncDropbox(); await book(); };
    void run();
    const vis = () => {
      if (document.visibilityState === "visible") void run();
      else void syncDropbox(); // Änderungen noch hochladen, bevor die App in den Hintergrund geht
    };
    document.addEventListener("visibilitychange", vis);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const offChange = onDbChange(() => { clearTimeout(timer); timer = setTimeout(() => void syncDropbox({ light: true }), 4000); });
    const poll = setInterval(() => { if (document.visibilityState === "visible") void syncDropbox({ light: true }); }, 30_000);
    let lastConflictToast = 0;
    const offStatus = onSyncStatus((_s, ev) => {
      if (ev?.startsWith("pulled:")) {
        const tw = ev.includes("teilewerk");
        toast("Daten vom anderen Gerät übernommen.", "ok", tw ? { label: "Neu laden", fn: async () => location.reload() } : undefined);
      }
      if (ev === "conflict" && Date.now() - lastConflictToast > 10 * 60_000) {
        lastConflictToast = Date.now();
        toast("PC und Handy wurden beide geändert – bitte unter Mehr entscheiden.", "err", { label: "Ansehen", fn: async () => { location.hash = "#/mehr"; } });
      }
    });
    return () => { document.removeEventListener("visibilitychange", vis); offChange(); offStatus(); clearInterval(poll); clearTimeout(timer); };
  }, [toast]);
  // Offene Aufgaben an den Erinnerungs-Server melden und Zahl am App-Symbol setzen
  useEffect(() => startPushSync(), []);
  return null;
}

export function App() {
  const route = useRoute();

  useEffect(() => { void requestPersistence(); }, []);
  return (
    <ToastProvider>
      <AutoSync />
      <div className="bg" aria-hidden="true"><i /><i /><i /></div>
      <TopBar route={route} />
      <main className={route.startsWith("/teilewerk") ? "in-tw" : route === "/" ? "in-home" : ""}>
        <InstallHint />
        <div className="page" key={route.split("?")[0]}>
          <Page route={route} />
        </div>
      </main>
      <nav className="tabs" aria-label="Hauptnavigation">
        {TABS.map((t) => (
          <a key={t.to} href={`#${t.to}`} className={t.match(route) ? "active" : ""} aria-current={t.match(route) ? "page" : undefined}>
            <svg className="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{t.icon}</svg>
            {t.label}
          </a>
        ))}
      </nav>
    </ToastProvider>
  );
}
