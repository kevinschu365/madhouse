// Trainingspläne: mehrere Übungen zu einer Einheit verketten („Power“, „Doppel-Fokus“, 🎲 Mix …).
// Hier nur Daten und Ablauf – die Anzeige steht in ui/trainingPlanView.js.
//
// Ein Schritt: { mode, options, cat }  (mode/options wie im Trainingsbereich)
// Ein Plan:    { id, name, icon, steps: [Schritt, …], custom? }
// Laufende Einheit (localStorage 'trainingPlanRun', übersteht Neuladen):
//   { planId, name, icon, player, camera, input, steps, idx, results: [{ matchId, text, value, better }], startedAt }

import { lsGet, lsSet } from './storage.js';
import { getMode } from '../rules/index.js';

const RUN_KEY = 'trainingPlanRun';
const CUSTOM_KEY = 'trainingPlans';
const HISTORY_KEY = 'trainingPlanHistory';

/** Kategorien zum Durchmischen. */
export const PLAN_CATS = {
  scoring: { icon: '💯', label: 'Scoring' },
  doubles: { icon: '🎯', label: 'Doppel' },
  checkout: { icon: '🏁', label: 'Checkout' },
  accuracy: { icon: '🎳', label: 'Treffsicherheit' },
  test: { icon: '🧭', label: 'Komplett-Test' },
};

// Bausteine je Kategorie (min = grobe Dauer in Minuten)
export const STEP_POOL = [
  { cat: 'scoring', mode: 'score', options: { rounds: 10 }, min: 5 },
  { cat: 'scoring', mode: 'score', options: { rounds: 20 }, min: 10 },
  { cat: 'accuracy', mode: 'atc', options: { variant: 'any', bull: true }, min: 6 },
  { cat: 'accuracy', mode: 'atc', options: { variant: 'triple', bull: false }, min: 8 },
  { cat: 'accuracy', mode: 'atc', options: { variant: 'double', bull: true }, min: 8 },
  { cat: 'accuracy', mode: 'shanghai', options: { to: 7 }, min: 4 },
  { cat: 'accuracy', mode: 'shanghai', options: { to: 20 }, min: 10 },
  { cat: 'doubles', mode: 'doubles', options: { target: 20, darts: 30 }, min: 6 },
  { cat: 'doubles', mode: 'doubles', options: { target: 16, darts: 30 }, min: 6 },
  { cat: 'doubles', mode: 'doubles', options: { target: 8, darts: 30 }, min: 6 },
  { cat: 'doubles', mode: 'doubles', options: { target: 18, darts: 15 }, min: 3 },
  { cat: 'doubles', mode: 'doubles', options: { target: 0, darts: 30 }, min: 10 },
  { cat: 'doubles', mode: 'bobs27', options: {}, min: 10 },
  { cat: 'checkout', mode: 'catch40', options: {}, min: 15 },
  { cat: 'checkout', mode: 'c121', options: { start: 61, limit: 9, attempts: 10 }, min: 10 },
  { cat: 'checkout', mode: 'c121', options: { start: 121, limit: 9, attempts: 10 }, min: 12 },
  { cat: 'checkout', mode: 'randomco', options: { limit: 6, max: 100, attempts: 10 }, min: 8 },
  { cat: 'checkout', mode: 'randomco', options: { limit: 3, max: 60, attempts: 10 }, min: 5 },
  { cat: 'checkout', mode: 'costreak', options: { limit: 6, max: 100 }, min: 6 },
  { cat: 'test', mode: 'jdc', options: {}, min: 15 },
];

const step = (mode, options = {}) => {
  const p = STEP_POOL.find((s) => s.mode === mode && JSON.stringify(s.options) === JSON.stringify(options));
  return { mode, options, cat: p ? p.cat : catOf(mode), ...(p ? { min: p.min } : {}) };
};

function catOf(mode) {
  return STEP_POOL.find((s) => s.mode === mode)?.cat || 'accuracy';
}

/** Fertige Pläne. */
export const PRESET_PLANS = [
  {
    id: 'quick', icon: '⏱️', name: 'Schnell 15 Min', text: 'Kurz und knackig: Scoring, Doppel, kleine Finishes.',
    steps: [step('score', { rounds: 10 }), step('doubles', { target: 18, darts: 15 }), step('randomco', { limit: 3, max: 60, attempts: 10 })],
  },
  {
    id: 'allround', icon: '🧩', name: 'Allrounder', text: 'Von allem etwas: Scoring, Triples, alle Doppel, Finishes.',
    steps: [step('score', { rounds: 10 }), step('atc', { variant: 'triple', bull: false }), step('doubles', { target: 0, darts: 30 }), step('catch40')],
  },
  {
    id: 'power', icon: '💪', name: 'Power', text: 'Punkte machen: viel Scoring, Triples und Shanghai.',
    steps: [step('score', { rounds: 10 }), step('atc', { variant: 'triple', bull: false }), step('shanghai', { to: 20 }), step('score', { rounds: 20 })],
  },
  {
    id: 'doubles', icon: '🎯', name: 'Doppel-Fokus', text: 'Doppel unter Druck: Tops, D16, Bob\'s 27, kleine Finishes.',
    steps: [step('doubles', { target: 20, darts: 30 }), step('bobs27'), step('doubles', { target: 16, darts: 30 }), step('randomco', { limit: 3, max: 60, attempts: 10 })],
  },
  {
    id: 'checkout', icon: '🏁', name: 'Checkout', text: 'Finishen lernen: von 61 aufwärts, Catch 40, Serie.',
    steps: [step('c121', { start: 61, limit: 9, attempts: 10 }), step('catch40'), step('costreak', { limit: 6, max: 100 })],
  },
];

