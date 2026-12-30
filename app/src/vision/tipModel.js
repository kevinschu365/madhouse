// KI-Modell für die Dartspitze (Testfunktion, Einstellung cameraAi). Lädt nur, wenn eingeschaltet (ca. 18 MB).
export class TipModel {
  constructor() {
    this.state = 'lädt';       // 'lädt' | 'bereit' | 'fehlt'
    this.ms = 0;
    this.jobs = new Map();
    this.nr = 0;
    try {
      this.worker = new Worker(new URL('./tipWorker.js', import.meta.url), { type: 'module' });
      this.worker.onmessage = ({ data }) => {
        if (data.ready) this.state = 'bereit';
        else if (data.failed) this.fail(data.failed);
        else {
          const j = this.jobs.get(data.id);
          this.jobs.delete(data.id);
          if (!j) return;
          if (data.error) j.reject(new Error(data.error));
          else { this.ms = data.res.ms; j.resolve(data.res); }
        }
      };
      this.worker.onerror = (e) => this.fail(e.message || 'Worker-Fehler');
    } catch (e) { this.fail(e.message); }
  }

  get ready() { return this.state === 'bereit'; }

  fail(msg) {
    this.state = 'fehlt';
    this.error = msg;
    console.warn('KI-Modell', msg);
    for (const j of this.jobs.values()) j.reject(new Error(msg));
    this.jobs.clear();
  }

  /** Neue Dartspitze suchen -> { board, tip, conf, ms } */
  find(before, after, H, lens) {
    return new Promise((resolve, reject) => {
      const id = ++this.nr;
      this.jobs.set(id, { resolve, reject });
      const pick = (i) => ({ width: i.width, height: i.height, data: i.data });
      this.worker.postMessage({ id, before: pick(before), after: pick(after), H, lens });
    });
  }

  stop() { if (this.worker) this.worker.terminate(); this.jobs.clear(); }
}
