// Letzter Schliff der Kalibrierung über die Ringfarben:
// Die Kanten allein (refine.js) lassen das Raster oft 1–3 mm neben den Ringen einrasten (Schatten der Drähte).
// Hier wird an jeder Kreuzung von Segmentdraht und Triple-/Doppelring gemessen, wo der Wechsel Rot/Grün
// und die Mitte des farbigen Streifens wirklich liegen; daraus entsteht die Abbildung neu.

import { applyH, solveHomography } from './homography.js';
import { STANDARD_DIMENSIONS } from '../core/board.js';

const RAD = Math.PI / 180;

/** Farbe an einer Bildstelle: > 0 rot, < 0 grün, um 0 weder noch. */
function redGreen(img, x, y) {
  const x0 = Math.floor(x), y0 = Math.floor(y);
  if (x0 < 0 || y0 < 0 || x0 >= img.width - 1 || y0 >= img.height - 1) return 0;
  const fx = x - x0, fy = y - y0, d = img.data, o = (y0 * img.width + x0) * 4, q = o + img.width * 4;
  const v = (k) => (d[o + k] * (1 - fx) + d[o + 4 + k] * fx) * (1 - fy) + (d[q + k] * (1 - fx) + d[q + 4 + k] * fx) * fy;
  const r = v(0), g = v(1), b = v(2);
  return Math.max(0, r - Math.max(g, b)) - Math.max(0, g - Math.max(r, b));
}

/** Mitte des farbigen Streifens (Board-mm) in Richtung a, null wenn nicht klar zu sehen. */
function bedCenter(img, H, a, mid) {
  const v = [];
  for (let r = mid - 13; r <= mid + 13; r += 0.5) { const [x, y] = applyH(H, r * Math.cos(a), r * Math.sin(a)); v.push(Math.abs(redGreen(img, x, y))); }
  let m = 0;
  for (let i = 1; i < v.length; i++) if (v[i] > v[m]) m = i;
  if (v[m] < 30) return null;
  let lo = m, hi = m;
  while (lo > 0 && v[lo - 1] > v[m] / 2) lo--;
  while (hi < v.length - 1 && v[hi + 1] > v[m] / 2) hi++;
  if (!lo || hi === v.length - 1 || hi - lo < 8 || hi - lo > 30) return null;
  return mid - 13 + (lo + hi) / 4;
}

function crossings(img, H, dims) {
  const board = [], image = [];
  for (const mid of [(dims.trebleInner + dims.trebleOuter) / 2, (dims.doubleInner + dims.doubleOuter) / 2]) {
    for (let i = 0; i < 20; i++) {
      const wire = 81 - i * 18, R = [];
      for (const off of [-7, -5.5, -4, 4, 5.5, 7]) { const r = bedCenter(img, H, (wire + off) * RAD, mid); if (r != null) R.push(r); }
      if (R.length < 4) continue;
      R.sort((x, y) => x - y);
      const r = (R[(R.length - 1) >> 1] + R[R.length >> 1]) / 2;
      // Wechsel Rot/Grün quer zum Draht: Winkel, der beide Farben am besten trennt
      const c = [];
      for (let t = -7; t <= 7; t += 0.25) { const a = (wire + t) * RAD, [x, y] = applyH(H, r * Math.cos(a), r * Math.sin(a)); c.push(redGreen(img, x, y)); }
      const total = c.reduce((s, x) => s + x, 0), abs = c.reduce((s, x) => s + Math.abs(x), 0);
      let acc = 0, best = 0, at = 0, n = 0;
      for (let k = 0; k < c.length - 1; k++) {
        acc += c[k];
        const s = Math.abs(2 * acc - total);
        if (s > best + 1e-6) { best = s; at = k; n = 1; } else if (s > best - 1e-6) n++;
      }
      if (best < abs * 0.9 || abs / c.length < 20) continue;
      const a = (wire - 7 + (at + n / 2) * 0.25) * RAD;
      board.push([mid * Math.cos(wire * RAD), mid * Math.sin(wire * RAD)]);
      image.push(applyH(H, r * Math.cos(a), r * Math.sin(a)));
    }
  }
  return { board, image };
}

/** Verbesserte Abbildung Board -> Bild, oder null, wenn die Farben dafür nicht reichen. */
export function polishByColor(img, H0, dims = STANDARD_DIMENSIONS) {
  let H = H0;
  for (let it = 0; it < 3; it++) {
    let { board, image } = crossings(img, H, dims);
    for (let pass = 0; pass < 3; pass++) {
      if (board.length < 24) return null;
      try { H = solveHomography(board, image); } catch { return null; }
      const e = board.map((b, i) => { const p = applyH(H, b[0], b[1]); return Math.hypot(p[0] - image[i][0], p[1] - image[i][1]); });
      const lim = Math.max(1.5, 2.5 * [...e].sort((x, y) => x - y)[e.length >> 1]), keep = e.map((x) => x <= lim); // Ausreißer weg
      if (keep.every(Boolean)) break;
      board = board.filter((_, i) => keep[i]); image = image.filter((_, i) => keep[i]);
    }
  }
  // Nur ein Schliff: weiter als 6 mm (am Triplering gemessen) darf sich nichts bewegen
  for (let k = 0; k < 8; k++) {
    const x = 103 * Math.cos(k * 45 * RAD), y = 103 * Math.sin(k * 45 * RAD), p = applyH(H0, x, y), q = applyH(H, x, y), s = applyH(H0, x * 0.9, y * 0.9);
    if (Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.6 * Math.hypot(p[0] - s[0], p[1] - s[1])) return null;
  }
  return H;
}
