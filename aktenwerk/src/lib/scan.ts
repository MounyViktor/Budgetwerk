// Bildverarbeitung für den Scanner: Blattkanten finden, entzerren, aufhellen. Reine Rechenfunktionen ohne Browser.
export interface Img { data: Uint8ClampedArray; width: number; height: number }
export interface Pt { x: number; y: number }
export type Quad = [Pt, Pt, Pt, Pt]; // oben links, oben rechts, unten rechts, unten links (0..1)
export type Filter = "farbe" | "sw" | "original";
export const FULL: Quad = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];

const gray = (d: Uint8ClampedArray, i: number) => (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;

/**
 * Sucht das helle Blatt auf dunklerem Grund: Schwelle nach Otsu, größte zusammenhängende helle Fläche, deren vier Ecken.
 * Unsicher (zu klein, zu ausgefranst, füllt das ganze Bild)? Dann null, und der Rahmen bleibt außen.
 */
export function detectPage(img: Img): Quad | null {
  const W = 160, H = Math.max(1, Math.round((img.height / img.width) * W));
  const g = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const x0 = Math.floor((x * img.width) / W), x1 = Math.max(x0 + 1, Math.floor(((x + 1) * img.width) / W));
    const y0 = Math.floor((y * img.height) / H), y1 = Math.max(y0 + 1, Math.floor(((y + 1) * img.height) / H));
    let s = 0, n = 0;
    const sx = Math.max(1, (x1 - x0) >> 2), sy = Math.max(1, (y1 - y0) >> 2);
    for (let yy = y0; yy < y1; yy += sy) for (let xx = x0; xx < x1; xx += sx) { s += gray(img.data, (yy * img.width + xx) * 4); n++; }
    g[y * W + x] = s / n;
  }
  const hist = new Array(256).fill(0);
  for (const v of g) hist[v]++;
  const total = g.length;
  const sum = hist.reduce((a, n, v) => a + n * v, 0);
  let wB = 0, sB = 0, best = -1, thr = 128, mLow = 0, mHigh = 255;
  for (let v = 0; v < 256; v++) {
    wB += hist[v]; sB += v * hist[v];
    const wF = total - wB;
    if (!wB || !wF) continue;
    const mB = sB / wB, mF = (sum - sB) / wF, between = wB * wF * (mB - mF) ** 2;
    if (between > best) { best = between; thr = v; mLow = mB; mHigh = mF; }
  }
  if (mHigh - mLow < 35) return null; // kaum Kontrast zwischen Blatt und Tisch

  const seen = new Uint8Array(total);
  let page: number[] = [];
  for (let i = 0; i < total; i++) {
    if (seen[i] || g[i] <= thr) continue;
    const comp = [i];
    seen[i] = 1;
    for (let k = 0; k < comp.length; k++) {
      const p = comp[k], x = p % W;
      for (const q of [x > 0 ? p - 1 : -1, x < W - 1 ? p + 1 : -1, p - W, p + W]) {
        if (q >= 0 && q < total && !seen[q] && g[q] > thr) { seen[q] = 1; comp.push(q); }
      }
    }
    if (comp.length > page.length) page = comp;
  }
  if (page.length < total * 0.15) return null;
  const pick = (score: (x: number, y: number) => number): Pt => {
    let b = -Infinity, at = 0;
    for (const p of page) { const s = score(p % W, Math.floor(p / W)); if (s > b) { b = s; at = p; } }
    return { x: at % W, y: Math.floor(at / W) };
  };
  const c = [pick((x, y) => -x - y), pick((x, y) => x - y), pick((x, y) => x + y), pick((x, y) => y - x)];
  const area = Math.abs(c.reduce((a, p, i) => { const q = c[(i + 1) % 4]; return a + p.x * q.y - q.x * p.y; }, 0)) / 2;
  if (area < total * 0.15 || page.length < area * 0.7) return null;
  const quad = c.map((p, i) => ({ x: (p.x + (i === 1 || i === 2 ? 1 : 0)) / W, y: (p.y + (i > 1 ? 1 : 0)) / H })) as Quad;
  return quad.every((p, i) => Math.abs(p.x - FULL[i].x) < 0.03 && Math.abs(p.y - FULL[i].y) < 0.03) ? null : quad;
}

