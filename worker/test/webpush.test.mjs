// Prüft die Verschlüsselung gegen das Beispiel aus RFC 8291, Anhang A.
// Start: node worker/test/webpush.test.mjs
import assert from "node:assert/strict";
import { b64u, encryptPayload, generateVapidKeys, unb64u, vapidHeader } from "../src/webpush.js";

const out = await encryptPayload(
  "When I grow up, I want to be a watermelon",
  "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  "BTBZMqHH6r4Tts7J_aSIgg",
  {
    asPrivate: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
    asPublic: "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8",
    salt: "DGv6ra1nlYgDCS1FRnbzlw",
  },
);
assert.equal(b64u(out),
  "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN");

// VAPID-Kopf lässt sich mit dem öffentlichen Schlüssel prüfen
const vapid = await generateVapidKeys();
const h = await vapidHeader("https://web.push.apple.com/abc", vapid, "https://example.org/");
const [, token] = h.match(/t=([^,]+)/);
const [hd, cl, sig] = token.split(".");
const pub = await crypto.subtle.importKey("raw", unb64u(vapid.publicKey), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
assert.ok(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pub, unb64u(sig), new TextEncoder().encode(`${hd}.${cl}`)));
assert.equal(JSON.parse(new TextDecoder().decode(unb64u(cl))).aud, "https://web.push.apple.com");
console.log("webpush ok");
