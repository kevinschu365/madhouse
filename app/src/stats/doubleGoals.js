// Doppel-Trefferbild und eigene Doppel-Ziele.
// Quote je Doppel (D1–D20, Bull) aus X01-Spielen (Ein-Dart-Finish, wie doubleStats) und aus Trainings,
// in denen jeder Dart auf ein bekanntes Doppel geht: Doubles-Training und Bob's 27.
// Ziele liegen je Spieler im localStorage-Schlüssel 'doubleGoals': { [playerId]: [{ id, target, goal, start, createdAt, reachedAt }] }.

import { lsGet, lsSet } from '../core/storage.js';

export const DOUBLE_TARGETS = [...Array.from({ length: 20 }, (_, i) => `D${i + 1}`), 'BULL'];
/** Mindestzahl Versuche seit dem Setzen, bevor ein Ziel als erreicht gilt (sonst wäre es Zufall). */
export const GOAL_MIN_ATTEMPTS = 20;
const KEY = 'doubleGoals';
const DAY = 86400000;

const segOf = (target) => (target === 'BULL' ? 25 : Number(target.slice(1)));
const targetOf = (seg) => (seg === 25 ? 'BULL' : `D${seg}`);

/**
 * Alle Doppel-Versuche eines Spielers als flache Liste: [{ target, hit, ts, source: 'spiel' | 'training' }].
 * rows: Wurfzeilen (nur dieses Spielers oder alle), matches: alle gespeicherten Matches (für Trainings-Optionen).
 * Gezählt werden nur Zeilen aus beendeten Matches, die in rows stehen (der Aufrufer filtert Bot-/Gast-Spiele).
 */
export function doubleAttempts(rows, matches, playerId) {
  const byId = new Map(matches.map((m) => [m.id, m]));
  const out = [];
  for (const r of rows) {
    if (r.playerId !== playerId || !r.counted) continue;
    if (r.mode === 'x01') {
      if (!r.onFinish) continue;
      // Wie doubleStats: Summen-Eingabe nur, wenn das Doppel eindeutig ist
      if (r.fromTotal ? !r.doubleTarget : r.segment == null) continue;
      const target = r.fromTotal ? r.doubleTarget : r.restBefore === 50 ? 'BULL' : `D${r.restBefore / 2}`;
      out.push({ target, hit: !!r.checkout, ts: r.ts, source: 'spiel' });
      continue;
    }
    if (r.mode !== 'doubles' && r.mode !== 'bobs27') continue;
    if (r.segment == null) continue;
    const m = byId.get(r.matchId);
    if (!m || m.status !== 'finished') continue;
    const turn = (r.turn || 1) - 1; // Training: ein Spieler, ein Leg – Aufnahme-Nummer = Runde
    let seg;
    if (r.mode === 'bobs27') seg = turn < 20 ? turn + 1 : 25;
    else {
      const o = m.options || {};
      seg = o.target === 0 ? (turn < 20 ? turn + 1 : 25) : o.target;
    }
    if (!seg) continue;
    out.push({ target: targetOf(seg), hit: r.segment === seg && r.multiplier === 2, ts: r.ts || m.createdAt, source: 'training' });
  }
  return out;
}

/** Quote je Doppel: Map target -> { target, attempts, hits, rate, game: {attempts, hits}, training: {attempts, hits} }. */
export function doubleMap(attempts) {
  const map = new Map(DOUBLE_TARGETS.map((t) => [t, { target: t, attempts: 0, hits: 0, rate: 0, game: { attempts: 0, hits: 0 }, training: { attempts: 0, hits: 0 } }]));
  for (const a of attempts) {
    const e = map.get(a.target);
    if (!e) continue;
    const part = a.source === 'training' ? e.training : e.game;
    e.attempts++; part.attempts++;
    if (a.hit) { e.hits++; part.hits++; }
  }
  for (const e of map.values()) e.rate = e.attempts ? e.hits / e.attempts : 0;
  return map;
}

/** Verlauf eines Doppels: letzte 30 Tage gegen die Zeit davor. */
export function doubleTrend(attempts, target, now = Date.now()) {
  const cut = now - 30 * DAY;
  const rate = (list) => ({ attempts: list.length, hits: list.filter((a) => a.hit).length, rate: list.length ? list.filter((a) => a.hit).length / list.length : 0 });
  const mine = attempts.filter((a) => a.target === target);
  return { recent: rate(mine.filter((a) => a.ts >= cut)), before: rate(mine.filter((a) => a.ts < cut)) };
}

