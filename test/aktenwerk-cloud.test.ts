import { beforeEach, expect, it, vi } from "vitest";
const mem = new Map<string, string>();
vi.stubGlobal("localStorage", { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, v); }, removeItem: (k: string) => { mem.delete(k); } });
mem.set("aw_dropbox", JSON.stringify({ refresh_token: "r", access_token: "a", expires_at: Date.now() + 1e9 }));

/** Dropbox im Speicher, mit denselben Regeln für add, update und overwrite. */
const files = new Map<string, { data: ArrayBuffer; rev: string }>();
let n = 0, failAfter = Infinity, loseReply = false;
const uploads: string[] = [];
const conflict = (s: string) => new Response(JSON.stringify({ error_summary: s }), { status: 409 });
vi.stubGlobal("fetch", async (url: string, init: { headers: Record<string, string>; body: unknown }) => {
  if (url.endsWith("/upload")) {
    const { path, mode } = JSON.parse(init.headers["Dropbox-API-Arg"]);
    if (uploads.length >= failAfter) throw new TypeError("offline");
    const data = init.body as ArrayBuffer, old = files.get(path);
    const same = old && Buffer.from(old.data).equals(Buffer.from(data));
    if (mode === "add" && old && !same) return conflict("path/conflict/file");
    if (mode.update && old?.rev !== mode.update) return conflict("path/conflict/file");
    if (!same) files.set(path, { data: data.slice(0), rev: `r${++n}` });
    uploads.push(path);
    if (loseReply && path.endsWith("data.json")) { loseReply = false; throw new TypeError("offline"); }
    return Response.json({ rev: files.get(path)!.rev });
  }
  if (url.endsWith("/download")) {
    const f = files.get(JSON.parse(init.headers["Dropbox-API-Arg"]).path)!;
    return new Response(f.data.slice(0), { headers: { "Dropbox-API-Result": JSON.stringify({ rev: f.rev }) } });
  }
  const { path } = JSON.parse(init.body as string);
  if (url.endsWith("/get_metadata")) return files.has(path) ? Response.json({ rev: files.get(path)!.rev }) : conflict("path/not_found");
  if (url.endsWith("/delete_v2")) return files.delete(path) ? Response.json({}) : conflict("path_lookup/not_found");
  if (url.endsWith("/list_folder")) return Response.json({ entries: [...new Set([...files.keys()].map((k) => k.split("/")[1]))].map((name) => ({ ".tag": "folder", name })), has_more: false, cursor: "" });
  throw new Error(url);
});

const { cloudStatus, listCloudBackups, restoreFromCloud, setWithPrivate, syncCloud } = await import("../aktenwerk/src/lib/cloud");
const { backupStatus, verify } = await import("../aktenwerk/src/lib/archive");
const { addDoc, allDocs, deletePrivateDoc, updateDoc } = await import("../aktenwerk/src/lib/store");
const { resetForTests } = await import("../aktenwerk/src/lib/db");

const data = (t: string) => new TextEncoder().encode(t).buffer as ArrayBuffer;
const input = (area: "geschaeft" | "privat", title: string) => ({ area, category: "sonstiges", title, partner: "", date: "2026-12-01", amount: "", number: "", note: "" });
const add = (area: "geschaeft" | "privat", title: string) => addDoc(input(area, title), { name: "a.xml", type: "application/xml", data: data(title), source: "datei" });
const docFiles = () => [...files.keys()].filter((k) => !k.endsWith("data.json"));

beforeEach(async () => { await resetForTests(); files.clear(); uploads.length = 0; failAfter = Infinity; });

