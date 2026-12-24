import { useEffect, useState } from "react";
import { startCloud } from "./lib/cloud";
import { onDbChange } from "./lib/db";
import { isInstalled, isIos, requestPersistence } from "./lib/device";
import { CreatePage, NewInvoice } from "./pages/Create";
import { DocPage, Library } from "./pages/Docs";
import { InfoPage } from "./pages/Info";
import { ArchivePage, More, SettingsPage } from "./pages/More";
import { ScanPage } from "./pages/Scan";
import { AppProvider, useRoute } from "./ui";

const I = {
  docs: <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />,
  create: <path d="M6 3h8l4 4v14H6zM14 3v4h4M9 13h6M12 10v6" />,
  scan: <path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M7 12h10" />,
  info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8v.01" /></>,
  more: <><circle cx="5" cy="12" r="1.3" /><circle cx="12" cy="12" r="1.3" /><circle cx="19" cy="12" r="1.3" /></>,
};
const TABS = [
  { to: "/", label: "Akten", icon: I.docs, match: (p: string) => p === "/" || p.startsWith("/dokument") },
  { to: "/erstellen", label: "Erstellen", icon: I.create, match: (p: string) => p.startsWith("/erstellen") },
  { to: "/scannen", label: "Scannen", icon: I.scan, match: (p: string) => p.startsWith("/scannen") },
  { to: "/info", label: "Info", icon: I.info, match: (p: string) => p.startsWith("/info") },
  { to: "/mehr", label: "Mehr", icon: I.more, match: (p: string) => ["/mehr", "/einstellungen", "/archiv"].some((x) => p.startsWith(x)) },
];

function Page({ route }: { route: string }) {
  const [path, query = ""] = route.split("?");
  const params = new URLSearchParams(query);
  const seg = path.split("/").filter(Boolean);
  switch (seg[0]) {
    case undefined: return <Library folder={params.get("ordner")} />;
    case "dokument": return <DocPage key={seg[1]} id={Number(seg[1])} />;
    case "scannen": return <ScanPage key={query} preset={params.get("ordner")} />;
    case "erstellen": return seg[1] === "rechnung" ? <NewInvoice /> : <CreatePage />;
    case "info": return <InfoPage />;
    case "mehr": return <More />;
    case "einstellungen": return <SettingsPage back={params.get("von") === "info" ? "/info" : "/mehr"} />;
    case "archiv": return <ArchivePage />;
    default: return <p className="muted">Seite nicht gefunden.</p>;
  }
}

export function App() {
  const route = useRoute();
  const path = route.split("?")[0];
  const [hint] = useState(() => isIos() && !isInstalled());
  useEffect(() => { void requestPersistence(); return startCloud(onDbChange); }, []);
  return (
    <AppProvider route={route}>
      <main className="tw">
        {hint && (
          <div className="notice warn"><strong>Noch nicht installiert.</strong> In Safari auf Teilen → „Zum Home-Bildschirm“ tippen und Aktenwerk danach nur noch über das Icon öffnen. Was du hier in Safari ablegst, erscheint dort nicht.</div>
        )}
        <Page route={route} />
      </main>
      <nav className="tabs" aria-label="Hauptnavigation">
        {TABS.map((t) => (
          <a key={t.to} href={`#${t.to}`} className={`${t.match(path) ? "active" : ""}${t.to === "/scannen" ? " scan" : ""}`} aria-current={t.match(path) ? "page" : undefined}>
            <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{t.icon}</svg>
            {t.label}
          </a>
        ))}
      </nav>
    </AppProvider>
  );
}
