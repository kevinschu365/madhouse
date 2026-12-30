// Kamera-Zugriff (eine dauerhafte Verbindung für die ganze App).
// iOS fragt in Home-Bildschirm-Apps die Erlaubnis teils erneut ab – deshalb wird der
// Stream zwischen Kalibrierung und Spiel NICHT beendet, sondern weiterverwendet.

import { getSettings } from '../core/settings.js';

const MAX_GRAB_WIDTH = 1280;
export const MAX_ZOOM = 3;
const BOX = 1.1; // Ausschnitt „square“: lange Seite höchstens 1,1-mal so lang wie die kurze

/** Liste der Kameras (Namen erst nach erteilter Erlaubnis sichtbar). */
export async function listCameras() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return [];
  const all = await navigator.mediaDevices.enumerateDevices();
  return all.filter((d) => d.kind === 'videoinput').map((d, i) => ({ id: d.deviceId, label: d.label || `Kamera ${i + 1}` }));
}

class Camera {
  constructor() {
    this.stream = null;
    this.video = null;
    this.canvas = null;
    this.ctx = null;
    this.listeners = new Set();
    this.lastError = null;
    this.watchdog = null;
    this.crop = { zoom: 1, cx: 0.5, cy: 0.5 }; // Ausschnitt (Zoom); gehört zur Kalibrierung und wird mit ihr gespeichert
  }

  /** Bildausschnitt setzen: zoom 1–3, Mitte cx/cy als Anteil des ganzen Bildes. Ohne Angabe = ganzes Bild.
   *  square: nur ein fast quadratischer Kasten statt des ganzen Hoch-/Querformats (alte Kalibrierungen haben das nicht). */
  setCrop(c) {
    const zoom = Math.min(MAX_ZOOM, Math.max(1, (c && c.zoom) || 1)), square = !!(c && c.square);
    this.crop = { zoom, cx: 0.5, cy: 0.5, square };
    const [fw, fh] = this.cropShare();
    const lim = (v, half) => Math.min(1 - half, Math.max(half, v == null ? 0.5 : v));
    this.crop.cx = lim(c && c.cx, fw / 2);
    this.crop.cy = lim(c && c.cy, fh / 2);
  }

  /** Anteil des ganzen Bildes, den der Ausschnitt zeigt [Breite, Höhe]. */
  cropShare() {
    const vw = this.video ? this.video.videoWidth : 0, vh = this.video ? this.video.videoHeight : 0, { zoom, square } = this.crop;
    const s = Math.min(vw, vh) * BOX;
    return square && vw && vh ? [Math.min(1, s / vw) / zoom, Math.min(1, s / vh) / zoom] : [1 / zoom, 1 / zoom];
  }

  /** Lage des ganzen Kamerabildes zum Ausschnitt, in Pixeln von grab(): optische Mitte und lange Seite. */
  lens() {
    const [x, y, w] = this.cropRect(), vw = this.video.videoWidth, vh = this.video.videoHeight, s = this.size().width / w;
    return { x: (vw / 2 - x) * s, y: (vh / 2 - y) * s, long: Math.max(vw, vh) * s };
  }

  /** Ausschnitt in Videopixeln [x, y, Breite, Höhe]. */
  cropRect() {
    const vw = this.video ? this.video.videoWidth : 0, vh = this.video ? this.video.videoHeight : 0;
    const { cx, cy } = this.crop, [fw, fh] = this.cropShare(), w = vw * fw, h = vh * fh;
    return [cx * vw - w / 2, cy * vh - h / 2, w, h];
  }

  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(type, data) { this.listeners.forEach((fn) => fn(type, data)); }

  get active() {
    return !!(this.stream && this.stream.getVideoTracks().some((t) => t.readyState === 'live'));
  }

