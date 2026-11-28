import { useState } from "react";

/**
 * Teilewerk läuft als eigene App unter ./teilewerk/ (gleiche Adresse, eigene Daten) und wird hier
 * im Vollbild eingebettet. So bleiben Teilewerks Navigation und Aussehen unverändert.
 */
export function TeilewerkFrame({ backTo }: { backTo: string }) {
  const [loaded, setLoaded] = useState(false);
  // Nicht history.back(): Die Seitenwechsel in Teilewerk landen im selben Verlauf.
  // Stattdessen direkt dorthin, wo man in Budgetwerk war.
  const back = () => { window.location.hash = backTo; };
  return (
    <div className="twframe">
      <div className="twbar">
        <button type="button" className="ghost twback" onClick={back}>‹ Budgetwerk</button>
        <strong>Teilewerk</strong>
        <span className="twspacer" />
      </div>
      {!loaded && <div className="twloading">Teilewerk wird geladen …</div>}
      <iframe src="./teilewerk/index.html" title="Teilewerk" allow="web-share; camera; clipboard-write" onLoad={() => setLoaded(true)} />
    </div>
  );
}
