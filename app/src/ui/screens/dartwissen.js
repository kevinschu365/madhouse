// Handbuch „Dartwissen – kurios & krass“: zwei Teile (🎯 Dartwissen, 🤪 Unnützes Dartwissen) mit zugeklappten Kapiteln.
// Kommt man von der „Wusstest du?“-Karte (params.focus), ist das Kapitel des Fakts offen und der Fakt kurz markiert.
// Clips und „Mehr lesen“ sind einfache Links (nichts eingebettet, die App bleibt offline nutzbar).
import { h } from '../dom.js';
import { PARTS, CHAPTERS, FACTS, randomFact, factById } from '../../data/dartwissen.js';

const link = (href, label) => h('a', { class: 'btn ghost factlink', href, target: '_blank', rel: 'noopener noreferrer' }, label);

/** Ein Eintrag (auch für die Startseiten-Karte nutzbar). */
export function factCard(f) {
  const ch = CHAPTERS[f.ch];
  return h('div', { class: 'factcard', id: `fact-${f.id}` },
    h('h4', {}, h('span', { class: 'facticon' }, f.icon), ' ', f.title),
    h('p', {}, f.text),
    h('div', { class: 'factmeta dim' }, [f.meta, ch.title].filter(Boolean).join(' · '),
      f.legend ? h('span', { class: 'facttag' }, '🧚 Legende') : null,
      f.single ? h('span', { class: 'facttag' }, 'nur 1 Quelle') : null),
    (f.clip || f.more) ? h('div', { class: 'factlinks' },
      f.clip ? link(f.clip, '▶ Clip ansehen') : null,
      f.more ? link(f.more, f.en ? '📖 Mehr lesen (englisch)' : '📖 Mehr lesen') : null) : null);
}

export function render(root, params, nav) {
  const back = params.back || 'home';
  const details = new Map(); // Kapitel-Index -> <details>
  const total = FACTS.length;

  const focus = (id) => {
    const f = factById(id);
    if (!f) return;
    const det = details.get(f.ch);
    if (det) det.open = true;
    const el = document.getElementById(`fact-${f.id}`);
    if (!el) return;
    el.classList.remove('flash');
    void el.offsetWidth; // Animation neu starten
    el.classList.add('flash');
    setTimeout(() => el.scrollIntoView({ behavior: 'smooth', block: 'center' }), 60);
  };
  let lastRandom = params.focus || null;

  const parts = Object.entries(PARTS).map(([key, p]) => h('section', { class: 'stack', style: { gap: '8px' } },
    h('h2', { class: 'factpart' }, `${p.icon} ${p.title}`, h('span', { class: 'dim', style: { fontSize: '14px', fontWeight: 400, display: 'block' } }, p.note)),
    CHAPTERS.map((c, i) => {
      if (c.part !== key) return null;
      const list = FACTS.filter((f) => f.ch === i);
      const det = h('details', { class: 'mscat' },
        h('summary', {},
          h('span', { class: 'mscicon' }, c.icon),
          h('span', { class: 'msctext' }, h('b', {}, c.title)),
          h('span', { class: 'msccount num' }, String(list.length))),
        h('div', { class: 'stack', style: { gap: '10px' } }, list.map(factCard)));
      details.set(i, det);
      return det;
    })));

  root.appendChild(h('div', { class: 'stack', style: { maxWidth: '680px', margin: '0 auto' } },
    h('div', { class: 'topbar' }, h('button', { class: 'iconbtn', onclick: () => nav.go(back) }, '‹'), h('h1', {}, 'Dartwissen')),
    h('p', { class: 'dim', style: { margin: 0 } }, `Kurios & krass: ${total} Fakten aus der Dartgeschichte – zum Angeben am Board. Alles mit Quelle, Legenden sind als solche markiert.`),
    h('button', { class: 'btn', onclick: () => { const f = randomFact(lastRandom); lastRandom = f.id; focus(f.id); } }, '🎲 Zufälliger Fakt'),
    parts,
    h('p', { class: 'dim', style: { textAlign: 'center', fontSize: '13px' } }, 'Stand Dezember 2026 · Clips und Quellen öffnen sich im Browser bzw. in der YouTube-App')));

  if (params.focus) focus(params.focus);
}
