import { describe, expect, it } from "vitest";
import { buildFullBackup, restoreFullBackup } from "../src/lib/fullbackup";
import { loadAll } from "../src/lib/load";
import { saveAccount, wipeAll } from "../src/lib/store";

describe("Gemeinsame Sicherung", () => {
  it("sichert Budgetwerk und Teilewerk in einer Datei und spielt sie wieder ein", async () => {
    await saveAccount({ name: "Giro", bank: "sparkasse", kind: "giro", balance_cents: 12345, goal_cents: null });
    const b = await buildFullBackup();
    expect(b.file.name).toMatch(/^sicherung_.*\.zip$/);
    await b.done();
    await wipeAll();
    expect((await loadAll()).accounts.length).toBe(0);
    const msg = await restoreFullBackup(b.file);
    expect(msg).toContain("Budgetwerk eingespielt");
    expect(msg).toContain("Teilewerk eingespielt");
    expect((await loadAll()).accounts[0].balance_cents).toBe(12345);
  });
});
