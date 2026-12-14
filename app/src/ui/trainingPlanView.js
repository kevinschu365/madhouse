// Anzeige der Trainingspläne: Karte im Trainingsbereich, Editor für eigene Pläne,
// „Weiter: Übung 2 von 4“ am Trainingsende und die Zusammenfassung der Einheit.

import { h, toast, sheet, confirmDialog } from './dom.js';
import { lsGet, lsSet, dbGetAll } from '../core/storage.js';
import { getMode } from '../rules/index.js';
import { trainingRecords, trainingKey } from '../stats/stats.js';
import { coachPlan } from '../stats/coach.js';
import {
  PLAN_CATS, STEP_POOL, PRESET_PLANS, stepText, planMinutes, mixPlan, customPlans, saveCustomPlan, deleteCustomPlan,
  currentRun, startRun, stopRun, runMatches, recordStep, planHistory, stepGameParams,
} from '../core/trainingPlan.js';

const PREFS_KEY = 'trainingPlanPrefs'; // { selected, mixCount, mixCats }
const prefs = () => ({ selected: 'allround', mixCount: 4, mixCats: ['scoring', 'doubles', 'checkout', 'accuracy'], ...(lsGet(PREFS_KEY, {}) || {}) });
const setPrefs = (p) => lsSet(PREFS_KEY, { ...prefs(), ...p });
let mixCache = null; // gewürfelter Mix bleibt beim Neuzeichnen gleich

const catIcon = (s) => (PLAN_CATS[s.cat] || PLAN_CATS.accuracy).icon;
const ago = (ts) => {
  const d = Math.floor((Date.now() - ts) / 86400000);
  return d <= 0 ? 'heute' : d === 1 ? 'gestern' : `vor ${d} Tagen`;
};

/** Startet einen Schritt der laufenden Einheit (beim ersten Schritt mit Kamera erst Schnell-Check). */
function goStep(run, nav, playerName, { first = false } = {}) {
  const params = stepGameParams(run, run.steps[run.idx], playerName);
  if (first && run.camera) nav.go('calibrate', { mode: 'quickcheck', then: 'game', thenParams: params });
  else nav.go('game', params);
}

/**
 * Karte „📋 Trainingsplan“ für den Trainingsbereich.
 * ctx: { player, playerName, allMatches, allThrows, camera, input, nav, redraw, beforeStart }
 */
export function planCard(ctx) {
  const { player, playerName, nav, redraw } = ctx;
  if (!player) return null;
  const run = currentRun();
  const p = prefs();

  // Laufende Einheit dieses Spielers: weitermachen oder beenden
  if (run && run.player === player) {
    const s = run.steps[run.idx];
    return h('div', { class: 'card planrun stack' },
      h('div', { class: 'sechead', style: { margin: 0 } }, h('span', {}, `${run.icon} ${run.name} läuft`), h('span', {}, `Übung ${run.idx + 1} von ${run.steps.length}`)),
      planSteps(run.steps, run.idx, run.results),
      h('div', { class: 'grid2' },
        h('button', { class: 'btn primary', onclick: () => { ctx.beforeStart && ctx.beforeStart(); goStep(run, nav, playerName, { first: true }); } }, `▶ ${getMode(s.mode).label}`),
        h('button', {
          class: 'btn', onclick: async () => {
            if (!(await confirmDialog('Einheit beenden?', 'Die bisherigen Übungen bleiben gespeichert, die Einheit wird nicht abgeschlossen.', { ok: 'Beenden' }))) return;
            stopRun(); redraw();
          },
        }, 'Einheit beenden')));
  }

  const coach = ctx.allMatches.length ? coachPlan(ctx.allThrows, ctx.allMatches, player) : null;
  if (!mixCache) mixCache = mixPlan(p.mixCount, p.mixCats);
  const plans = [...PRESET_PLANS, ...(coach ? [coach] : []), mixCache, ...customPlans()];
  const plan = plans.find((x) => x.id === p.selected) || plans[0];
  const select = (id) => { setPrefs({ selected: id }); redraw(); };
  const last = planHistory(player)[0];

  const mixControls = plan.id === 'mix' ? h('div', { class: 'stack', style: { gap: '8px' } },
    h('div', { class: 'seg', style: { gridTemplateColumns: 'repeat(3, 1fr)' } }, [3, 4, 5].map((n) => h('button', {
      class: p.mixCount === n ? 'on' : '', onclick: () => { setPrefs({ mixCount: n }); mixCache = mixPlan(n, p.mixCats); redraw(); },
    }, `${n} Übungen`))),
    h('div', { class: 'chips planchips' }, Object.entries(PLAN_CATS).filter(([k]) => k !== 'test').map(([k, c]) => h('button', {
      class: `chip ${p.mixCats.includes(k) ? 'on' : ''}`,
      onclick: () => {
        const cats = p.mixCats.includes(k) ? p.mixCats.filter((x) => x !== k) : [...p.mixCats, k];
        if (!cats.length) { toast('Mindestens ein Bereich.'); return; }
        setPrefs({ mixCats: cats }); mixCache = mixPlan(p.mixCount, cats); redraw();
      },
    }, `${c.icon} ${c.label}`))),
    h('button', { class: 'btn', onclick: () => { mixCache = mixPlan(p.mixCount, p.mixCats); redraw(); } }, '🎲 Neu mischen')) : null;

  return h('div', { class: 'card planlist stack' },
    h('div', { class: 'sechead', style: { margin: 0 } }, h('span', {}, '📋 Trainingsplan'), h('span', {}, `≈ ${planMinutes(plan)} Min`)),
    h('div', { class: 'chips planchips' },
      plans.map((x) => h('button', { class: `chip ${x.id === plan.id ? 'on' : ''}`, onclick: () => select(x.id) }, `${x.icon} ${x.name}`)),
      h('button', { class: 'chip', onclick: () => editPlan(null, (id) => { if (id) setPrefs({ selected: id }); redraw(); }) }, '＋ Eigener Plan')),
    plan.text ? h('div', { class: 'small dim' }, plan.text) : null,
    mixControls,
    planSteps(plan.steps),
    h('div', { class: plan.custom ? 'grid2' : '' },
      h('button', {
        class: 'btn primary',
        onclick: () => {
          if (!plan.steps.length) { toast('Der Plan hat noch keine Übung.'); return; }
          ctx.beforeStart && ctx.beforeStart();
          const r = startRun(plan, { player, camera: ctx.camera, input: ctx.input });
          if (plan.id === 'mix') mixCache = null; // nächstes Mal neu gemischt
          goStep(r, nav, playerName, { first: true });
        },
      }, `▶ Einheit starten (${plan.steps.length} Übungen)`),
      plan.custom ? h('button', { class: 'btn', onclick: () => editPlan(plan, () => redraw()) }, '✏️ Bearbeiten') : null),
    last ? h('div', { class: 'small dim' }, `Zuletzt: ${last.icon} ${last.name} · ${ago(last.at)} · ${planHistory(player).length}× abgeschlossen`) : null,
  );
}

