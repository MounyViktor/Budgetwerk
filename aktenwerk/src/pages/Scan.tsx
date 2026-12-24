import { useEffect, useRef, useState, type PointerEvent } from "react";
import { encodePage, normalizePhoto, readPhoto } from "../lib/device";
import { amountDe, parseEInvoice } from "../lib/einvoice";
import { detectPage, enhance, FULL, pagesToPdf, rotate90, validQuad, warp, type Filter, type Quad } from "../lib/scan";
import { addDoc, findSimilar, UserError, type DocInput, type FileInput } from "../lib/store";
import { CATEGORIES } from "../lib/types";
import { JpegImage, Notice, useAction, useApp } from "../ui";
import { DocFields } from "./Docs";

/** `blob` ist das Foto als JPEG: So lässt sich der Rahmen später noch ändern, ohne große Bilder im Speicher zu halten. */
interface PageState { key: number; blob: Blob; w: number; h: number; quad: Quad; filter: Filter; turns: number; out?: Awaited<ReturnType<typeof encodePage>> }
let keys = 0;

async function render(p: PageState): Promise<PageState> {
  const { img } = await readPhoto(p.blob);
  let r = enhance(warp(img, p.quad), p.filter);
  for (let i = 0; i < p.turns; i++) r = rotate90(r);
  return { ...p, out: await encodePage(r) };
}

/** Solange etwas noch nicht abgelegt ist, vor dem Schließen nachfragen. */
function useLeaveWarning(on: boolean) {
  useEffect(() => {
    if (!on) return;
    const f = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", f);
    return () => window.removeEventListener("beforeunload", f);
  }, [on]);
}

