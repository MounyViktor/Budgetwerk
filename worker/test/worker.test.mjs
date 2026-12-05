// Prüft den Worker mit einem nachgebauten KV-Speicher und abgefangenem fetch.
// Start: node worker/test/worker.test.mjs
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { b64u } from "../src/webpush.js";

const store = new Map();
const env = { PUSH: {
  get: async (k, t) => (store.has(k) ? (t === "json" ? JSON.parse(store.get(k)) : store.get(k)) : null),
  put: async (k, v) => { store.set(k, v); },
  delete: async (k) => { store.delete(k); },
  list: async ({ prefix }) => ({ keys: [...store.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }),
} };

const sent = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => { sent.push({ url, init }); return new Response(null, { status: 201 }); };

const post = (path, body) => worker.fetch(new Request(`https://w.example${path}`, { method: "POST", body: JSON.stringify(body), headers: { Origin: "https://mounyviktor.github.io" } }), env);

// Ein echtes Geräte-Schlüsselpaar für die Verschlüsselung
const ua = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
const p256dh = b64u(await crypto.subtle.exportKey("raw", ua.publicKey));
const auth = b64u(crypto.getRandomValues(new Uint8Array(16)));
const id = "device-1234567890abcdef";

const vap = await (await worker.fetch(new Request("https://w.example/vapid"), env)).json();
assert.ok(vap.publicKey.length > 80);
let r = await post("/subscribe", { id, subscription: { endpoint: "https://web.push.apple.com/xyz", keys: { p256dh, auth } }, days: { "2026-12-07": 3, "2026-12-08": 0 } });
assert.equal(r.status, 200);
assert.equal(r.headers.get("Access-Control-Allow-Origin"), "https://mounyviktor.github.io");

// 8:00 Berlin (7:00 UTC im Winter) am 7.12. → Benachrichtigung
await worker.scheduled({ scheduledTime: Date.parse("2026-12-07T07:00:00Z") }, env);
assert.equal(sent.length, 1);
assert.equal(sent[0].init.headers["Content-Encoding"], "aes128gcm");
assert.match(sent[0].init.headers.Authorization, /^vapid t=.+, k=/);
// Doppelter Lauf in derselben Stunde → nichts Neues
await worker.scheduled({ scheduledTime: Date.parse("2026-12-07T07:00:30Z") }, env);
assert.equal(sent.length, 1);
// 9:00 Berlin → keine Erinnerungszeit
await worker.scheduled({ scheduledTime: Date.parse("2026-12-07T08:00:00Z") }, env);
assert.equal(sent.length, 1);
// Alles erledigt gemeldet → um 14 Uhr nichts
await post("/days", { id, days: { "2026-12-07": 0 } });
await worker.scheduled({ scheduledTime: Date.parse("2026-12-07T13:00:00Z") }, env);
assert.equal(sent.length, 1);
// Am 8.12. nichts offen → nichts
await worker.scheduled({ scheduledTime: Date.parse("2026-12-08T07:00:00Z") }, env);
assert.equal(sent.length, 1);
// Sommerzeit: 14 Uhr Berlin = 12 Uhr UTC
await post("/days", { id, days: { "2027-07-01": 2 } });
await worker.scheduled({ scheduledTime: Date.parse("2027-07-01T12:00:00Z") }, env);
assert.equal(sent.length, 2);
// Abgelaufenes Abo wird entfernt
globalThis.fetch = async () => new Response(null, { status: 410 });
r = await post("/test", { id });
assert.equal(r.status, 502);
assert.equal(store.has(`sub:${id}`), false);
// Ungültige Eingaben
assert.equal((await post("/days", { id: "x", days: {} })).status, 400);
globalThis.fetch = realFetch;
console.log("worker ok");