/** Nummerierte Liste der Übungen; optional mit erledigten (✓ Ergebnis) und aktueller. */
function planSteps(steps, current = -1, results = []) {
  return h('ol', { class: 'plansteps' }, steps.map((s, i) => h('li', { class: i < current ? 'done' : i === current ? 'now' : '' },
    h('span', { class: 'pscat' }, i < current ? '✓' : catIcon(s)),
    h('span', { class: 'pstext' }, stepText(s)),
    results[i] ? h('b', { class: 'psres' }, results[i].text) : null)));
}

/** Editor für eigene Pläne (neu oder bearbeiten). done(id | null) nach Speichern/Löschen. */
function editPlan(plan, done) {
  const draft = { id: plan?.id, name: plan?.name || 'Mein Plan', icon: plan?.icon || '📋', steps: (plan?.steps || []).map((s) => ({ ...s, options: { ...s.options } })) };
  const box = h('div', { class: 'stack' });
  const fill = () => {
    box.replaceChildren(
      h('h2', {}, plan ? 'Plan bearbeiten' : 'Eigener Plan'),
      h('label', { class: 'field' }, h('span', {}, 'Name'),
        h('input', { type: 'text', value: draft.name, maxlength: 30, oninput: (e) => { draft.name = e.target.value; } })),
      draft.steps.length ? h('ol', { class: 'plansteps edit' }, draft.steps.map((s, i) => h('li', {},
        h('span', { class: 'pscat' }, catIcon(s)),
        h('span', { class: 'pstext' }, stepText(s)),
        h('button', { class: 'iconbtn small', 'aria-label': 'Nach oben', disabled: i === 0, onclick: () => { [draft.steps[i - 1], draft.steps[i]] = [draft.steps[i], draft.steps[i - 1]]; fill(); } }, '↑'),
        h('button', { class: 'iconbtn small', 'aria-label': 'Nach unten', disabled: i === draft.steps.length - 1, onclick: () => { [draft.steps[i + 1], draft.steps[i]] = [draft.steps[i], draft.steps[i + 1]]; fill(); } }, '↓'),
        h('button', { class: 'iconbtn small', 'aria-label': 'Entfernen', onclick: () => { draft.steps.splice(i, 1); fill(); } }, '✕'))))
        : h('p', { class: 'dim' }, 'Noch keine Übung – unten hinzufügen.'),
      h('label', { class: 'field' }, h('span', {}, 'Übung hinzufügen'),
        h('select', {
          onchange: (e) => {
            const i = +e.target.value;
            if (i >= 0) { const p = STEP_POOL[i]; draft.steps.push({ mode: p.mode, options: { ...p.options }, cat: p.cat, min: p.min }); fill(); }
          },
        }, h('option', { value: -1 }, '– wählen –'),
        Object.entries(PLAN_CATS).map(([k, c]) => h('optgroup', { label: `${c.icon} ${c.label}` },
          STEP_POOL.map((p, i) => [p, i]).filter(([p]) => p.cat === k).map(([p, i]) => h('option', { value: i }, `${stepText(p)} (≈ ${p.min} Min)`)))))),
      draft.steps.length ? h('div', { class: 'small dim' }, `${draft.steps.length} Übungen · ≈ ${planMinutes(draft)} Min`) : null,
      h('button', {
        class: 'btn primary',
        onclick: () => {
          if (!draft.steps.length) { toast('Bitte mindestens eine Übung.'); return; }
          const id = saveCustomPlan({ ...draft, name: draft.name.trim() || 'Mein Plan' });
          s.close(); toast('Plan gespeichert'); done(id);
        },
      }, 'Speichern'),
      plan ? h('button', {
        class: 'btn danger',
        onclick: async () => {
          if (!(await confirmDialog('Plan löschen?', `„${plan.name}“ wird gelöscht.`, { ok: 'Löschen', danger: true }))) return;
          deleteCustomPlan(plan.id); setPrefs({ selected: 'allround' }); s.close(); done(null);
        },
      }, 'Plan löschen') : null,
      h('button', { class: 'btn ghost', onclick: () => s.close() }, 'Abbrechen'),
    );
  };
  fill();
  const s = sheet(box);
}