export function ScanPage({ preset }: { preset: string | null }) {
  const { area, go, setArea, show } = useApp();
  const { busy, run } = useAction();
  const [pages, setPages] = useState<PageState[]>([]);
  const [queue, setQueue] = useState<PageState[]>([]);
  const [file, setFile] = useState<FileInput | null>(null);
  const [v, setV] = useState<DocInput>(() => ({
    area, category: preset && CATEGORIES[area].some((c) => c.id === preset) ? preset : area === "geschaeft" ? "rechnung_ein" : "rechnung",
    title: "", partner: "", date: "", amount: "", number: "", note: "",
  }));
  const [checked, setChecked] = useState(false);
  useLeaveWarning(pages.length > 0 || queue.length > 0 || !!file);

  const pick = (list: FileList | null) => {
    const files = Array.from(list ?? []);
    if (!files.length) return;
    void run(async () => {
      const xml = files.find((f) => /\.xml$/i.test(f.name) || /\/xml$/.test(f.type));
      if (xml) {
        if (files.length > 1 || pages.length) throw new UserError("Bitte eine XML-Rechnung immer einzeln ablegen.");
        const data = await xml.arrayBuffer();
        const e = parseEInvoice(data);
        if (!e) throw new UserError(`„${xml.name}“ ist keine lesbare E-Rechnung (XRechnung oder ZUGFeRD-XML).`);
        setFile({ name: xml.name, type: "application/xml", data, source: "datei" });
        setV((o) => ({
          ...o, partner: e.seller, number: e.number, date: /^\d{4}-\d{2}-\d{2}$/.test(e.date) ? e.date : o.date,
          amount: !e.currency || e.currency === "EUR" ? amountDe(e.total || e.payable) : "", title: `${e.credit ? "Gutschrift" : "E-Rechnung"} ${e.number} ${e.seller}`.trim(),
        }));
        return;
      }
      const isPdf = (f: File) => f.type === "application/pdf" || /\.pdf$/i.test(f.name);
      if (files.some(isPdf)) {
        if (files.length > 1 || pages.length) throw new UserError("Bitte ein PDF immer einzeln ablegen, ohne weitere Bilder.");
        const f = files[0];
        if (f.size > 30 * 1048576) throw new UserError("Die Datei ist größer als 30 MB.");
        const data = await f.arrayBuffer();
        if (!new TextDecoder("latin1").decode(data.slice(0, 1024)).includes("%PDF-")) throw new UserError(`„${f.name}“ ist kein lesbares PDF.`);
        setFile({ name: f.name, type: "application/pdf", data, source: "datei" });
        return;
      }
      const out: PageState[] = [];
      for (const f of files) {
        const { blob, img } = await normalizePhoto(f, f.name);
        out.push({ key: ++keys, blob, w: img.width, h: img.height, quad: detectPage(img) ?? FULL, filter: "farbe", turns: 0 });
      }
      setQueue((q) => [...q, ...out]);
    });
  };

  if (queue.length) {
    const p = queue[0];
    return <Crop key={p.key} page={p} more={queue.length - 1} onCancel={() => setQueue(queue.slice(1))} onDone={(d) => {
      setPages((all) => (all.some((x) => x.key === d.key) ? all.map((x) => (x.key === d.key ? d : x)) : [...all, d]));
      setChecked(false);
      setQueue((q) => q.slice(1));
    }} />;
  }

  const save = (next: boolean) => run(async () => {
    const twin = await findSimilar(v);
    if (twin && !window.confirm(`„${twin.title}“ hat dasselbe Datum und denselben Betrag. Trotzdem noch einmal ablegen?`)) return;
    let f = file;
    if (!f) {
      const data = await pagesToPdf(pages.map((p) => p.out!), v.title.trim() || "Scan");
      f = { name: `scan_${v.date}.pdf`, type: "application/pdf", data, thumb: pages[0].out!.thumb, source: "scan", checked, originals: await Promise.all(pages.map((p) => p.blob.arrayBuffer())) };
    }
    const id = await addDoc(v, f);
    setArea(v.area);
    if (!next) { go(`/dokument/${id}`, { ok: "Abgelegt." }); return; }
    // Bereich und Ordner bleiben für den nächsten Beleg, alles andere wird leer.
    setPages([]); setFile(null); setChecked(false);
    setV({ ...v, title: "", partner: "", date: "", amount: "", number: "", note: "" });
    show({ ok: `Abgelegt als Nr. ${id}. Weiter mit dem nächsten.` });
  });
  const move = (i: number) => setPages((a) => { const b = [...a]; [b[i - 1], b[i]] = [b[i], b[i - 1]]; return b; });
  const has = pages.length > 0 || file;
  const paper = pages.length > 0 && v.area === "geschaeft";

  return (
    <>
      <h1>Scannen</h1>
      <Notice />
      {!file && (
        <div className="card">
          {!pages.length && <p className="hint">Lege das Blatt auf einen dunklen Untergrund. Die Ränder werden erkannt, du kannst sie danach anpassen.</p>}
          <div className="actions">
            <label className={`btn${busy ? " disabled" : ""}`}>📷 {pages.length ? "Nächste Seite" : "Aufnehmen"}
              <input type="file" accept="image/*" capture="environment" hidden disabled={busy} onChange={(e) => { pick(e.target.files); e.target.value = ""; }} /></label>
            <label className={`btn secondary${busy ? " disabled" : ""}`}>{pages.length ? "Bilder wählen" : "PDF, Bild, XML"}
              <input type="file" accept="application/pdf,.pdf,image/*,.xml,text/xml,application/xml" multiple hidden disabled={busy} onChange={(e) => { pick(e.target.files); e.target.value = ""; }} /></label>
          </div>
          {busy && <p className="hint">Wird verarbeitet …</p>}
          <div className="thumbs scanpages">
            {pages.map((p, i) => (
              <div key={p.key}>
                <button type="button" className="thumbbtn" aria-label={`Seite ${i + 1} bearbeiten`} onClick={() => setQueue([p])}><JpegImage data={p.out!.thumb} /></button>
                <div className="row nowrap spread"><span className="small muted">{i + 1}</span>
                  {i > 0 && <button type="button" className="secondary small" aria-label={`Seite ${i + 1} nach vorn`} onClick={() => move(i)}>←</button>}
                  <button type="button" className="danger small" aria-label={`Seite ${i + 1} entfernen`} onClick={() => setPages(pages.filter((x) => x.key !== p.key))}>✕</button></div>
              </div>
            ))}
          </div>
        </div>
      )}
      {file && <div className="card spread"><span>📄 <strong>{file.name}</strong><span className="muted small block">{(file.data.byteLength / 1024).toFixed(0)} KB, wird unverändert abgelegt</span></span>
        <button type="button" className="danger small" aria-label="Datei entfernen" onClick={() => setFile(null)}>✕</button></div>}
      {has && (
        <form className="card" onSubmit={(e) => { e.preventDefault(); void save((e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "weiter"); }}>
          <DocFields value={v} onChange={setV} />
          {v.area === "geschaeft" && <p className="hint">Geschäftliche Dokumente lassen sich danach nicht mehr löschen, nur stornieren.</p>}
          {paper && <label className="check"><input type="checkbox" required checked={checked} onChange={(e) => setChecked(e.target.checked)} /><span>Mit dem Papier verglichen: lesbar und vollständig, auch die Rückseite</span></label>}
          {paper && <p className="hint">Das ganze Foto wird ohne Zuschnitt und Filter mitgespeichert.</p>}
          <button type="submit" value="weiter" className="wide" disabled={busy}>{busy ? "Wird abgelegt …" : "Ablegen und nächster Beleg"}</button>
          <button type="submit" value="fertig" className="secondary wide" style={{ marginTop: 10 }} disabled={busy}>Ablegen und ansehen</button>
        </form>
      )}
    </>
  );
}

const FILTERS: [Filter, string][] = [["farbe", "Farbe"], ["sw", "S/W"], ["original", "Original"]];

function Crop({ page, more, onDone, onCancel }: { page: PageState; more: number; onDone: (p: PageState) => void; onCancel: () => void }) {
  const { busy, run } = useAction();
  const [quad, setQuad] = useState(page.quad);
  const [filter, setFilter] = useState(page.filter);
  const [turns, setTurns] = useState(page.turns);
  const [preview, setPreview] = useState<PageState | null>(null);
  const [url, setUrl] = useState<string>();
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ i: number; dx: number; dy: number } | null>(null);
  useEffect(() => { const u = URL.createObjectURL(page.blob); setUrl(u); return () => URL.revokeObjectURL(u); }, [page.blob]);
  const at = (e: PointerEvent) => { const r = box.current!.getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }; };
  const clamp = (n: number) => Math.min(1, Math.max(0, n));
  const ok = validQuad(quad);
  const update = (p: Partial<PageState>) => run(async () => setPreview(await render({ ...page, quad, filter, turns, ...p })));

  if (preview) {
    return (
      <>
        <h1>Prüfen</h1>
        <Notice />
        <div className="pages"><JpegImage data={preview.out!.data} alt="Vorschau" /></div>
        <div className="seg" role="group" aria-label="Farbe">
          {FILTERS.map(([f, l]) => <button key={f} type="button" disabled={busy} className={filter === f ? "on" : ""} aria-pressed={filter === f} onClick={() => { setFilter(f); void update({ filter: f }); }}>{l}</button>)}
        </div>
        <div className="row stickybar">
          <button type="button" className="secondary" disabled={busy} onClick={() => setPreview(null)}>Rahmen</button>
          <button type="button" className="secondary" disabled={busy} aria-label="Drehen" onClick={() => { const n = (turns + 1) % 4; setTurns(n); void update({ turns: n }); }}>↻ Drehen</button>
          <button type="button" className="grow" disabled={busy} onClick={() => onDone(preview)}>{busy ? "…" : "Übernehmen"}</button>
        </div>
      </>
    );
  }
  return (
    <>
      <h1>Rahmen</h1>
      <Notice />
      <p className="hint">Zieh die Punkte auf die Ecken des Blatts.{more > 0 && ` Danach noch ${more} Bild(er).`}</p>
      <div className="crop" ref={box} style={{ aspectRatio: `${page.w} / ${page.h}`, width: `min(100%, calc(62dvh * ${page.w / page.h}))` }}>
        {url && <img src={url} alt="Aufnahme" draggable={false} />}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <path fillRule="evenodd" d={`M0 0H100V100H0Z M${quad.map((p) => `${p.x * 100} ${p.y * 100}`).join("L")}Z`} fill="rgba(0,0,0,.5)" />
          <polygon points={quad.map((p) => `${p.x * 100},${p.y * 100}`).join(" ")} fill="none" stroke={ok ? "#3EF0B1" : "#FF6B81"} strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
        </svg>
        {quad.map((p, i) => (
          <span key={i} className="handle" role="slider" tabIndex={0} aria-label={["Ecke oben links", "Ecke oben rechts", "Ecke unten rechts", "Ecke unten links"][i]} aria-valuenow={Math.round(p.x * 100)}
            aria-valuetext={`${Math.round(p.x * 100)} % von links, ${Math.round(p.y * 100)} % von oben`} style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%` }}
            onPointerDown={(e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); const m = at(e); drag.current = { i, dx: p.x - m.x, dy: p.y - m.y }; }}
            onPointerMove={(e) => {
              const d = drag.current;
              if (!d || d.i !== i) return;
              const m = at(e);
              setQuad((q) => q.map((x, n) => (n === i ? { x: clamp(m.x + d.dx), y: clamp(m.y + d.dy) } : x)) as Quad);
            }}
            onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}
            onKeyDown={(e) => {
              const s = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
              if (!s) return;
              e.preventDefault();
              setQuad((q) => q.map((x, n) => (n === i ? { x: clamp(x.x + s[0] * 0.01), y: clamp(x.y + s[1] * 0.01) } : x)) as Quad);
            }} />
        ))}
      </div>
      {!ok && <div className="notice warn">Die Ecken überkreuzen sich. Bitte so setzen, dass sie ein Viereck bilden.</div>}
      <div className="row stickybar">
        <button type="button" className="secondary" onClick={onCancel}>Verwerfen</button>
        <button type="button" className="secondary" onClick={() => setQuad(FULL)}>Ganzes Bild</button>
        <button type="button" className="grow" disabled={busy || !ok} onClick={() => void update({})}>{busy ? "Moment …" : "Weiter"}</button>
      </div>
    </>
  );
}
