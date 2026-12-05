// Budgetwerk-Erinnerungen: kleiner Cloudflare Worker.
// Die App meldet je Gerät nur, wie viele Aufgaben pro Tag offen sind (keine Titel).
// Stündlich prüft der Worker die Uhrzeit in Berlin und schickt um 8 und 14 Uhr
// eine Benachrichtigung – aber nur, wenn für heute noch etwas offen ist.
import { generateVapidKeys, sendPush } from "./webpush.js";

const SUBJECT = "https://mounyviktor.github.io/Budgetwerk/";
const HOURS = [8, 14];
const ALLOWED_ORIGINS = ["https://mounyviktor.github.io", "http://localhost:5173", "http://localhost:4173"];

const cors = (req) => {
  const origin = req.headers.get("Origin") ?? "";
  return {
    "Access-Control-Allow-Origin": ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
  };
};

const json = (req, data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json", ...cors(req) } });

/** VAPID-Schlüssel werden beim ersten Aufruf erzeugt und im KV gespeichert. */
async function vapid(env) {
  const stored = await env.PUSH.get("vapid", "json");
  if (stored) return stored;
  const keys = await generateVapidKeys();
  await env.PUSH.put("vapid", JSON.stringify(keys));
  return keys;
}

function berlin(date = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23",
  }).formatToParts(date).map((p) => [p.type, p.value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
}

const validId = (id) => typeof id === "string" && /^[a-zA-Z0-9-]{16,64}$/.test(id);
const validDays = (days) => days && typeof days === "object" && Object.entries(days).length <= 60
  && Object.entries(days).every(([k, v]) => /^\d{4}-\d{2}-\d{2}$/.test(k) && Number.isInteger(v) && v >= 0 && v < 10000);

function message(count, hour) {
  const n = count === 1 ? "1 Aufgabe" : `${count} Aufgaben`;
  return hour < 12
    ? { title: "Guten Morgen ☀️", body: `Heute stehen ${n} an. Schau kurz in deinen Tagesablauf.` }
    : { title: "Kurzer Check", body: `Noch ${n} offen für heute.` };
}

async function notify(env, id, rec, payload) {
  const status = await sendPush(rec.subscription, payload, await vapid(env), SUBJECT);
  if (status === 404 || status === 410) await env.PUSH.delete(`sub:${id}`); // Abo abgelaufen
  return status;
}

export default {
  async fetch(req, env) {
    if (req.method === "OPTIONS") return new Response(null, { headers: cors(req) });
    const { pathname } = new URL(req.url);
    try {
      if (req.method === "GET" && pathname === "/vapid") return json(req, { publicKey: (await vapid(env)).publicKey });
      if (req.method === "GET" && pathname === "/") return json(req, { ok: true, service: "budgetwerk-push" });
      if (req.method !== "POST") return json(req, { error: "Nicht gefunden" }, 404);
      const body = await req.json();
      if (!validId(body.id)) return json(req, { error: "Ungültige Geräte-ID" }, 400);
      const key = `sub:${body.id}`;

      if (pathname === "/subscribe") {
        const s = body.subscription;
        if (!s?.endpoint?.startsWith("https://") || !s.keys?.p256dh || !s.keys?.auth) return json(req, { error: "Ungültiges Abo" }, 400);
        const days = validDays(body.days) ? body.days : {};
        await env.PUSH.put(key, JSON.stringify({ subscription: { endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth } }, days, updated: Date.now() }));
        return json(req, { ok: true });
      }
      if (pathname === "/days") {
        if (!validDays(body.days)) return json(req, { error: "Ungültige Daten" }, 400);
        const rec = await env.PUSH.get(key, "json");
        if (!rec) return json(req, { error: "Nicht angemeldet" }, 404);
        await env.PUSH.put(key, JSON.stringify({ ...rec, days: body.days, updated: Date.now() }));
        return json(req, { ok: true });
      }
      if (pathname === "/unsubscribe") {
        await env.PUSH.delete(key);
        return json(req, { ok: true });
      }
      if (pathname === "/test") {
        const rec = await env.PUSH.get(key, "json");
        if (!rec) return json(req, { error: "Nicht angemeldet" }, 404);
        const status = await notify(env, body.id, rec, { title: "Budgetwerk", body: "Erinnerungen sind eingerichtet ✓", url: "./#/aufgaben" });
        return json(req, { ok: status < 300, status }, status < 300 ? 200 : 502);
      }
      return json(req, { error: "Nicht gefunden" }, 404);
    } catch (e) {
      return json(req, { error: String(e?.message ?? e) }, 500);
    }
  },

  async scheduled(event, env) {
    const { day, hour } = berlin(new Date(event?.scheduledTime ?? Date.now()));
    if (!HOURS.includes(hour)) return;
    let cursor;
    do {
      const page = await env.PUSH.list({ prefix: "sub:", cursor });
      for (const k of page.keys) {
        const rec = await env.PUSH.get(k.name, "json");
        const count = rec?.days?.[day] ?? 0;
        if (!rec || count <= 0) continue; // nichts offen → keine Erinnerung
        // Schon heute zu dieser Stunde verschickt? (falls der Cron doppelt läuft)
        const sentKey = `sent:${k.name.slice(4)}:${day}:${hour}`;
        if (await env.PUSH.get(sentKey)) continue;
        await notify(env, k.name.slice(4), rec, { ...message(count, hour), count, url: "./#/aufgaben" });
        await env.PUSH.put(sentKey, "1", { expirationTtl: 2 * 86400 });
      }
      cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor);
  },
};
