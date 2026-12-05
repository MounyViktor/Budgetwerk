import { useEffect, useRef, useState } from "react";
import { isInstalled, isIos, requestPersistence } from "./lib/device";
import { AccountDetail, AccountsList } from "./pages/Accounts";
import { CashPage } from "./pages/Cash";
import { FixedPage } from "./pages/Fixed";
import { Home } from "./pages/Home";
import { More } from "./pages/More";
import { PlanPage } from "./pages/Plan";
import { TasksPage } from "./pages/Tasks";
import { TeilewerkFrame } from "./pages/Teilewerk";
import { syncRecurring } from "./lib/store";
import { startPushSync } from "./lib/push";
import { ToastProvider, useRoute, useToast } from "./ui";

const TABS = [
  { to: "/", label: "Start", icon: <><path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/></>, match: (r: string) => r === "/" },
  { to: "/planen", label: "Planen", icon: <><circle cx="12" cy="12" r="9"/><path d="M12 3v9l6.4 6.4"/></>, match: (r: string) => r.startsWith("/planen") || r.startsWith("/fix") },
  { to: "/aufgaben", label: "Aufgaben", icon: <><rect x="4" y="4" width="16" height="17" rx="3"/><path d="M8 10l2 2 4-4M8 16h8M9 2v4M15 2v4"/></>, match: (r: string) => r.startsWith("/aufgaben") },
  { to: "/mehr", label: "Mehr", icon: <><circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/></>, match: (r: string) => ["/mehr", "/konten", "/bargeld"].some((p) => r.startsWith(p)) },
];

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

/** Bucht fällige Gehälter und Fixkosten beim Öffnen und wenn die App wieder in den Vordergrund kommt. */
function AutoSync() {
  const toast = useToast();
  useEffect(() => {
    const run = () => syncRecurring().then((n) => { if (n) toast(`${n} fällige ${n === 1 ? "Buchung" : "Buchungen"} automatisch erstellt.`); }).catch(() => undefined);
    void run();
    const vis = () => { if (document.visibilityState === "visible") void run(); };
    document.addEventListener("visibilitychange", vis);
    return () => document.removeEventListener("visibilitychange", vis);
  }, [toast]);
  // Offene Aufgaben an den Erinnerungs-Server melden und Zahl am App-Symbol setzen
  useEffect(() => startPushSync(), []);
  return null;
}

export function App() {
  const route = useRoute();
  const teilewerk = route.startsWith("/teilewerk");
  const lastRoute = useRef("/");
  if (!teilewerk) lastRoute.current = route;
  useEffect(() => { void requestPersistence(); }, []);
  return (
    <ToastProvider>
      <AutoSync />
      <div className="bg" aria-hidden="true"><i /><i /><i /></div>
      {teilewerk && <TeilewerkFrame backTo={lastRoute.current} />}
      <main hidden={teilewerk}>
        <InstallHint />
        <div className="page" key={route.split("?")[0]}>
          <Page route={route} />
        </div>
      </main>
      <nav className="tabs" aria-label="Hauptnavigation" hidden={teilewerk}>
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