/** Die Ecken müssen ein konvexes Viereck in der richtigen Reihenfolge bilden, sonst ließe es sich nicht entzerren. */
export function validQuad(q: Quad): boolean {
  return q.every((p, i) => {
    const a = q[(i + 1) % 4], b = q[(i + 2) % 4];
    return (a.x - p.x) * (b.y - a.y) - (a.y - p.y) * (b.x - a.x) > 0.002;
  });
}

/** Abbildung vom Einheitsquadrat auf das Viereck (projektiv). */
function mapping(q: Pt[]) {
  const [a, b, c, d] = q;
  const dx1 = b.x - c.x, dx2 = d.x - c.x, sx = a.x - b.x + c.x - d.x;
  const dy1 = b.y - c.y, dy2 = d.y - c.y, sy = a.y - b.y + c.y - d.y;
  const den = dx1 * dy2 - dx2 * dy1;
  const g = (sx * dy2 - dx2 * sy) / den, h = (dx1 * sy - sx * dy1) / den;
  const m = [b.x - a.x + g * b.x, d.x - a.x + h * d.x, a.x, b.y - a.y + g * b.y, d.y - a.y + h * d.y, a.y];
  return (u: number, v: number): Pt => { const w = g * u + h * v + 1; return { x: (m[0] * u + m[1] * v + m[2]) / w, y: (m[3] * u + m[4] * v + m[5]) / w }; };
}

export function warp(src: Img, quad: Quad, maxEdge = 2000): Img {
  const q = quad.map((p) => ({ x: p.x * (src.width - 1), y: p.y * (src.height - 1) }));
  const len = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
  let w = Math.max(len(q[0], q[1]), len(q[3], q[2])), h = Math.max(len(q[0], q[3]), len(q[1], q[2]));
  const scale = Math.min(1, maxEdge / Math.max(w, h));
  w = Math.max(1, Math.round(w * scale)); h = Math.max(1, Math.round(h * scale));
  const out = new Uint8ClampedArray(w * h * 4);
  const map = mapping(q);
  const s = src.data, SW = src.width;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = map(w > 1 ? x / (w - 1) : 0, h > 1 ? y / (h - 1) : 0);
    const px = Math.min(Math.max(p.x, 0), SW - 1), py = Math.min(Math.max(p.y, 0), src.height - 1);
    const x0 = Math.floor(px), y0 = Math.floor(py), fx = px - x0, fy = py - y0;
    const i00 = (y0 * SW + x0) * 4, i10 = x0 + 1 < SW ? i00 + 4 : i00, down = y0 + 1 < src.height ? SW * 4 : 0;
    const o = (y * w + x) * 4;
    for (let c = 0; c < 3; c++) {
      const top = s[i00 + c] * (1 - fx) + s[i10 + c] * fx, bot = s[i00 + down + c] * (1 - fx) + s[i10 + down + c] * fx;
      out[o + c] = top * (1 - fy) + bot * fy;
    }
    out[o + 3] = 255;
  }
  return { data: out, width: w, height: h };
}

