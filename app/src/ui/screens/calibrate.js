// Kalibrierung (5 Punkte antippen) und Schnell-Check vor dem Spiel.
import { h, toast } from '../dom.js';
import { camera, imageDataToJpeg, MAX_ZOOM } from '../../vision/camera.js';
import { CamView } from '../camView.js';
import { CAL_POINTS, boardPointFor, buildCalibration, restoreCalibration, serializeCalibration } from '../../vision/calibration.js';
import { lsGet, lsSet } from '../../core/storage.js';
import { STANDARD_DIMENSIONS } from '../../core/board.js';
import { polishByColor } from '../../vision/polish.js';
import { solveHomography, applyH } from '../../vision/homography.js';
import { trackBoard, hasMoved, sharpness } from '../../vision/track.js';
import { refineImagePoints } from '../../vision/refine.js';
import { autoCalibrate } from '../../vision/autocal.js';
import { boardSvg } from '../boardSvg.js';

export function render(root, params, nav) {
  const mode = params.mode || 'full';
  let disposed = false;
  let view = null;
  const body = h('div', { class: 'stack', style: { maxWidth: '900px', margin: '0 auto' } });
  root.appendChild(body);

  const goBack = () => nav.go(params.back || 'home');
  const proceed = (withCamera = true) => {
    if (params.then) nav.go(params.then, { ...params.thenParams, camera: withCamera });
    else goBack();
  };
  const header = (title) => h('div', { class: 'topbar' }, h('button', { class: 'iconbtn', onclick: goBack }, '‹'), h('h1', {}, title));

  async function init() {
    body.replaceChildren(header(mode === 'quickcheck' ? 'Kamera-Check' : 'Kalibrierung'), h('p', { class: 'dim' }, 'Kamera wird gestartet …'));
    try {
      await camera.start();
    } catch (e) {
      body.replaceChildren(header('Kamera'), h('p', {}, e.message),
        params.then ? h('button', { class: 'btn primary', onclick: () => proceed(false) }, 'Ohne Kamera spielen') : null,
        h('button', { class: 'btn', onclick: () => init() }, 'Nochmal versuchen'));
      return;
    }
    if (disposed) return;
    const saved = lsGet('calibration', null);
    camera.setCrop({ ...(saved && saved.crop), square: true });
    if (mode === 'quickcheck' && saved && !(saved.crop && saved.crop.square)) {
      toast('Neu: Das Kamerabild zeigt nur noch das Board. Dafür bitte einmal neu kalibrieren.', 5000);
      camera.setCrop({ square: true });
      fullCalibration();
      return;
    }
    const size = camera.size();
    const aspectOk = saved && Math.abs(saved.width / saved.height - size.width / size.height) < 0.02;
    if (mode === 'quickcheck' && saved && aspectOk) quickCheck(restoreCalibration(saved, size.width, size.height));
    else {
      if (mode === 'quickcheck' && saved && !aspectOk) toast('Das Kamerabild hat ein anderes Format als bei der Kalibrierung (z. B. gedreht). Bitte neu kalibrieren.', 4000);
      fullCalibration();
    }
  }

  // ---------- Schnell-Check ----------
  function quickCheck(cal) {
    const size = camera.size();
    view = new CamView({ source: camera.video, frameSize: size, aspect: `${size.width} / ${size.height}` });
    boxed(view, size);
    view.setCalibration(cal);
    view.start();
    let current = cal;
    const follow = () => {
      const img = camera.grab();
      if (!img) return null;
      const t = trackBoard(img, current);
      if (hasMoved(t)) { current = t.cal; view.setCalibration(current); }
      return t;
    };
    // Leicht verrutscht seit dem letzten Mal? Raster gleich passend schieben
    const mine = view;
    setTimeout(() => { if (!disposed && view === mine) { try { follow(); } catch (e) { console.warn(e); } } }, 700);
    body.replaceChildren(
      header('Kamera-Check'),
      h('p', {}, 'Passt das grüne Raster auf die Drähte der Scheibe? Bitte vorher alle Darts aus dem Board ziehen.'),
      view.el,
      h('button', {
        class: 'btn primary', style: { minHeight: '60px' },
        onclick: () => {
          // Aktuelles Bild (leeres Board) als neues Referenzbild für die Bildverlust-Warnung
          const frame = camera.grab();
          const snapshot = frame ? imageDataToJpeg(frame, 480, 0.7) : lsGet('calibration', {}).snapshot;
          lsSet('calibration', { ...serializeCalibration(current), snapshot, checkedAt: Date.now() });
          proceed(true);
        },
      }, 'Passt – los geht’s'),
      h('button', {
        class: 'btn',
        onclick: () => {
          const t = follow();
          if (!t || !t.found) toast('Board nicht gefunden – bitte neu kalibrieren.');
          else toast(hasMoved(t) ? `Raster um ${Math.round(t.dx)} / ${Math.round(t.dy)} Pixel verschoben. Passt es jetzt?` : 'Raster sitzt schon so gut wie möglich.', 3500);
        },
      }, 'Automatisch nachführen (kleine Verschiebung)'),
      h('button', { class: 'btn', onclick: () => { view.stop(); fullCalibration(); } }, 'Neu kalibrieren'),
      params.then ? h('button', { class: 'btn ghost', onclick: () => proceed(false) }, 'Ohne Kamera spielen') : null,
    );
  }

  // ---------- Vollständige Kalibrierung ----------
  function fullCalibration() {
    const size = camera.size();
    const aspect = `${size.width} / ${size.height}`;
    view = new CamView({ source: camera.video, frameSize: size, aspect });
    boxed(view, size);
    view.start();
    const label = h('b', { class: 'num', style: { minWidth: '46px', textAlign: 'right' } });
    const slider = h('input', { type: 'range', min: 1, max: MAX_ZOOM, step: 0.05, 'aria-label': 'Zoom', style: { flex: 1, minWidth: 0 } });
    const setCrop = (c) => {
      camera.setCrop(c);
      view.frameSize = camera.size();
      slider.value = camera.crop.zoom;
      label.textContent = `${camera.crop.zoom.toFixed(1).replace('.', ',')}×`;
    };
    slider.addEventListener('input', () => setCrop({ ...camera.crop, zoom: +slider.value }));
    const step = (d) => h('button', { class: 'iconbtn', 'aria-label': d > 0 ? 'Näher' : 'Weiter weg', onclick: () => setCrop({ ...camera.crop, zoom: camera.crop.zoom + d }) }, d > 0 ? '+' : '−');
    setCrop(camera.crop);
    attachZoom(view, setCrop);
    body.replaceChildren(
      header('Kalibrierung'),
      h('div', { class: 'card' },
        h('p', { style: { margin: 0 } }, '1. iPhone fest hinstellen, sodass die ganze Scheibe gut zu sehen ist (seitlich/schräg ist ok).'),
        h('p', { class: 'dim', style: { margin: '6px 0 0' } }, 'Tipp: Querformat sperren/halten wie beim Spiel. Keine Darts im Board.')),
      h('div', { class: 'card' },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: '10px' } }, '🔍', step(-0.2), slider, step(0.2), label),
        h('p', { class: 'dim', style: { margin: '6px 0 0', fontSize: '14px' } }, 'Zoomen, bis das Board das Bild fast füllt. Mit dem Finger im Bild verschieben, etwas Rand rundherum lassen.')),
      view.el,
      h('button', { class: 'btn primary', onclick: takeStill }, 'Standbild aufnehmen'),
    );
  }

  /** Der Tipp auf den Knopf bewegt das Handy: kurz warten, mehrere Bilder holen und das schärfste nehmen. */
  async function takeStill(e) {
    const btn = e.currentTarget, mine = view;
    btn.disabled = true;
    btn.textContent = 'Kurz nicht berühren …';
    let best = null, bestS = -1;
    const crop = JSON.stringify(camera.crop);
    await new Promise((r) => setTimeout(r, 500));
    for (let i = 0; i < 8; i++) {
      if (disposed || view !== mine) return;
      const img = camera.grab(), s = img ? sharpness(img) : -1;
      if (s > bestS) { best = img; bestS = s; }
      await new Promise((r) => setTimeout(r, 90));
    }
    if (disposed || view !== mine) return;
    if (JSON.stringify(camera.crop) !== crop) best = camera.grab(); // währenddessen gezoomt
    if (!best) { btn.disabled = false; btn.textContent = 'Standbild aufnehmen'; }
    autoPoints(best);
  }

  // ---------- Schnelle Kalibrierung: 2 Tipps, Rest automatisch ----------
  function autoPoints(still) {
    if (!still) { toast('Kein Kamerabild.'); return; }
    view.stop();
    const stillCanvas = h('canvas', { width: still.width, height: still.height });
    stillCanvas.getContext('2d').putImageData(still, 0, 0);
    const size = { width: still.width, height: still.height };
    const taps = [];
    let cal = null;
    const instr = h('div', { class: 'card', style: { fontSize: '18px', fontWeight: 600 } });
    const actions = h('div', { class: 'stack' });
    const loupe = h('canvas', { width: 140, height: 140, style: { position: 'fixed', width: '140px', height: '140px', borderRadius: '70px', border: '3px solid #22c55e', pointerEvents: 'none', display: 'none', zIndex: 80, background: '#000' } });
    document.body.appendChild(loupe);
    cleanupFns.push(() => loupe.remove());
    view = new CamView({ source: stillCanvas, frameSize: size, aspect: `${size.width} / ${size.height}` });
    boxed(view, size);
    const boardPts = CAL_POINTS.map((c) => boardPointFor(c, STANDARD_DIMENSIONS));

    const run = () => {
      instr.replaceChildren('Suche das Board …');
      actions.replaceChildren();
      // kurz warten, damit die Anzeige aktualisiert wird
      setTimeout(() => {
        let res = null;
        try { res = autoCalibrate(still, taps[0], taps[1], boardPts, STANDARD_DIMENSIONS); } catch (e) { console.warn(e); }
        if (!res) {
          cal = null;
          toast('Board nicht automatisch gefunden – bitte nochmal tippen oder 5 Punkte setzen.', 4000);
          taps.length = 0;
          update();
          return;
        }
        cal = buildCalibration({ boardPoints: boardPts, imagePoints: res.imagePoints, width: size.width, height: size.height, dims: STANDARD_DIMENSIONS, extra: { lens: camera.lens() } });
        update();
      }, 30);
    };

    attachLoupe(view, stillCanvas, loupe, (p) => {
      if (taps.length >= 2) return;
      taps.push(p);
      if (taps.length === 2) run(); else update();
    });

    const update = () => {
      view.setCalibration(cal);
      view.setPoints(taps.map(([x, y], i) => ({ x, y, label: i === 0 ? 'Bull' : '20' })));
      view.draw();
      if (taps.length === 0) instr.replaceChildren(miniBoard(0, 0), '1. Tippe genau auf das Bullseye',h('div', { class: 'dim', style: { fontSize: '14px', fontWeight: 400 } }, 'Mit der Lupe auf die Mitte schieben, loslassen. Keine Darts im Board.'));
      else if (taps.length === 1) instr.replaceChildren(miniBoard(0, 135, 30), '2. Tippe irgendwo in das Feld der 20',h('div', { class: 'dim', style: { fontSize: '14px', fontWeight: 400 } }, 'Am besten mitten ins große Single-Feld der 20.'));
      else if (cal) instr.replaceChildren('Liegt das grüne Raster auf den Drähten?', h('div', { class: 'dim', style: { fontSize: '14px', fontWeight: 400 } }, 'Die „20“ im Raster muss bei der echten 20 stehen.'));
      actions.replaceChildren(
        cal ? h('button', { class: 'btn primary', style: { minHeight: '60px' }, onclick: () => save(cal, still) }, 'Passt – speichern') : null,
        taps.length ? h('button', { class: 'btn', onclick: () => { taps.length = 0; cal = null; update(); } }, 'Nochmal tippen') : null,
        h('button', { class: 'btn ghost', onclick: () => { loupe.remove(); tapPoints(still); } }, 'Stattdessen 5 Punkte von Hand setzen'),
        h('button', { class: 'btn ghost', onclick: () => { loupe.remove(); fullCalibration(); } }, 'Neues Standbild'),
      );
    };
    body.replaceChildren(header('Kalibrierung'), instr, view.el, actions);
    update();
  }

  function save(cal, still) {
    const data = serializeCalibration(cal);
    data.createdAt = Date.now();
    data.crop = { ...camera.crop };
    data.snapshot = imageDataToJpeg(still, 480, 0.7);
    lsSet('calibration', data);
    document.querySelectorAll('canvas[style*="border-radius: 70px"]').forEach((c) => c.remove());
    toast('Kalibrierung gespeichert');
    proceed(true);
  }

  function tapPoints(still) {
    if (!still) { toast('Kein Kamerabild.'); return; }
    view.stop();
    const stillCanvas = h('canvas', { width: still.width, height: still.height });
    stillCanvas.getContext('2d').putImageData(still, 0, 0);
    const size = { width: still.width, height: still.height };
    const points = [];
    let editIndex = null;
    let cal = null;
    const instr = h('div', { class: 'card', style: { fontSize: '18px', fontWeight: 600 } });
    const loupe = h('canvas', { width: 140, height: 140, style: { position: 'fixed', width: '140px', height: '140px', borderRadius: '70px', border: '3px solid #22c55e', pointerEvents: 'none', display: 'none', zIndex: 80, background: '#000' } });
    document.body.appendChild(loupe);
    const actions = h('div', { class: 'stack' });

    const setPoint = (p) => {
      if (editIndex != null) { points[editIndex] = p; editIndex = null; }
      else if (points.length < CAL_POINTS.length) points.push(p);
      update();
    };
    view = new CamView({ source: stillCanvas, frameSize: size, aspect: `${size.width} / ${size.height}` });
    boxed(view, size);
    attachLoupe(view, stillCanvas, loupe, setPoint);

    let refined = null;      // automatisch verfeinerte Punkte
    let useRefined = true;
    let refinedFor = '';
    const boardPts = CAL_POINTS.map((c) => boardPointFor(c, STANDARD_DIMENSIONS));
    const update = () => {
      cal = null;
      if (points.length >= 5) {
        // Feinabgleich an den Kanten des Boards (nur neu rechnen, wenn sich Punkte geändert haben)
        const key = JSON.stringify(points);
        if (key !== refinedFor) {
          refinedFor = key;
          try {
            refined = refineImagePoints(still, boardPts, points, STANDARD_DIMENSIONS);
            const H = polishByColor(still, solveHomography(boardPts, refined.imagePoints));
            if (H) {
              const imagePoints = boardPts.map(([x, y]) => applyH(H, x, y));
              refined = { ...refined, imagePoints, improved: true, moved: Math.max(...imagePoints.map(([x, y], i) => Math.hypot(x - points[i][0], y - points[i][1]))) };
            }
          } catch (e) { refined = null; }
        }
        const pts = useRefined && refined && refined.improved ? refined.imagePoints : points;
        try {
          cal = buildCalibration({ boardPoints: boardPts, imagePoints: pts, width: size.width, height: size.height, dims: STANDARD_DIMENSIONS, extra: { lens: camera.lens() } });
        } catch (e) { toast(e.message); }
      }
      view.setCalibration(cal);
      view.setPoints(points.map(([x, y], i) => ({ x, y, label: String(i + 1), active: i === editIndex })));
      view.draw();
      const idx = editIndex != null ? editIndex : points.length;
      if (idx < CAL_POINTS.length) {
        instr.replaceChildren(miniBoard(...boardPointFor(CAL_POINTS[idx], STANDARD_DIMENSIONS)), `Punkt ${idx + 1}/5: ${CAL_POINTS[idx].label}`,h('div', { class: 'dim', style: { fontSize: '14px', fontWeight: 400 } }, 'Finger auflegen, mit der Lupe genau auf den Draht schieben, loslassen.'));
      } else {
        instr.replaceChildren('Liegt das grüne Raster auf den Drähten?', h('div', { class: 'dim', style: { fontSize: '14px', fontWeight: 400 } }, 'Sonst einen Punkt antippen zum Korrigieren.'));
      }
      actions.replaceChildren(
        points.length >= 5 && refined && refined.improved ? h('div', { class: 'list-item' },
          h('span', { class: 'name', style: { fontSize: '15px' } }, `Automatischer Feinabgleich (Punkte um bis zu ${refined.moved.toFixed(1)} px verschoben)`),
          h('button', { class: `chip ${useRefined ? 'on' : ''}`, onclick: () => { useRefined = !useRefined; update(); } }, useRefined ? 'An' : 'Aus')) : null,
        points.length >= 5 ? h('div', { class: 'chips' }, points.map((_, i) => h('button', { class: `chip ${i === editIndex ? 'on' : ''}`, onclick: () => { editIndex = editIndex === i ? null : i; update(); } }, `Punkt ${i + 1} ändern`))) : null,
        points.length >= 5 && cal ? h('button', { class: 'btn primary', style: { minHeight: '60px' }, onclick: save }, 'Kalibrierung speichern') : null,
        points.length && points.length < 5 ? h('button', { class: 'btn', onclick: () => { points.pop(); update(); } }, 'Letzten Punkt zurück') : null,
        h('button', { class: 'btn ghost', onclick: () => { loupe.remove(); fullCalibration(); } }, 'Neues Standbild'),
      );
    };

    const save = () => {
      const data = serializeCalibration(cal);
      data.createdAt = Date.now();
    data.crop = { ...camera.crop };
      data.snapshot = imageDataToJpeg(still, 480, 0.7);
      lsSet('calibration', data);
      loupe.remove();
      toast('Kalibrierung gespeichert');
      proceed(true);
    };

    body.replaceChildren(header('Kalibrierung'), instr, view.el, actions);
    update();
    cleanupFns.push(() => loupe.remove());
  }

  const cleanupFns = [];
  init();
  return () => {
    disposed = true;
    if (view) view.stop();
    cleanupFns.forEach((f) => f());
  };
}