// ---------- Hilfen ----------

/** Text eines Schritts, z. B. „Score-Training · 10 Aufnahmen“. */
export function stepText(s) {
  try { return getMode(s.mode).describe({ ...getMode(s.mode).defaultOptions, ...s.options }); } catch { return s.mode; }
}

/** Grobe Dauer eines Plans in Minuten. */
export function planMinutes(plan) {
  return plan.steps.reduce((n, s) => n + (s.min || STEP_POOL.find((p) => p.mode === s.mode)?.min || 8), 0);
}

function shuffle(list) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

/**
 * 🎲 Mix: zufällige Mischung aus den gewählten Kategorien. Nie zwei gleiche Kategorien hintereinander
 * (soweit möglich), keine Übung doppelt. Scoring kommt – wenn dabei – zum Einwerfen zuerst.
 */
export function mixPlan(count = 4, cats = ['scoring', 'doubles', 'checkout', 'accuracy']) {
  const use = cats.length ? cats : ['scoring', 'doubles', 'checkout', 'accuracy'];
  const order = [];
  while (order.length < count) order.push(...shuffle(use));
  order.length = count;
  // gleiche Kategorien nebeneinander auseinanderziehen
  for (let i = 1; i < order.length; i++) {
    if (order[i] === order[i - 1]) {
      const j = order.findIndex((c, k) => k > i && c !== order[i - 1]);
      if (j > 0) [order[i], order[j]] = [order[j], order[i]];
    }
  }
  const si = order.indexOf('scoring');
  if (si > 0) { order.splice(si, 1); order.unshift('scoring'); }
  const used = new Set();
  const steps = order.map((c) => {
    const options = shuffle(STEP_POOL.filter((p) => p.cat === c));
    const pick = options.find((p) => !used.has(p)) || options[0];
    used.add(pick);
    return { mode: pick.mode, options: { ...pick.options }, cat: pick.cat, min: pick.min };
  });
  return { id: 'mix', icon: '🎲', name: 'Mix', text: steps.map((s) => PLAN_CATS[s.cat].label).join(' · '), steps };
}

// ---------- Eigene Pläne ----------

export function customPlans() {
  return lsGet(CUSTOM_KEY, []) || [];
}

export function saveCustomPlan(plan) {
  const list = customPlans().filter((p) => p.id !== plan.id);
  const id = plan.id || `c_${Date.now().toString(36)}`;
  list.push({ ...plan, id, icon: plan.icon || '📋', custom: true });
  lsSet(CUSTOM_KEY, list);
  return id;
}

export function deleteCustomPlan(id) {
  lsSet(CUSTOM_KEY, customPlans().filter((p) => p.id !== id));
}

// ---------- Laufende Einheit ----------

export function currentRun() {
  const r = lsGet(RUN_KEY, null);
  return r && Array.isArray(r.steps) && r.idx < r.steps.length ? r : null;
}

export function startRun(plan, { player, camera, input }) {
  const run = {
    planId: plan.id, name: plan.name, icon: plan.icon || '📋', player, camera: !!camera, input,
    steps: plan.steps.map((s) => ({ mode: s.mode, options: { ...s.options }, cat: s.cat || catOf(s.mode) })),
    idx: 0, results: [], startedAt: Date.now(),
  };
  lsSet(RUN_KEY, run);
  return run;
}

export function stopRun() {
  lsSet(RUN_KEY, null);
}

/** Ist dieses beendete Training der aktuelle Schritt der Einheit? */
export function runMatches(run, match) {
  if (!run || !match || match.players.length !== 1 || match.players[0] !== run.player) return false;
  const s = run.steps[run.idx];
  return !!s && s.mode === match.mode;
}

/** Ergebnis des aktuellen Schritts eintragen und weiterrücken. Gibt die neue Einheit zurück (fertig: idx === steps.length). */
export function recordStep(run, match, res) {
  const next = { ...run, results: [...run.results], idx: run.idx + 1 };
  next.results[run.idx] = { matchId: match.id, text: res.text, value: res.value, better: res.better, options: match.options };
  if (next.idx >= next.steps.length) {
    lsSet(RUN_KEY, null);
    const hist = lsGet(HISTORY_KEY, []) || [];
    hist.unshift({ planId: next.planId, name: next.name, icon: next.icon, player: next.player, at: Date.now(), startedAt: next.startedAt, steps: next.steps, results: next.results });
    lsSet(HISTORY_KEY, hist.slice(0, 30));
  } else {
    lsSet(RUN_KEY, next);
  }
  return next;
}

/** Bisherige Einheiten eines Spielers (neueste zuerst). */
export function planHistory(player) {
  return (lsGet(HISTORY_KEY, []) || []).filter((r) => r.player === player);
}

/** Spiel-Parameter für einen Schritt (wie im Trainingsbereich). */
export function stepGameParams(run, s, playerName) {
  const mode = getMode(s.mode);
  return {
    setup: { mode: s.mode, options: { ...mode.defaultOptions, ...s.options }, players: [run.player], playerNames: [playerName], setsBestOf: 1, legsBestOf: 1, firstStarter: 0, starterMethod: 'tap' },
    camera: run.camera,
    inputMode: run.input,
  };
}