/** Farbe für eine Quote (rot → gelb → grün), grau ohne Versuche. */
export function rateColor(e) {
  if (!e || !e.attempts) return '#2a2a2a';
  const r = Math.max(0, Math.min(1, e.rate / 0.5)); // 50 % und mehr = voll grün
  const hue = Math.round(r * 130); // 0 = rot, 130 = grün
  return `hsl(${hue} 75% ${e.attempts < 5 ? 30 : 42}%)`;
}

// ---------------------------------------------------------------------------
// Ziele
// ---------------------------------------------------------------------------

function allGoals() { return lsGet(KEY, {}) || {}; }

/** Ziele eines Spielers (neueste zuerst). */
export function getDoubleGoals(playerId) {
  return [...(allGoals()[playerId] || [])].sort((a, b) => b.createdAt - a.createdAt);
}

function saveGoals(playerId, list) {
  const all = allGoals();
  if (list.length) all[playerId] = list; else delete all[playerId];
  lsSet(KEY, all);
}

/** Neues Ziel: Doppel, Zielquote (0–1), Startquote (aktuelle Quote). Ein Doppel hat höchstens ein offenes Ziel. */
export function addDoubleGoal(playerId, target, goal, start) {
  const list = (allGoals()[playerId] || []).filter((g) => g.target !== target || g.reachedAt);
  list.push({ id: `dg_${Date.now().toString(36)}`, target, goal, start: start || 0, createdAt: Date.now(), reachedAt: null });
  saveGoals(playerId, list);
}

export function removeDoubleGoal(playerId, id) {
  saveGoals(playerId, (allGoals()[playerId] || []).filter((g) => g.id !== id));
}

/**
 * Stand eines Ziels: gemessen werden nur Versuche SEIT dem Setzen des Ziels.
 * { attempts, hits, rate, progress (0–1 von Start bis Ziel), missing (Versuche bis zur Mindestzahl), reached }
 */
export function goalStatus(goal, attempts) {
  const since = attempts.filter((a) => a.target === goal.target && a.ts >= goal.createdAt);
  const hits = since.filter((a) => a.hit).length;
  const rate = since.length ? hits / since.length : 0;
  const span = goal.goal - (goal.start || 0);
  const progress = since.length ? Math.max(0, Math.min(1, span > 0 ? (rate - (goal.start || 0)) / span : rate >= goal.goal ? 1 : 0)) : 0;
  const missing = Math.max(0, GOAL_MIN_ATTEMPTS - since.length);
  return { attempts: since.length, hits, rate, progress, missing, reached: !!goal.reachedAt || (!missing && rate >= goal.goal) };
}

/**
 * Prüft die offenen Ziele eines Spielers und markiert neu erreichte (reachedAt).
 * Gibt die neu erreichten Ziele zurück – zum Feiern (z. B. nach einem Spiel oder beim Öffnen der Statistik).
 * attempts: doubleAttempts(...) dieses Spielers.
 */
export function checkDoubleGoals(playerId, attempts) {
  const list = allGoals()[playerId] || [];
  const fresh = [];
  for (const g of list) {
    if (g.reachedAt) continue;
    const st = goalStatus(g, attempts);
    if (st.reached) { g.reachedAt = Date.now(); g.reachedRate = st.rate; fresh.push(g); }
  }
  if (fresh.length) saveGoals(playerId, list);
  return fresh;
}

/** Kurztext für ein Ziel: „D16: 31 % → Ziel 35 % (noch 8 Versuche)“. Für die Anzeige im Spiel. */
export function goalLine(goal, attempts) {
  const st = goalStatus(goal, attempts);
  const p = (v) => `${Math.round(v * 100)} %`;
  if (st.reached) return `${goal.target}: Ziel ${p(goal.goal)} erreicht ✓`;
  if (!st.attempts) return `${goal.target}: Ziel ${p(goal.goal)} – noch kein Versuch`;
  return `${goal.target}: ${p(st.rate)} → Ziel ${p(goal.goal)}${st.missing ? ` (noch ${st.missing} Versuche)` : ''}`;
}

export { segOf };