it("kopiert nur Neues, löscht nur Privates und stellt vollständig wieder her", async () => {
  await syncCloud();
  expect(files.size).toBe(0); // leere App legt nichts an
  const g = await add("geschaeft", "Beleg");
  const p = await add("privat", "Pass");
  await syncCloud();
  expect(cloudStatus().error).toBeNull();
  expect(docFiles().map((k) => k.split("/")[2]).sort()).toEqual(["Geschäftlich", "Privat"]);
  expect((await backupStatus()).changes).toBe(0);
  uploads.length = 0;
  await syncCloud();
  expect(uploads).toEqual([]);
  await updateDoc(g, input("geschaeft", "Beleg neu"));
  await syncCloud();
  expect(uploads.map((u) => u.split("/").pop())).toEqual(["data.json"]);
  await deletePrivateDoc(p);
  await syncCloud();
  expect(docFiles()).toHaveLength(1);

  const before = await allDocs();
  await resetForTests();
  const [b] = await listCloudBackups();
  expect(await restoreFromCloud(b)).toBe(1);
  expect(await allDocs()).toEqual(before);
  expect((await verify()).problems).toEqual([]);
  await add("geschaeft", "Danach");
  await syncCloud();
  expect(cloudStatus().error).toBeNull();
  expect(await listCloudBackups()).toHaveLength(1);
});

it("macht nach Abbruch weiter und erkennt den eigenen Stand bei verlorener Antwort", async () => {
  for (const t of ["a", "b", "c"]) await add("geschaeft", t);
  failAfter = 2;
  await syncCloud();
  expect(cloudStatus().error).toMatch(/Verbindung/);
  expect((await backupStatus()).changes).toBe(3);
  failAfter = Infinity; loseReply = true;
  await syncCloud();
  await add("geschaeft", "d");
  await syncCloud();
  expect(cloudStatus().error).toBeNull();
  expect(await listCloudBackups()).toMatchObject([{ docs: 4 }]);
  expect(uploads.filter((u) => !u.endsWith("data.json"))).toHaveLength(4);
});

it("überschreibt nie die Ablage eines anderen Geräts", async () => {
  await add("geschaeft", "Gerät A");
  await syncCloud();
  const key = [...files.keys()].find((k) => k.endsWith("data.json"))!;
  const foreign = data(JSON.stringify({ format: "aktenwerk-sicherung", created_at: "2026-01-01", docs: [], audit: [{ id: 1, hash: "fremd" }] }));
  files.set(key, { data: foreign, rev: "fremd" });
  await add("geschaeft", "Neu");
  await syncCloud();
  expect(files.get(key)!.data).toBe(foreign);
  expect((await listCloudBackups()).map((b) => b.docs).sort()).toEqual([0, 2]);
  expect(docFiles()).toHaveLength(4); // im neuen Ordner liegt wieder alles, der alte bleibt unberührt
});

it("kopiert Originalfotos mit, setzt dazwischen fort und stellt sie wieder her", async () => {
  await addDoc(input("geschaeft", "Bon"), { name: "s.pdf", type: "application/pdf", data: data("scan"), source: "scan", checked: true, originals: [data("f1"), data("f2")] });
  failAfter = 2;
  await syncCloud();
  failAfter = Infinity;
  await syncCloud();
  expect(uploads.filter((u) => !u.endsWith("data.json"))).toHaveLength(3);
  const before = await allDocs();
  await resetForTests();
  await restoreFromCloud((await listCloudBackups())[0]);
  expect(await allDocs()).toEqual(before);
  expect((await verify()).problems).toEqual([]);
  uploads.length = 0;
  await syncCloud();
  expect(uploads.filter((u) => !u.endsWith("data.json"))).toEqual([]);
});

it("lässt Private auf Wunsch weg und zählt das nicht als volle Sicherung", async () => {
  await add("geschaeft", "Beleg");
  await add("privat", "Pass");
  await syncCloud();
  await setWithPrivate(false);
  expect(docFiles()).toHaveLength(1);
  await add("privat", "Arzt");
  await syncCloud();
  expect([...files.values()].map((f) => Buffer.from(f.data).toString()).join()).not.toMatch(/Arzt|Pass/);
  expect((await backupStatus()).changes).toBe(1);
});