/** Kamerabild nicht über den ganzen Bildschirm: daneben bleibt Platz zum Scrollen, die Knöpfe bleiben sichtbar. */
function boxed(view, size) {
  Object.assign(view.el.style, { width: `min(92%, calc(42dvh * ${(size.width / size.height).toFixed(4)}))`, margin: '0 auto', flex: 'none' });
}

/** Kleine Scheibe neben der Anweisung, die gelb zeigt, wohin getippt werden soll. */
function miniBoard(x, y, r) {
  return h('div', { html: boardSvg({ numbers: true, highlight: [{ x, y, r }] }), style: { float: 'right', width: '110px', marginLeft: '10px' } });
}

/** Kamerabild mit zwei Fingern zoomen, mit einem Finger (oder der Maus) verschieben. */
function attachZoom(view, setCrop) {
  const el = view.tapLayer;
  let start = null;
  const at = (pts) => ({
    x: pts.reduce((s, p) => s + p.clientX, 0) / pts.length, y: pts.reduce((s, p) => s + p.clientY, 0) / pts.length,
    d: pts.length > 1 ? Math.hypot(pts[0].clientX - pts[1].clientX, pts[0].clientY - pts[1].clientY) : 0, crop: { ...camera.crop },
  });
  const move = (pts) => {
    const L = view.layout(), n = at(pts), c = start.crop;
    if (!L) return;
    const zoom = Math.min(MAX_ZOOM, Math.max(1, start.d && n.d ? c.zoom * n.d / start.d : c.zoom));
    const [fw, fh] = camera.cropShare();
    setCrop({ ...c, zoom, cx: c.cx - (n.x - start.x) / L.w * fw, cy: c.cy - (n.y - start.y) / L.h * fh });
  };
  const touch = (e) => {
    const pts = [...e.targetTouches];
    if (!pts.length) { start = null; return; }
    e.preventDefault();
    if (e.type === 'touchmove' && start) move(pts); else start = at(pts);
  };
  for (const t of ['touchstart', 'touchmove', 'touchend']) el.addEventListener(t, touch, { passive: false });
  let mouse = false;
  el.addEventListener('mousedown', (e) => { mouse = true; start = at([e]); });
  el.addEventListener('mousemove', (e) => { if (mouse && e.buttons && start) move([e]); else mouse = false; });
}

