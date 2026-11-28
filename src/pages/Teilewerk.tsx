import { useState } from "react";

/**
 * Teilewerk läuft als eigene App unter ./teilewerk/ (gleiche Adresse, eigene Daten) und wird hier
 * im Vollbild eingebettet. So bleiben Teilewerks Navigation und Aussehen unverändert.
 */
export function TeilewerkFrame() {
  const [loaded, setLoaded] = useState(false);
  const back = () => {
    if (window.history.length > 1) window.history.back();
    else window.location.hash = "/";
  };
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
