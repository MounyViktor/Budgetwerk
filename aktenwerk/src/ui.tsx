import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { copyText } from "./lib/device";
import type { Area } from "./lib/types";

const read = () => window.location.hash.slice(1) || "/";
export function useRoute() {
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const on = () => { setRoute(read()); window.scrollTo(0, 0); };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return route;
}

export interface Flash { ok?: string; fehler?: string }
interface AppState { flash: Flash; go: (path: string, f?: Flash) => void; show: (f: Flash) => void; area: Area; setArea: (a: Area) => void }
const Ctx = createContext<AppState>(null!);
export const useApp = () => useContext(Ctx);

export function AppProvider({ route, children }: { route: string; children: ReactNode }) {
  const [state, setState] = useState<{ route: string; flash: Flash }>({ route, flash: {} });
  const [area, set] = useState<Area>(() => (localStorage.getItem("aw_area") === "privat" ? "privat" : "geschaeft"));
  const setArea = useCallback((a: Area) => { set(a); try { localStorage.setItem("aw_area", a); } catch { /* privat */ } }, []);
  const go = useCallback((path: string, f: Flash = {}) => { setState({ route: path, flash: f }); window.location.hash = path; }, []);
  const show = useCallback((f: Flash) => { setState({ route: read(), flash: f }); window.scrollTo(0, 0); }, []);
  return <Ctx.Provider value={{ flash: state.route === route ? state.flash : {}, go, show, area, setArea }}>{children}</Ctx.Provider>;
}

export function Notice() {
  const { flash } = useApp();
  return (
    <>
      {flash.fehler && <div className="notice err" role="alert">{flash.fehler}</div>}
      {flash.ok && <div className="notice ok" role="status">{flash.ok}</div>}
    </>
  );
}

export function useData<T>(load: () => Promise<T>, deps: unknown[] = []): { data: T | undefined; reload: () => void } {
  const [data, setData] = useState<T>();
  const [tick, setTick] = useState(0);
  const { show } = useApp();
  useEffect(() => {
    let alive = true;
    load().then((d) => { if (alive) setData(d); }).catch((e) => { if (alive) show({ fehler: (e as Error).message }); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return { data, reload: useCallback(() => setTick((t) => t + 1), []) };
}

export function useAction() {
  const { show } = useApp();
  const [busy, setBusy] = useState(false);
  const run = useCallback(async (fn: () => Promise<void>) => {
    setBusy(true);
    try { await fn(); } catch (e) { show({ fehler: (e as Error).message }); } finally { setBusy(false); }
  }, [show]);
  return { busy, run };
}

export const Link = ({ to, className, children }: { to: string; className?: string; children: ReactNode }) => <a href={`#${to}`} className={className}>{children}</a>;

export function CopyButton({ text, label }: { text: string; label: string }) {
  const [state, setState] = useState<"idle" | "ok" | "fail">("idle");
  return (
    <button type="button" className="secondary small" onClick={async () => {
      setState((await copyText(text)) ? "ok" : "fail");
      setTimeout(() => setState("idle"), 2000);
    }}>{state === "ok" ? "Kopiert ✓" : state === "fail" ? "Nicht möglich" : label}</button>
  );
}

export function JpegImage({ data, alt = "" }: { data: ArrayBuffer | Uint8Array; alt?: string }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    const u = URL.createObjectURL(new Blob([data as BlobPart], { type: "image/jpeg" }));
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [data]);
  return url ? <img src={url} alt={alt} /> : null;
}

export function AreaSwitch() {
  const { area, setArea } = useApp();
  return (
    <div className="seg" role="group" aria-label="Bereich">
      {([["geschaeft", "Geschäftlich"], ["privat", "Privat"]] as const).map(([a, l]) => (
        <button key={a} type="button" className={area === a ? "on" : ""} aria-pressed={area === a} onClick={() => setArea(a)}>{l}</button>
      ))}
    </div>
  );
}