/**
 * Für den Trainings-Ende-Dialog im Spiel: Knopf „▶ Weiter: Übung 2 von 4 – …“ bzw. „🏁 Einheit abschließen“.
 * null, wenn dieses Training nicht zu einer laufenden Einheit gehört.
 * ctx: { m (Match), res (Ergebnis), close (Dialog schließen), nav }
 */
export function planEndBlock({ m, res, close, nav }) {
  const run = currentRun();
  if (!runMatches(run, m)) return null;
  const isLast = run.idx + 1 >= run.steps.length;
  const next = run.steps[run.idx + 1];
  return h('div', { class: 'planend stack' },
    h('div', { class: 'small dim', style: { textAlign: 'center' } }, `${run.icon} ${run.name} · Übung ${run.idx + 1} von ${run.steps.length} geschafft`),
    h('button', {
      class: 'btn primary',
      onclick: () => {
        const after = recordStep(run, m, res);
        close();
        if (isLast) { nav.go('training', { player: run.player }); showPlanSummary(after); } else goStep(after, nav, m.playerNames[0]);
      },
    }, isLast ? '🏁 Einheit abschließen' : `▶ Weiter: ${getMode(next.mode).label} (${run.idx + 2}/${run.steps.length})`));
}

/** Zusammenfassung einer abgeschlossenen Einheit: Ergebnis je Übung und Vergleich mit dem bisherigen Rekord. */
export function showPlanSummary(run) {
  const mins = Math.max(1, Math.round((Date.now() - run.startedAt) / 60000));
  const list = h('ol', { class: 'plansteps summary' }, run.steps.map((s, i) => h('li', {},
    h('span', { class: 'pscat' }, catIcon(s)),
    h('span', { class: 'pstext' }, stepText(s), h('div', { class: 'small dim', 'data-rec': i }, '…')),
    h('b', { class: 'psres' }, run.results[i]?.text || '–'))));
  const head = h('div', { class: 'small dim', style: { textAlign: 'center' } }, `${run.steps.length} Übungen · ${mins} Min`);
  const s = sheet(h('div', { class: 'stack endsheet' },
    h('h2', {}, `${run.icon} ${run.name} – geschafft!`),
    head, list,
    h('button', { class: 'btn primary', onclick: () => s.close() }, 'Fertig')));
  // Rekorde ohne die Übungen dieser Einheit
  dbGetAll('matches').then((all) => {
    const ids = new Set(run.results.map((r) => r?.matchId));
    const recs = trainingRecords(all.filter((x) => !ids.has(x.id)), run.player, getMode);
    let newRecs = 0;
    run.steps.forEach((st, i) => {
      const el = list.querySelector(`[data-rec="${i}"]`);
      const r = run.results[i];
      if (!el || !r) return;
      const mode = getMode(st.mode);
      const rec = recs[trainingKey(mode, r.options || { ...mode.defaultOptions, ...st.options })];
      if (!rec || !rec.best) { el.textContent = 'Erstes Ergebnis in dieser Variante'; return; }
      const better = r.better === 'low' ? r.value < rec.best.value : r.value > rec.best.value;
      if (better) { newRecs++; el.textContent = `🎉 Neuer Rekord! Bisher ${rec.best.text}`; el.className = 'small accent'; } else el.textContent = r.value === rec.best.value ? `Rekord eingestellt: ${rec.best.text}` : `Rekord: ${rec.best.text}`;
    });
    if (newRecs) head.textContent += ` · ${newRecs} neue${newRecs > 1 ? '' : 'r'} Rekord${newRecs > 1 ? 'e' : ''} 🎉`;
  }).catch(() => {});
}
