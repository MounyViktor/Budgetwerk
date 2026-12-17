// Eine Sicherung für alles: Budgetwerk (budgetwerk.json) und Teilewerk (teilewerk.zip) in einer ZIP-Datei.
// Ältere Sicherungen gehen weiter: eine Budgetwerk-JSON oder eine reine Teilewerk-ZIP.
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from "fflate";
import { buildBackup, isDatabaseEmpty, markBackupDone, replaceWithBackup, restoreBackup } from "../../teilewerk/src/lib/backup";
import { exportBackup, importBackup } from "./store";
import { today } from "./format";

/** Gemeinsame Datei, zugleich Sicherung und Abgleich-Datei in Dropbox. `sigs`: Stand je Teil für den Abgleich. */
export async function buildCombined(sigs: { budgetwerk: string | null; teilewerk: string | null } | null): Promise<{ file: File; done: () => Promise<void> }> {
  const [budget, tw] = await Promise.all([exportBackup(), buildBackup()]);
  const files: Zippable = {
    "budgetwerk.json": strToU8(JSON.stringify(budget, null, 1)),
    "teilewerk.zip": [new Uint8Array(await tw.file.arrayBuffer()), { level: 0 }],
    "LIESMICH.txt": strToU8("Sicherung von Budgetwerk und Teilewerk.\nbudgetwerk.json: Konten, Planung, Aufgaben.\nteilewerk.zip: Lager, Verkäufe, Rechnungs-PDFs, Fotos (lässt sich auch einzeln öffnen).\n"),
  };
  if (sigs) files["sync.json"] = strToU8(JSON.stringify({ format: "budgetwerk-sync", version: 1, created_at: new Date().toISOString(), sigs }));
  const stamp = `${today()}_${new Date().toTimeString().slice(0, 5).replace(":", "")}`;
  return {
    file: new File([zipSync(files) as BlobPart], `sicherung_${stamp}.zip`, { type: "application/zip" }),
    done: () => markBackupDone(tw.auditId),
  };
}

/** Spielt ein, was in der Datei steckt. Teilewerk ersetzt den Stand hier nur, wenn keine Rechnung verloren ginge. */
export async function buildFullBackup(): Promise<{ file: File; done: () => Promise<void> }> {
  return buildCombined(null);
}

export async function restoreFullBackup(f: File): Promise<string> {
  const buf = await f.arrayBuffer();
  const head = new Uint8Array(buf.slice(0, 2));
  const isZip = head[0] === 0x50 && head[1] === 0x4b;
  if (!isZip) {
    await importBackup(JSON.parse(new TextDecoder().decode(buf)));
    return "Budgetwerk-Sicherung eingespielt.";
  }
  let files: Record<string, Uint8Array>;
  try { files = unzipSync(new Uint8Array(buf)); } catch { throw new Error("Diese Datei ist keine gültige Sicherung."); }
  if (files["data.json"]) {
    // Reine Teilewerk-Sicherung
    const r = await restoreBackup(buf);
    return `Teilewerk eingespielt: ${r.parts} Teile, ${r.invoices} Rechnungen.`;
  }
  if (!files["budgetwerk.json"] && !files["teilewerk.zip"]) throw new Error("Diese Datei ist keine gültige Sicherung.");
  const msg: string[] = [];
  if (files["budgetwerk.json"]) {
    await importBackup(JSON.parse(strFromU8(files["budgetwerk.json"])));
    msg.push("Budgetwerk eingespielt");
  }
  if (files["teilewerk.zip"]) {
    const z = files["teilewerk.zip"];
    const data = z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength) as ArrayBuffer;
    // In ein leeres Teilewerk einfach einspielen. Sonst nur, wenn die Datei alle Rechnungen von hier enthält (sonst bricht es ab).
    const r = (await isDatabaseEmpty()) ? await restoreBackup(data) : await replaceWithBackup(data);
    msg.push(`Teilewerk eingespielt (${r.parts} Teile, ${r.invoices} Rechnungen)`);
  }
  return msg.join(" · ") + ".";
}
