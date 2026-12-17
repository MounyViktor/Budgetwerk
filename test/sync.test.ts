import { beforeEach, describe, expect, it, vi } from "vitest";
import { decidePart, getSyncStatus, resolveConflict, SYNC_PATH, syncNow } from "../src/lib/sync";
import { createExpense } from "../teilewerk/src/lib/records";
import { all as twAll } from "../teilewerk/src/lib/db";
import { buildBackup } from "../teilewerk/src/lib/backup";
import { loadAll } from "../src/lib/load";
import { resetForTests } from "../src/lib/db";
import { resetForTests as resetTeilewerk } from "../teilewerk/src/lib/db";
import { saveAccount } from "../src/lib/store";

// --- kleiner Ersatz für localStorage und die Dropbox-API ---
const mem = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k),
});
const files = new Map<string, { data: ArrayBuffer; rev: string }>();
let revNo = 0;
vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
  const h = (init.headers ?? {}) as Record<string, string>;
  const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
  if (url.endsWith("/oauth2/token")) return json(200, { access_token: "a", expires_in: 14400 });
  if (url.endsWith("/files/get_metadata")) {
    const f = files.get(JSON.parse(String(init.body)).path);
    return f ? json(200, { rev: f.rev }) : json(409, { error_summary: "path/not_found/." });
  }
  const arg = JSON.parse(h["Dropbox-API-Arg"]);
  if (url.endsWith("/files/download")) {
    const f = files.get(arg.path)!;
    return new Response(f.data, { status: 200, headers: { "Dropbox-API-Result": JSON.stringify({ rev: f.rev }) } });
  }
  if (url.endsWith("/files/upload")) {
    const cur = files.get(arg.path);
    const m = arg.mode;
    if ((m === "add" && cur) || (m[".tag"] === "update" && cur?.rev !== m.update)) return json(409, { error_summary: "path/conflict/file/." });
    const data = await new Response(init.body as Blob).arrayBuffer();
    const rev = `r${++revNo}`;
    files.set(arg.path, { data, rev });
    return json(200, { rev });
  }
  throw new Error(`unerwartet: ${url}`);
});

async function newDevice() {
  await resetForTests();
  await resetTeilewerk();
  for (const k of [...mem.keys()]) if (k !== "bw_dropbox") mem.delete(k);
}

beforeEach(async () => {
  mem.clear();
  files.clear();
  mem.set("bw_dropbox", JSON.stringify({ refresh_token: "r", access_token: "a", expires_at: Date.now() + 3_600_000 }));
  await newDevice();
});

describe("Abgleich entscheiden", () => {
  it("entscheidet je Teil: hochladen, holen oder fragen", () => {
    const x = { sig: "x", empty: false };
    expect(decidePart(x, "x", "r", "r")).toBe("none");
    expect(decidePart({ sig: "y", empty: false }, "x", "r", "r")).toBe("upload");
    expect(decidePart(x, "x", "r", "s")).toBe("download");
    expect(decidePart({ sig: "y", empty: false }, "x", "r", "s")).toBe("conflict");
    expect(decidePart({ sig: "x", empty: true }, null, null, "s")).toBe("download");
    expect(decidePart(x, null, null, "s")).toBe("conflict");
    // Datei ohne Angaben (von Hand abgelegt): gilt als geändert
    expect(decidePart(x, "x", "r", null)).toBe("download");
  });
});

const exp = (supplier: string) => createExpense({ date: "2026-12-01", category: "verbrauch", supplier, description: "", amount: "5", note: "" }, []);
const accounts = async () => (await loadAll()).accounts.map((a) => a.name).sort();
const suppliers = async () => (await twAll<{ supplier: string }>("expenses")).map((e) => e.supplier).sort();

