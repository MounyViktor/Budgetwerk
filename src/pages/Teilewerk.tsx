// Teilewerk als Bereich von Budgetwerk: dieselben Seiten wie die eigenständige App,
// aber unter "#/teilewerk/…", mit Budgetwerks Navigation und Design.
// Die Daten liegen in Teilewerks eigener Datenbank im Browser (getrennt von Budgetwerk).
import { setRouteBase, TeilewerkContent } from "../../teilewerk/src/App";
import "../../teilewerk/src/themes/werkstatt.css";

export const TW_BASE = "/teilewerk";
setRouteBase(TW_BASE);

const NAV = [
  { to: "/", label: "Übersicht", match: (r: string) => r === "/" },
  { to: "/teile", label: "Lager", match: (r: string) => r.startsWith("/teile") },
  { to: "/verkaeufe", label: "Verkäufe", match: (r: string) => r.startsWith("/verkaeufe") },
  { to: "/rechnungen", label: "Rechnungen", match: (r: string) => r.startsWith("/rechnungen") },
  { to: "/info", label: "Info", match: (r: string) => r.startsWith("/info") },
  { to: "/mehr", label: "Mehr", match: (r: string) => ["/mehr", "/einstellungen", "/vorlagen", "/vertraege", "/ausgaben", "/archiv"].some((p) => r.startsWith(p)) },
];

export function TeilewerkSection({ route }: { route: string }) {
  const inner = route.slice(TW_BASE.length) || "/";
  const path = inner.split("?")[0];
  return (
    <>
      <nav className="twnav" aria-label="Teilewerk">
        <img src="./teilewerk-logo.png" alt="" className="twnav-logo" />
        <div className="twnav-items">
          {NAV.map((n) => (
            <a key={n.to} href={`#${TW_BASE}${n.to === "/" ? "" : n.to}`} className={n.match(path) ? "on" : ""} aria-current={n.match(path) ? "page" : undefined}>{n.label}</a>
          ))}
        </div>
      </nav>
      <TeilewerkContent route={inner} />
    </>
  );
}
