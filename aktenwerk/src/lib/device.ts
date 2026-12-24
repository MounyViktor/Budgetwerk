// Alles, was vom Gerät abhängt: Bilder lesen und schreiben, Dateien teilen, Speicher.
import type { Img } from "./scan";

const MAX_SOURCE = 2600;

function toCanvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Das Bild konnte nicht verarbeitet werden.");
  return { c, ctx };
}
const toJpeg = (c: HTMLCanvasElement, quality: number) => new Promise<Blob>((resolve, reject) =>
  c.toBlob((b) => (b ? resolve(b) : reject(new Error("Das Bild konnte nicht verarbeitet werden."))), "image/jpeg", quality));

/** Bewusst onload statt decode(): decode() kann hängen bleiben, wenn die Seite direkt nach der Kamera noch nicht sichtbar ist. */
async function loadImage(blob: Blob, name = "Bild"): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(blob);
  try {
    return await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error(`„${name}“ konnte nicht gelesen werden.`));
      img.src = url;
    });
  } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
}

/** Foto verkleinern und neu kodieren: Standort- und Kameradaten gehen dabei verloren. */
export const normalizePhoto = (file: Blob, name?: string) => readPhoto(file, name, true) as Promise<{ blob: Blob; img: Img }>;

/** `encode` nur beim ersten Einlesen: Das Kodieren dauert auf dem Handy am längsten. */
export async function readPhoto(file: Blob, name?: string, encode = false): Promise<{ blob?: Blob; img: Img }> {
  const el = await loadImage(file, name);
  const s = Math.min(1, MAX_SOURCE / Math.max(el.naturalWidth, el.naturalHeight));
  const { c, ctx } = toCanvas(Math.round(el.naturalWidth * s), Math.round(el.naturalHeight * s));
  ctx.drawImage(el, 0, 0, c.width, c.height);
  const img = ctx.getImageData(0, 0, c.width, c.height);
  const blob = encode ? await toJpeg(c, 0.92) : undefined;
  c.width = c.height = 0; // iOS gibt Canvas-Speicher sonst erst spät frei
  return { blob, img };
}

export async function encodePage(img: Img): Promise<{ data: ArrayBuffer; thumb: ArrayBuffer; width: number; height: number }> {
  const { c, ctx } = toCanvas(img.width, img.height);
  ctx.putImageData(new ImageData(img.data as Uint8ClampedArray<ArrayBuffer>, img.width, img.height), 0, 0);
  const data = await (await toJpeg(c, 0.8)).arrayBuffer();
  const s = Math.min(1, 320 / Math.max(img.width, img.height));
  const t = toCanvas(Math.max(1, Math.round(img.width * s)), Math.max(1, Math.round(img.height * s)));
  t.ctx.drawImage(c, 0, 0, t.c.width, t.c.height);
  const thumb = await (await toJpeg(t.c, 0.75)).arrayBuffer();
  c.width = c.height = 0;
  return { data, thumb, width: img.width, height: img.height };
}

export type SaveResult = "shared" | "downloaded" | "cancelled";
export const isMobile = () => /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

/** iPhone: Teilen-Menü („In Dateien sichern“, Drucken, Mail …), am PC Download. Muss direkt aus einem Fingertipp kommen. */
export async function saveFile(file: File): Promise<SaveResult> {
  if (isMobile() && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return "shared";
    } catch (e) {
      if ((e as DOMException).name === "AbortError") return "cancelled";
      if ((e as DOMException).name === "NotAllowedError") throw new Error("iOS hat das Teilen abgelehnt. Bitte noch einmal tippen.");
      throw e;
    }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url; a.download = file.name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
  return "downloaded";
}

export const isIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
export const isInstalled = () => window.matchMedia("(display-mode: standalone)").matches || (navigator as unknown as { standalone?: boolean }).standalone === true;
export async function storageInfo() {
  const persisted = await navigator.storage?.persisted?.().catch(() => null) ?? null;
  const est = await navigator.storage?.estimate?.().catch(() => null);
  return { persisted, usedMb: est?.usage != null ? Math.round(est.usage / 1048576) : null };
}
export const requestPersistence = async () => { await navigator.storage?.persist?.().catch(() => false); };
export async function copyText(text: string) {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}
