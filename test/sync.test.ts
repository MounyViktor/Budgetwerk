import { beforeEach, describe, expect, it, vi } from "vitest";
import { decide, getSyncStatus, resolveConflict, syncNow } from "../src/lib/sync";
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
  const never = { rev: null, sig: null };
  it("lädt hoch, holt oder fragt", () => {
    expect(decide({ sig: "x", empty: true }, never, null)).toBe("none");
    expect(decide({ sig: "x", empty: false }, never, null)).toBe("upload");
    expect(decide({ sig: "x", empty: true }, never, "r1")).toBe("download");
    expect(decide({ sig: "x", empty: false }, never, "r1")).toBe("conflict");
    expect(decide({ sig: "x", empty: false }, { rev: "r1", sig: "x" }, "r1")).toBe("none");
    expect(decide({ sig: "y", empty: false }, { rev: "r1", sig: "x" }, "r1")).toBe("upload");
    expect(decide({ sig: "x", empty: false }, { rev: "r1", sig: "x" }, "r2")).toBe("download");
    expect(decide({ sig: "y", empty: false }, { rev: "r1", sig: "x" }, "r2")).toBe("conflict");
  });
});

describe("Abgleich über Dropbox", () => {
  it("bringt die Daten vom Handy auf den PC und Änderungen wieder zurück", async () => {
    // Handy
    await saveAccount({ name: "Sparkasse", bank: "sparkasse", kind: "giro", balance_cents: 1000, goal_cents: null });
    await syncNow();
    expect(files.has("/budgetwerk.json")).toBe(true);
    const handyState = mem.get("bw_sync_state")!;

    // PC, leer: holt alles still
    await newDevice();
    await syncNow();
    expect((await loadAll()).accounts.map((a) => a.name)).toEqual(["Sparkasse"]);
    expect(getSyncStatus().conflicts).toEqual([]);

    // PC ändert etwas → wird hochgeladen
    await saveAccount({ name: "Revolut", bank: "revolut", kind: "giro", balance_cents: 0, goal_cents: null });
    const before = files.get("/budgetwerk.json")!.rev;
    await syncNow();
    expect(files.get("/budgetwerk.json")!.rev).not.toBe(before);

    // Zurück aufs Handy (dessen Daten und Merkzettel): holt die Änderung still
    await resetForTests();
    mem.set("bw_sync_state", handyState);
    await saveAccount({ name: "Sparkasse", bank: "sparkasse", kind: "giro", balance_cents: 1000, goal_cents: null });
    // Handy-Stand passt nicht mehr exakt zum Merkzettel (neue IDs/Zeitstempel) → beide geändert → Frage
    await syncNow();
    expect(getSyncStatus().conflicts).toContain("budgetwerk");
    await resolveConflict("remote");
    expect((await loadAll()).accounts.map((a) => a.name).sort()).toEqual(["Revolut", "Sparkasse"]);
    expect(getSyncStatus().conflicts).toEqual([]);
  });

  it("fragt beim Verbinden, wenn beide Geräte schon Daten haben", async () => {
    await saveAccount({ name: "A", bank: "sparkasse", kind: "giro", balance_cents: 0, goal_cents: null });
    await syncNow();
    await newDevice();
    await saveAccount({ name: "B", bank: "sparkasse", kind: "giro", balance_cents: 0, goal_cents: null });
    await syncNow();
    expect(getSyncStatus().conflicts).toEqual(["budgetwerk"]);
    expect((await loadAll()).accounts.map((a) => a.name)).toEqual(["B"]);
  });
});