/** Lupe beim Antippen: zeigt die Umgebung vergrößert über dem Finger. */
function attachLoupe(view, still, loupe, onSet) {
  const ctx = loupe.getContext('2d');
  let active = false;
  const show = (cx, cy) => {
    const p = view.clientToFrame(cx, cy);
    if (!p) { loupe.style.display = 'none'; return null; }
    const zoom = 4, half = 140 / zoom / 2;
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, 140, 140);
    ctx.drawImage(still, p[0] - half, p[1] - half, half * 2, half * 2, 0, 0, 140, 140);
    ctx.strokeStyle = '#ffcc00';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(70, 50); ctx.lineTo(70, 90); ctx.moveTo(50, 70); ctx.lineTo(90, 70); ctx.stroke();
    loupe.style.display = 'block';
    loupe.style.left = `${Math.max(4, Math.min(window.innerWidth - 144, cx - 70))}px`;
    loupe.style.top = `${Math.max(4, cy - 190)}px`;
    return p;
  };
  const layer = view.tapLayer;
  let last = null;
  layer.addEventListener('touchstart', (e) => { e.preventDefault(); active = true; const t = e.touches[0]; last = show(t.clientX, t.clientY); }, { passive: false });
  layer.addEventListener('touchmove', (e) => { e.preventDefault(); if (!active) return; const t = e.touches[0]; last = show(t.clientX, t.clientY) || last; }, { passive: false });
  layer.addEventListener('touchend', (e) => { e.preventDefault(); active = false; loupe.style.display = 'none'; if (last) onSet(last); last = null; }, { passive: false });
  // Maus (z. B. am PC zum Testen)
  layer.addEventListener('mousedown', (e) => { active = true; last = show(e.clientX, e.clientY); });
  layer.addEventListener('mousemove', (e) => { if (active) last = show(e.clientX, e.clientY) || last; });
  layer.addEventListener('mouseup', () => { active = false; loupe.style.display = 'none'; if (last) onSet(last); last = null; });
}
