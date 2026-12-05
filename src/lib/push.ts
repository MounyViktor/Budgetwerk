// Erinnerungen um 8 und 14 Uhr über einen kleinen Cloudflare Worker (Ordner worker/).
// Der Worker erfährt nur, wie viele Aufgaben pro Tag offen sind – keine Titel.
import { onChange } from "./db";
import { today } from "./format";
import { loadTasks } from "./store";
import { addDays } from "./tasks";
import type { Task } from "./types";

export const PUSH_URL: string = String(import.meta.env?.VITE_PUSH_URL ?? "").replace(/\/$/, "");
const ID_KEY = "budgetwerk:push-id";
const ON_KEY = "budgetwerk:push-on";

const ls = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* privat */ } },
  del: (k: string) => { try { localStorage.removeItem(k); } catch { /* privat */ } },
};

export type PushState = "nicht-eingerichtet" | "nicht-unterstuetzt" | "installieren" | "blockiert" | "aus" | "an";

export function pushState(): PushState {
  if (!PUSH_URL) return "nicht-eingerichtet";
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
    // iPhone: Push gibt es nur in der Home-Bildschirm-App (ab iOS 16.4)
    return /iPad|iPhone|iPod/.test(navigator.userAgent) ? "installieren" : "nicht-unterstuetzt";
  }
  if (Notification.permission === "denied") return "blockiert";
  return ls.get(ON_KEY) === "1" && Notification.permission === "granted" ? "an" : "aus";
}

function deviceId(): string {
  let id = ls.get(ID_KEY);
  if (!id) { id = crypto.randomUUID(); ls.set(ID_KEY, id); }
  return id;
}

function urlB64ToBytes(s: string): Uint8Array<ArrayBuffer> {
  const raw = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

async function api(path: string, body?: unknown) {
  const res = await fetch(`${PUSH_URL}${path}`, body === undefined ? undefined : {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  if (!res.ok) throw Object.assign(new Error(`Erinnerungs-Server antwortet nicht (${res.status}).`), { status: res.status });
  return res.json();
}

/** Offene Aufgaben je Tag für die nächsten 21 Tage. Überfälliges zählt mit, solange es offen ist. */
export function openPerDay(tasks: Task[], from = today()): Record<string, number> {
  const open = tasks.filter((t) => !t.done && t.date);
  const days: Record<string, number> = {};
  for (let i = 0; i < 21; i++) {
    const d = addDays(from, i);
    days[d] = open.filter((t) => t.date! <= d).length;
  }
  return days;
}

export async function enablePush(): Promise<void> {
  if (pushState() === "installieren") throw new Error("Auf dem iPhone gehen Erinnerungen nur in der App vom Home-Bildschirm (ab iOS 16.4).");
  if (pushState() === "nicht-unterstuetzt") throw new Error("Dieser Browser unterstützt keine Erinnerungen.");
  const perm = await Notification.requestPermission();
  if (perm !== "granted") throw new Error("Mitteilungen wurden nicht erlaubt. Du kannst sie in den iPhone-Einstellungen → Budgetwerk → Mitteilungen einschalten.");
  const reg = await navigator.serviceWorker.ready;
  const { publicKey } = await api("/vapid");
  const old = await reg.pushManager.getSubscription();
  if (old) await old.unsubscribe().catch(() => undefined);
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToBytes(publicKey) });
  const { tasks } = await loadTasks();
  await api("/subscribe", { id: deviceId(), subscription: sub.toJSON(), days: openPerDay(tasks) });
  ls.set(ON_KEY, "1");
}

export async function disablePush(): Promise<void> {
  ls.del(ON_KEY);
  try {
    const reg = await navigator.serviceWorker.ready;
    await (await reg.pushManager.getSubscription())?.unsubscribe();
  } catch { /* egal */ }
  await api("/unsubscribe", { id: deviceId() }).catch(() => undefined);
}

export async function testPush(): Promise<void> {
  await api("/test", { id: deviceId() });
}

/** Zahl auf dem App-Symbol: heute offene (inkl. überfällige) Aufgaben */
async function updateBadge(tasks: Task[]) {
  const n = openPerDay(tasks)[today()] ?? 0;
  const nav = navigator as Navigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
  try { if (n > 0) await nav.setAppBadge?.(n); else await nav.clearAppBadge?.(); } catch { /* nicht unterstützt */ }
}

let timer: ReturnType<typeof setTimeout> | undefined;
let lastSent = "";

/** Meldet Änderungen an den Aufgaben (gebündelt) an den Server und aktualisiert die Zahl am App-Symbol. */
export async function syncNow(force = false) {
  const { tasks } = await loadTasks();
  await updateBadge(tasks);
  if (pushState() !== "an") return;
  const days = openPerDay(tasks);
  const key = JSON.stringify(days);
  if (!force && key === lastSent) return;
  try {
    await api("/days", { id: deviceId(), days });
    lastSent = key;
  } catch (e) {
    // Abo auf dem Server verschwunden (z. B. abgelaufen) → in der App als „aus“ zeigen
    if ((e as { status?: number }).status === 404) ls.del(ON_KEY);
    throw e;
  }
}

export function startPushSync() {
  const run = () => { void syncNow().catch(() => undefined); };
  run();
  const off = onChange(() => { clearTimeout(timer); timer = setTimeout(run, 1500); });
  const vis = () => { if (document.visibilityState === "visible") run(); };
  document.addEventListener("visibilitychange", vis);
  return () => { off(); document.removeEventListener("visibilitychange", vis); };
}