  /** Kamera starten (Rückkamera, möglichst 1920x1080, damit beim Zoomen genug Details bleiben). */
  async start() {
    if (this.active) { this.ensurePlaying(); return this.video; }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error(window.isSecureContext ? 'Dieser Browser bietet keinen Kamerazugriff.' : 'Kamera geht nur über HTTPS.');
    }
    const deviceId = getSettings().cameraDeviceId;
    const base = { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } };
    try {
      try {
        this.stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: deviceId ? { ...base, deviceId: { exact: deviceId } } : { ...base, facingMode: { ideal: 'environment' } },
        });
      } catch (e) {
        if (!deviceId || e.name === 'NotAllowedError') throw e;
        // Gewählte Kamera nicht mehr verfügbar -> Standard-Rückkamera
        this.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { ...base, facingMode: { ideal: 'environment' } } });
      }
    } catch (e) {
      this.lastError = e;
      if (e.name === 'NotAllowedError') throw new Error('Kamerazugriff wurde abgelehnt. Erlauben unter iOS-Einstellungen › Safari › Kamera (bzw. beim nächsten Start „Erlauben“ tippen).');
      throw new Error(`Kamera konnte nicht gestartet werden (${e.name || e.message}).`);
    }
    if (!this.video) {
      this.video = document.createElement('video');
      this.video.setAttribute('playsinline', '');
      this.video.setAttribute('muted', '');
      this.video.muted = true;
      this.video.autoplay = true;
      // iOS liefert neue Videobilder oft nur, wenn das Video-Element in der Seite hängt und
      // (minimal) sichtbar ist. Sonst bleibt das Bild für die Erkennung stehen, bis man den
      // Bildschirm berührt. Darum: winzig und fast durchsichtig einhängen, nicht display:none.
      Object.assign(this.video.style, {
        position: 'fixed', right: '0', bottom: '0', width: '2px', height: '2px',
        opacity: '0.01', pointerEvents: 'none', zIndex: '-1',
      });
      document.body.appendChild(this.video);
    }
    this.video.srcObject = this.stream;
    for (const t of this.stream.getVideoTracks()) {
      t.addEventListener('ended', () => this.emit('lost', { reason: 'ended' }));
      t.addEventListener('mute', () => this.emit('lost', { reason: 'mute' }));
      t.addEventListener('unmute', () => this.emit('restored', {}));
    }
    await this.video.play().catch(() => {});
    await new Promise((res) => {
      if (this.video.videoWidth) return res();
      this.video.addEventListener('loadedmetadata', () => res(), { once: true });
      setTimeout(res, 3000);
    });
    // Sprachausgabe kann auf iOS Videos anhalten (WebKit-Bug 218815) -> regelmäßig weiterlaufen lassen
    clearInterval(this.watchdog);
    this.watchdog = setInterval(() => this.ensurePlaying(), 700);
    this.emit('started', this.size());
    return this.video;
  }

  ensurePlaying() {
    if (this.video && this.stream && this.video.paused) this.video.play().catch(() => {});
    // Bildzähler: Wie viele neue Videobilder kommen an? (für Diagnose und Hänger-Erkennung)
    if (this.video && 'requestVideoFrameCallback' in this.video && !this.frameCb) {
      const onFrame = () => {
        this.frames = (this.frames || 0) + 1;
        this.lastFrameAt = performance.now();
        if (this.stream) this.frameCb = this.video.requestVideoFrameCallback(onFrame);
        else this.frameCb = null;
      };
      this.frameCb = this.video.requestVideoFrameCallback(onFrame);
    }
  }

  /** Neue Videobilder pro Sekunde (grob), null wenn nicht messbar. */
  fps() {
    if (!('requestVideoFrameCallback' in (this.video || {}))) return null;
    const now = performance.now();
    if (!this.fpsT) { this.fpsT = now; this.fpsN = this.frames || 0; return null; }
    if (now - this.fpsT < 1000) return this.lastFps ?? null;
    this.lastFps = ((this.frames || 0) - this.fpsN) * 1000 / (now - this.fpsT);
    this.fpsT = now; this.fpsN = this.frames || 0;
    return this.lastFps;
  }

  stop() {
    clearInterval(this.watchdog);
    if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
    this.stream = null;
    if (this.video) {
      if (this.frameCb && this.video.cancelVideoFrameCallback) this.video.cancelVideoFrameCallback(this.frameCb);
      this.frameCb = null;
      this.video.srcObject = null;
    }
  }

  /** Größe der Bilder, die grab() liefert. */
  size() {
    const [, , vw, vh] = this.cropRect();
    if (!vw || !vh) return { width: 0, height: 0 };
    const s = Math.min(1, MAX_GRAB_WIDTH / Math.max(vw, vh));
    return { width: Math.round(vw * s), height: Math.round(vh * s) };
  }

  /** Aktuelles Kamerabild als ImageData (max. 1280 px lange Seite). */
  grab() {
    const { width, height } = this.size();
    if (!width) return null;
    if (!this.canvas || this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas = document.createElement('canvas');
      this.canvas.width = width;
      this.canvas.height = height;
      this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    }
    this.ctx.drawImage(this.video, ...this.cropRect(), 0, 0, width, height);
    return this.ctx.getImageData(0, 0, width, height);
  }
}

export const camera = new Camera();

/** ImageData -> JPEG-Data-URL (verkleinert). */
export function imageDataToJpeg(img, maxWidth = 960, quality = 0.8) {
  const s = Math.min(1, maxWidth / img.width);
  const c1 = document.createElement('canvas');
  c1.width = img.width; c1.height = img.height;
  c1.getContext('2d').putImageData(img, 0, 0);
  const c2 = document.createElement('canvas');
  c2.width = Math.round(img.width * s); c2.height = Math.round(img.height * s);
  c2.getContext('2d').drawImage(c1, 0, 0, c2.width, c2.height);
  return c2.toDataURL('image/jpeg', quality);
}