describe("Abgleich über Dropbox mit einer Datei", () => {
  it("legt nur eine Datei an und bringt beide Teile auf das andere Gerät", async () => {
    await saveAccount({ name: "Sparkasse", bank: "sparkasse", kind: "giro", balance_cents: 1000, goal_cents: null });
    await exp("OBI");
    await syncNow();
    expect([...files.keys()]).toEqual([SYNC_PATH]);
    await newDevice(); // PC, leer: holt alles still
    await syncNow();
    expect(await accounts()).toEqual(["Sparkasse"]);
    expect(await suppliers()).toEqual(["OBI"]);
    expect(getSyncStatus().conflicts).toEqual([]);

    // PC ändert etwas → eine neue Fassung der einen Datei
    await saveAccount({ name: "Revolut", bank: "revolut", kind: "giro", balance_cents: 0, goal_cents: null });
    const before = files.get(SYNC_PATH)!.rev;
    await syncNow();
    expect(files.get(SYNC_PATH)!.rev).not.toBe(before);
    expect(files.size).toBe(1);
  });

  it("fragt, wenn derselbe Teil auf beiden Geräten geändert wurde, und übernimmt auf Wunsch Dropbox", async () => {
    await saveAccount({ name: "A", bank: "sparkasse", kind: "giro", balance_cents: 0, goal_cents: null });
    await syncNow();
    await newDevice();
    await saveAccount({ name: "B", bank: "sparkasse", kind: "giro", balance_cents: 0, goal_cents: null });
    await syncNow();
    expect(getSyncStatus().conflicts).toEqual(["budgetwerk"]);
    expect(await accounts()).toEqual(["B"]);
    await resolveConflict("remote");
    expect(await accounts()).toEqual(["A"]);
    expect(getSyncStatus().conflicts).toEqual([]);
  });

  it("übernimmt Teilewerk aus Dropbox und lädt eigene Budgetwerk-Änderungen danach mit hoch", async () => {
    // Gerät 1 legt Stand ab
    await saveAccount({ name: "A", bank: "sparkasse", kind: "giro", balance_cents: 0, goal_cents: null });
    await syncNow();
    const dev1 = mem.get("bw_sync_state")!;
    // Gerät 2 holt, ergänzt Teilewerk, lädt hoch
    await newDevice();
    await syncNow();
    await exp("Action");
    await syncNow();
    const fileAfterDev2 = files.get(SYNC_PATH)!;
    // Gerät 1 (gleiche Daten wie vorher: A) ändert Budgetwerk
    await newDevice();
    await saveAccount({ name: "A", bank: "sparkasse", kind: "giro", balance_cents: 0, goal_cents: null });
    // Merkzettel von Gerät 1, aber eigene Budgetwerk-Signatur passt nach Neuanlage nicht mehr → gilt als geändert
    mem.set("bw_sync_state", dev1);
    await syncNow();
    // Budgetwerk: beide Seiten? Dropbox-Budgetwerk ist unverändert (gleiche Signatur wie bei Gerät 1) → kein Konflikt
    expect(getSyncStatus().conflicts).toEqual([]);
    expect(await suppliers()).toEqual(["Action"]);
    expect(files.get(SYNC_PATH)!.rev).not.toBe(fileAfterDev2.rev); // eigene Änderung mit hochgeladen
  });

  it("steigt von den zwei alten Dateien um, ohne etwas vom anderen Gerät zu verlieren", async () => {
    // Altes Gerät hat zwei Dateien abgelegt; dieses Gerät kannte den Stand von vorher
    await exp("Altgerät");
    const tw = await buildBackup();
    files.set("/teilewerk.zip", { data: await tw.file.arrayBuffer(), rev: "old2" });
    await newDevice();
    mem.set("bw_sync_state", JSON.stringify({ parts: { budgetwerk: { rev: null, sig: null }, teilewerk: { rev: "old1", sig: null } }, lastAt: null }));
    await syncNow();
    expect(await suppliers()).toEqual(["Altgerät"]);
    expect(files.has(SYNC_PATH)).toBe(true);
    expect(JSON.parse(mem.get("bw_sync_state")!).parts).toBeUndefined();
  });

  it("übernimmt eine von Hand in Dropbox gelegte Datei, wenn sich hier nichts geändert hat", async () => {
    await saveAccount({ name: "A", bank: "sparkasse", kind: "giro", balance_cents: 0, goal_cents: null });
    await syncNow();
    const mine = mem.get("bw_sync_state")!;
    // Anderswo gebaute Datei mit zusätzlicher Ausgabe (ohne sync.json, wie eine normale Sicherung)
    await exp("Amazon");
    const { buildFullBackup } = await import("../src/lib/fullbackup");
    const f = await buildFullBackup();
    await newDevice();
    await saveAccount({ name: "A", bank: "sparkasse", kind: "giro", balance_cents: 0, goal_cents: null });
    files.set(SYNC_PATH, { data: await f.file.arrayBuffer(), rev: "hand" });
    // Merkzettel so, als hätte dieses Gerät genau seinen jetzigen Stand abgeglichen
    const st = JSON.parse(mine);
    const { localInfo } = await import("../src/lib/sync");
    st.local = { budgetwerk: (await localInfo("budgetwerk")).sig, teilewerk: (await localInfo("teilewerk")).sig };
    mem.set("bw_sync_state", JSON.stringify(st));
    await syncNow();
    expect(getSyncStatus().conflicts).toEqual([]);
    expect(await suppliers()).toEqual(["Amazon"]);
  });
});
