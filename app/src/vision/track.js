// Raster nachführen: Verrutscht die Kamera nach dem Kalibrieren ein Stück (z. B. durch Tippen aufs Handy),
// wird das Segmentraster im aktuellen Bild wiedergefunden. Kevins Video, 28.12.2026: 18 Pixel = 15 mm daneben,
// dadurch T20 statt T5 und dauernd die Meldung „Board nicht mehr im Bild“.
import { edgeScoreH, refineImagePoints } from './refine.js';
import { polishByColor } from './polish.js';
import { shiftCalibration, finishCalibration, boardToImage } from './calibration.js';
import { solveHomography } from './homography.js';
import { STANDARD_DIMENSIONS } from '../core/board.js';

const RANGE = 0.1;        // Suchbereich: ±10 % der Bildbreite
const BLUR = 3;           // Kanten verbreitern, damit die grobe Suche nichts überspringt
export const FOUND_MIN = 1.7; // so viel stärker als knapp daneben müssen die Kanten unter dem Raster sein (gemessen: siehe werkzeuge/ki/LIESMICH.md)

/**
 * img: aktuelles Bild (ImageData), cal: Kalibrierung. Liefert { found, peak, dx, dy, cal } –
 * dx/dy = Verschiebung in Pixeln, cal = nachgeführte Kalibrierung, gain = Gewinn gegenüber der alten Lage. found = false: Board nicht (sicher) im Bild.
 */
export function trackBoard(img, cal, { refine = true } = {}) {
  const dims = cal.dims || STANDARD_DIMENSIONS;
  const at = (dx, dy, blur) => edgeScoreH(img, shiftCalibration(cal, dx, dy).H, dims, 'all', blur);
  const step = Math.max(3, Math.round(img.width / 130)), R = Math.ceil(img.width * RANGE / step), lim = R * step;
  // Grob: verbreiterte Kanten, die besten Stellen (mit Abstand zueinander) und die alte Lage merken
  const all = [];
  for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) all.push({ s: at(i * step, j * step, BLUR), dx: i * step, dy: j * step });
  all.sort((p, q) => q.s - p.s);
  const starts = [{ dx: 0, dy: 0 }];
  for (const c of all) {
    if (starts.length > 4) break;
    if (starts.every((o) => Math.hypot(o.dx - c.dx, o.dy - c.dy) > step * 2.5)) starts.push(c);
  }
  // Fein: ohne Verbreiterung in ganzen Pixeln
  let best = { s: -1, dx: 0, dy: 0 };
  const near = (c, r, d) => {
    for (let j = -r; j <= r; j += d) for (let i = -r; i <= r; i += d) {
      const v = at(c.dx + i, c.dy + j, 0);
      if (v > best.s) best = { s: v, dx: c.dx + i, dy: c.dy + j };
    }
  };
  for (const c of starts) near(c, step + step % 2, 2);
  near(best, 1, 1);
  // Sitzt das Raster wirklich auf den Drähten, fällt die Kantenstärke schon ein kleines Stück daneben stark ab
  const off = Math.max(6, img.width / 90);
  let around = 0;
  for (let k = 0; k < 8; k++) around += at(best.dx + off * Math.cos(k * Math.PI / 4), best.dy + off * Math.sin(k * Math.PI / 4), 0) / 8;
  const peak = best.s / (around || 1);
  if (Math.max(Math.abs(best.dx), Math.abs(best.dy)) >= lim || !(peak >= FOUND_MIN)) return { found: false, peak, gain: 1, dx: 0, dy: 0, cal };
  const gain = best.s / (at(0, 0, 0) || 1);
  let out = best.dx || best.dy ? shiftCalibration(cal, best.dx, best.dy) : cal;
  if (refine && cal.boardPoints && out.imagePoints && out.imagePoints.length === cal.boardPoints.length) {
    const r = refineImagePoints(img, cal.boardPoints, out.imagePoints, dims, { maxShift: 4, step: 1, iters: 250 });
    if (r.improved) out = finishCalibration({ ...out, H: solveHomography(cal.boardPoints, r.imagePoints), imagePoints: r.imagePoints });
  }
  if (refine) {
    // Auch hier zuletzt nach den Ringfarben ausrichten, sonst zieht das Nachführen das Raster wieder auf die Schatten der Drähte
    const H = polishByColor(img, out.H, dims);
    if (H) out = finishCalibration({ ...out, H, imagePoints: cal.boardPoints ? cal.boardPoints.map(([x, y]) => boardToImage({ H }, x, y)) : out.imagePoints });
  }
  const a = boardToImage(cal, 0, 0), b = boardToImage(out, 0, 0);
  return { found: true, peak, gain, dx: b[0] - a[0], dy: b[1] - a[1], cal: out };
}

/** Hat sich die Kamera wirklich bewegt? (kleines Zittern und unsichere Funde nicht nachführen) */
export const hasMoved = (t) => t.found && t.gain >= 1.1 && Math.hypot(t.dx, t.dy) >= 2;

/** Bild um ganze Pixel verschieben; der frei werdende Rand kommt aus fill (gleich großes Bild). */
export function shiftImage(img, dx, dy, fill) {
  const { width: W, height: H } = img, out = new ImageData(new Uint8ClampedArray(fill.data), W, H);
  dx = Math.round(dx); dy = Math.round(dy);
  const n = W - Math.abs(dx), sx = Math.max(0, -dx), tx = Math.max(0, dx);
  for (let y = Math.max(0, dy); y < Math.min(H, H + dy); y++) {
    const o = ((y - dy) * W + sx) * 4;
    out.data.set(img.data.subarray(o, o + n * 4), (y * W + tx) * 4);
  }
  return out;
}

/** Schärfe eines Bildes (mittlerer Helligkeitssprung zwischen Nachbarpixeln) – zum Vergleichen gleicher Motive. */
export function sharpness(img) {
  const { width: W, height: H, data: d } = img;
  let s = 0, n = 0;
  for (let y = 2; y < H - 2; y += 3) for (let x = 2; x < W - 2; x += 3) {
    const o = (y * W + x) * 4 + 1, e = d[o] * 2 - d[o - 4] - d[o + 4], f = d[o] * 2 - d[o - W * 4] - d[o + W * 4];
    s += e * e + f * f; n++;
  }
  return s / n;
}