/** Gleicht Schatten aus: teilt jeden Punkt durch die Papierhelligkeit seiner Umgebung, macht Papier weiß und Schrift dunkel. */
export function enhance(img: Img, filter: Filter): Img {
  if (filter === "original") return img;
  const { width: W, height: H, data } = img;
  const cell = Math.max(16, Math.round(Math.max(W, H) / 40));
  const cw = Math.ceil(W / cell), ch = Math.ceil(H / cell);
  let bg = new Float32Array(cw * ch);
  for (let cy = 0; cy < ch; cy++) for (let cx = 0; cx < cw; cx++) {
    const vals: number[] = [];
    for (let y = cy * cell; y < Math.min(H, (cy + 1) * cell); y += 3) for (let x = cx * cell; x < Math.min(W, (cx + 1) * cell); x += 3) vals.push(gray(data, (y * W + x) * 4));
    vals.sort((a, b) => a - b);
    bg[cy * cw + cx] = vals[Math.floor(vals.length * 0.9)];
  }
  // Größte Helligkeit der Nachbarn, damit Stempel und Bilder nicht als Papier gelten, danach glätten.
  const pass = (src: Float32Array, f: (v: number[]) => number) => src.map((_, i) => {
    const x = i % cw, y = Math.floor(i / cw), v: number[] = [];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (x + dx >= 0 && x + dx < cw && y + dy >= 0 && y + dy < ch) v.push(src[(y + dy) * cw + x + dx]);
    return f(v);
  });
  bg = pass(pass(bg, (v) => Math.max(...v)), (v) => v.reduce((a, b) => a + b, 0) / v.length);
  const lut = new Uint8ClampedArray(512);
  const [lo, hi] = filter === "sw" ? [0.35, 0.88] : [0.12, 0.94];
  for (let i = 0; i < 512; i++) lut[i] = Math.min(1, Math.max(0, (i / 255 - lo) / (hi - lo))) * 255;
  const out = new Uint8ClampedArray(data.length);
  for (let y = 0; y < H; y++) {
    const gy = Math.min(Math.max(y / cell - 0.5, 0), ch - 1), y0 = Math.floor(gy), fy = gy - y0, y1 = Math.min(y0 + 1, ch - 1);
    for (let x = 0; x < W; x++) {
      const gx = Math.min(Math.max(x / cell - 0.5, 0), cw - 1), x0 = Math.floor(gx), fx = gx - x0, x1 = Math.min(x0 + 1, cw - 1);
      const b = (bg[y0 * cw + x0] * (1 - fx) + bg[y0 * cw + x1] * fx) * (1 - fy) + (bg[y1 * cw + x0] * (1 - fx) + bg[y1 * cw + x1] * fx) * fy;
      const k = 255 / Math.max(b, 40), i = (y * W + x) * 4;
      if (filter === "sw") out[i] = out[i + 1] = out[i + 2] = lut[Math.min(511, Math.round(gray(data, i) * k))];
      else for (let c = 0; c < 3; c++) out[i + c] = lut[Math.min(511, Math.round(data[i + c] * k))];
      out[i + 3] = 255;
    }
  }
  return { data: out, width: W, height: H };
}

export function rotate90(img: Img): Img {
  const { width: W, height: H } = img;
  const src = new Uint32Array(img.data.buffer, img.data.byteOffset, W * H), out = new Uint32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) out[x * H + (H - 1 - y)] = src[y * W + x];
  return { data: new Uint8ClampedArray(out.buffer), width: H, height: W };
}

/** Ein PDF aus JPEG-Seiten. Annähernd A4 wird genau A4, Kassenbons behalten ihre Form. */
export async function pagesToPdf(pages: { data: ArrayBuffer; width: number; height: number }[], title: string): Promise<ArrayBuffer> {
  const mod = await import("pdfkit/js/pdfkit.standalone.js");
  const PDFDocument = mod.default ?? mod;
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ autoFirstPage: false, info: { Title: title, Creator: "Aktenwerk" } });
    const chunks: Uint8Array[] = [];
    doc.on("data", (c: Uint8Array) => chunks.push(c));
    doc.on("end", () => {
      const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
      let at = 0;
      for (const c of chunks) { out.set(c, at); at += c.length; }
      resolve(out.buffer);
    });
    doc.on("error", reject);
    for (const p of pages) {
      const r = p.height / p.width, land = r < 1, a4 = land ? 595.28 / 841.89 : 841.89 / 595.28;
      const w = land ? 841.89 : 595.28;
      const h = Math.abs(r / a4 - 1) < 0.07 ? (land ? 595.28 : 841.89) : w * r;
      doc.addPage({ size: [w, h], margin: 0 });
      doc.image(p.data, 0, 0, { width: w, height: h });
    }
    doc.end();
  });
}

/** Holt die Seitenbilder aus einem hier gescannten PDF zurück, um sie in der App anzuzeigen. */
export function jpegsInPdf(pdf: ArrayBuffer): Uint8Array[] {
  const b = new Uint8Array(pdf), out: Uint8Array[] = [];
  const find = (s: string, from: number) => {
    const n = [...s].map((c) => c.charCodeAt(0));
    for (let i = b.indexOf(n[0], from); i >= 0 && i <= b.length - n.length; i = b.indexOf(n[0], i + 1)) if (n.every((v, k) => b[i + k] === v)) return i;
    return -1;
  };
  for (let at = find("/DCTDecode", 0); at >= 0; at = find("/DCTDecode", at)) {
    const start = find("stream", at) + 7;
    const end = find("\nendstream", start);
    if (start < 7 || end < 0) break;
    if (b[start] === 0xff && b[start + 1] === 0xd8) out.push(b.slice(start, end));
    at = end;
  }
  return out;
}
