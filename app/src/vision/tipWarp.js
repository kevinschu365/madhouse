// Vorbereitung für das KI-Modell: Kamerabild auf die Board-Ebene entzerren (Kamera immer „unten“) und
// das Wärmebild des Modells zurückrechnen. Muss zu werkzeuge/ki/daten.py und training.py passen.
import { applyH, invertH, multiplyH } from './homography.js';

export const IN = 448;          // Kantenlänge der Modell-Eingabe (px)
const PX_PER_MM = 1.12;
const MEAN = [0.406 * 255, 0.456 * 255, 0.485 * 255]; // Blau, Grün, Rot
const STD = [0.225 * 255, 0.224 * 255, 0.229 * 255];

/** Richtung (Board-Koordinaten), in der die Kamera steht. */
export function cameraAzimuth(H, w, h) {
  const G = multiplyH([1, 0, -w / 2, 0, 1, -h / 2, 0, 0, 1], H);
  const den = G[6] * G[7];
  const f2 = Math.abs(den) > 1e-15 ? -(G[0] * G[1] + G[3] * G[4]) / den : -1;
  const f = f2 > 160000 && f2 < 16e6 ? Math.sqrt(f2) : w;
  let a = [G[0] / f, G[3] / f, G[6]], b = [G[1] / f, G[4] / f, G[7]], t = [G[2] / f, G[5] / f, G[8]];
  const s = (Math.hypot(...a) + Math.hypot(...b)) / 2 * (t[2] < 0 ? -1 : 1);
  a = a.map((v) => v / s); b = b.map((v) => v / s); t = t.map((v) => v / s);
  const c = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const p = invertH([a[0], b[0], c[0], a[1], b[1], c[1], a[2], b[2], c[2]]);
  return Math.atan2(-(p[3] * t[0] + p[4] * t[1] + p[5] * t[2]), -(p[0] * t[0] + p[1] * t[1] + p[2] * t[2]));
}

/** Board-mm -> Eingabe-Pixel. */
export function rectMatrix(H, w, h) {
  const r = -Math.PI / 2 - cameraAzimuth(H, w, h), k = PX_PER_MM, c = Math.cos(r), s = Math.sin(r);
  return [k * c, -k * s, IN / 2, -k * s, -k * c, IN / 2, 0, 0, 1];
}

/** Bild (RGBA) entzerren -> Float32 BGR, bilinear; außerhalb schwarz. */
export function warp(img, M) {
  const { width: W, height: H, data: D } = img, out = new Float32Array(IN * IN * 3);
  const px = (x, y, c) => (x < 0 || y < 0 || x >= W || y >= H ? 0 : D[(y * W + x) * 4 + c]);
  for (let v = 0, o = 0; v < IN; v++) for (let u = 0; u < IN; u++, o += 3) {
    const q = M[6] * u + M[7] * v + M[8], x = (M[0] * u + M[1] * v + M[2]) / q, y = (M[3] * u + M[4] * v + M[5]) / q;
    const x0 = Math.floor(x), y0 = Math.floor(y);
    if (x0 < -1 || y0 < -1 || x0 >= W || y0 >= H) continue;
    const fx = x - x0, fy = y - y0;
    if (x0 >= 0 && y0 >= 0 && x0 < W - 1 && y0 < H - 1) {
      const i = (y0 * W + x0) * 4, j = i + W * 4;
      for (let c = 0; c < 3; c++) out[o + 2 - c] = (D[i + c] * (1 - fx) + D[i + 4 + c] * fx) * (1 - fy) + (D[j + c] * (1 - fx) + D[j + 4 + c] * fx) * fy;
    } else for (let c = 0; c < 3; c++) out[o + 2 - c] = (px(x0, y0, c) * (1 - fx) + px(x0 + 1, y0, c) * fx) * (1 - fy) + (px(x0, y0 + 1, c) * (1 - fx) + px(x0 + 1, y0 + 1, c) * fx) * fy;
  }
  return out;
}

/** Modell-Eingabe: 3 Kanäle nachher, 3 Kanäle Differenz. */
export function toInput(before, after) {
  const n = IN * IN, x = new Float32Array(6 * n);
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) {
    x[c * n + i] = (after[i * 3 + c] - MEAN[c]) / STD[c];
    x[(c + 3) * n + i] = (after[i * 3 + c] - before[i * 3 + c]) / STD[c];
  }
  return x;
}

/** Höchster Gipfel im Wärmebild -> { x, y, conf } in Eingabe-Pixeln. */
export function peak(p) {
  const h = IN / 2;
  let m = 0;
  for (let i = 1; i < p.length; i++) if (p[i] > p[m]) m = i;
  const i0 = Math.floor(m / h), j0 = m % h;
  let s = 0, sx = 0, sy = 0;
  for (let i = Math.max(i0 - 2, 0); i < Math.min(i0 + 3, h); i++) for (let j = Math.max(j0 - 2, 0); j < Math.min(j0 + 3, h); j++) { const w = p[i * h + j]; s += w; sx += j * w; sy += i * w; }
  return { x: sx / s * 2 + 0.5, y: sy / s * 2 + 0.5, conf: p[m] };
}

/** Kompletter Ablauf für ein Bildpaar. run: Float32Array -> Promise<Float32Array> (Modell). */
export async function findTip(before, after, H, run) {
  const R = rectMatrix(H, after.width, after.height), M = multiplyH(H, invertH(R));
  const k = peak(await run(toInput(warp(before, M), warp(after, M))));
  const board = applyH(invertH(R), k.x, k.y);
  return { board, tip: applyH(H, board[0], board[1]), conf: k.conf };
}
