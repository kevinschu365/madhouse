// Rückblick-Fenster: Abendbericht (Startseite) und Monatsrückblick (Statistik).
import { h, sheet, toast } from './dom.js';
import { dbGetAll } from '../core/storage.js';
import { isBotId } from '../game/bot.js';
import { recap, crownHolder, monthRange, playDayStart } from '../stats/progress.js';
import { shareCard } from './shareCard.js';
import { offerSync } from './syncUi.js';
import { yearRecap } from '../stats/yearRecap.js';

const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const fmt1 = (v) => v.toFixed(1).replace('.', ',');

/** Gespeicherte Spiele gegen echte Spieler (und Trainings), nur beendete. */
async function realData() {
  const [rows, matches] = await Promise.all([dbGetAll('throws'), dbGetAll('matches')]);
  const real = matches.filter((m) => m.status === 'finished' && !m.players.some(isBotId));
  const ids = new Set(real.map((m) => m.id));
  return { rows: rows.filter((r) => ids.has(r.matchId)), matches: real };
}

/** Zeilen je Spieler für Anzeige und Bild. */
function playerLines(e) {
  const lines = [];
  lines.push(`${e.matches} ${e.matches === 1 ? 'Match' : 'Matches'}, ${e.wins} ${e.wins === 1 ? 'Sieg' : 'Siege'}${e.trainings ? ` · ${e.trainings} Training${e.trainings > 1 ? 's' : ''}` : ''}`);
  if (e.average != null) lines.push(`Ø ${fmt1(e.average)}${e.avgDelta != null ? ` (${e.avgDelta >= 0 ? '+' : ''}${fmt1(e.avgDelta)} zum Vormonat)` : ''}`);
  const extra = [e.bestCheckout ? `Bestes Finish ${e.bestCheckout}` : null, e.tons ? `${e.tons}× 100+` : null, e.c180 ? `${e.c180}× 180` : null, e.s26 ? `${e.s26}× 26 🛏️` : null].filter(Boolean);
  if (extra.length) lines.push(extra.join(' · '));
  lines.push(`${e.darts.toLocaleString('de-DE')} Darts${e.newMilestones.length ? ` · ${e.newMilestones.length} neue Meilensteine (+${e.points} P.)` : ''}`);
  return lines;
}

async function openRecap(title, subtitle, from, to, prev, { withSync = false } = {}) {
  const { rows, matches } = await realData();
  const list = recap(rows, matches, from, to, prev);
  const crown = crownHolder(rows, matches.filter((m) => m.createdAt < to));
  const cards = list.map((e) => h('div', { class: 'card recapcard' },
    h('h3', { style: { margin: '0 0 4px' } }, `${crown && crown.playerId === e.playerId && crown.day >= from ? '👑 ' : ''}${e.name}`),
    playerLines(e).map((l) => h('div', {}, l)),
    e.newMilestones.length ? h('div', { class: 'newms', style: { justifyContent: 'flex-start' } }, e.newMilestones.slice(0, 8).map((m) => h('span', {}, `${m.icon} ${m.title}`))) : null));
  let s;
  s = sheet(h('div', { class: 'stack' },
    h('div', { class: 'sheethead' }, h('h2', {}, title), h('button', { class: 'iconbtn', 'aria-label': 'Schließen', onclick: () => s.close() }, '✕')),
    h('div', { class: 'dim', style: { marginTop: '-8px' } }, subtitle),
    list.length ? cards : h('p', { class: 'dim' }, 'In diesem Zeitraum wurde nichts gespielt.'),
    list.length ? h('button', {
      class: 'btn primary',
      onclick: async () => {
        const r = await shareCard(title, subtitle, list.map((e) => ({ title: e.name, lines: playerLines(e) })));
        if (r === 'downloaded') toast('Bild gespeichert');
      },
    }, '📤 Als Bild teilen') : null,
    withSync ? h('button', { class: 'btn', onclick: () => offerSync() }, '📲 Spiele ans andere Handy schicken') : null,
    h('button', { class: 'btn ghost', onclick: () => s.close() }, 'Schließen'),
  ));
}

/** Abendbericht: der laufende bzw. letzte Spieltag. */
export function showEveningRecap() {
  const from = playDayStart(Date.now());
  const date = new Date(from).toLocaleDateString('de-DE', { weekday: 'long', day: '2-digit', month: '2-digit' });
  return openRecap('🌙 Abendbericht', date, from, from + 86400000, null, { withSync: true });
}

/** Monatsrückblick (Monat 0–11), mit Vergleich zum Vormonat. */
export function showMonthRecap(year, month) {
  const [from, to] = monthRange(year, month);
  const prev = monthRange(month === 0 ? year - 1 : year, (month + 11) % 12);
  return openRecap(`📅 Rückblick ${MONTHS[month]}`, String(year), from, to, prev);
}

// ---------- Jahresrückblick „Dein Dartjahr“ ----------

const de = (n) => n.toLocaleString('de-DE');
const pl = (n, one, many) => `${de(n)} ${n === 1 ? one : many}`;

/** Karten (Folien) eines Spielers: [{ icon, kicker, big, sub, lines }]. Folien ohne Daten fallen weg. */
function yearSlides(e, year) {
  const out = [];
  out.push({ icon: '🎆', kicker: `Dein Dartjahr ${year}`, big: e.name, sub: `${e.rankTo.icon} ${e.rankTo.title}`, lines: [`${pl(e.playDays, 'Spieltag', 'Spieltage')} am Board`] });
  const games = [e.matches ? pl(e.matches, 'Match', 'Matches') : null, e.trainings ? pl(e.trainings, 'Training', 'Trainings') : null].filter(Boolean).join(' · ');
  out.push({
    icon: '🎯', kicker: 'Geworfen', big: `${de(e.darts)}`, sub: 'Darts',
    lines: [games, e.matches ? `${pl(e.wins, 'Sieg', 'Siege')} (${Math.round((e.wins / e.matches) * 100)} %)` : null],
  });
  if (e.average != null) {
    out.push({
      icon: '📈', kicker: 'Dein Average', big: fmt1(e.average), sub: e.avgDelta != null ? `${e.avgDelta >= 0 ? '▲ +' : '▼ '}${fmt1(e.avgDelta)} zum Vorjahr` : 'über das ganze Jahr',
      lines: [e.bestAvg ? `Bestes Match: Ø ${fmt1(e.bestAvg)}` : null],
    });
  }
  if (e.c180 || e.c140 || e.tons) {
    out.push({
      icon: '💥', kicker: 'Power-Scoring', big: e.c180 ? de(e.c180) : de(e.tons), sub: e.c180 ? '× 180' : '× 100+',
      lines: [`${de(e.tons)}× 100+ · ${de(e.c140)}× 140+`, e.s26 ? `und ${de(e.s26)}× Bed & Breakfast 🛏️` : null],
    });
  }
  if (e.bestCheckout || e.favDouble) {
    out.push({
      icon: '🏁', kicker: 'Finishes', big: e.bestCheckout ? String(e.bestCheckout) : String(e.checkouts), sub: e.bestCheckout ? 'höchstes Finish' : 'Checkouts',
      lines: [
        e.checkouts ? pl(e.checkouts, 'Checkout', 'Checkouts') : null,
        e.favDouble ? `Lieblingsdoppel: ${e.favDouble.target === 'BULL' ? 'Bull' : e.favDouble.target} (${e.favDouble.count}×)` : null,
        e.bestLeg ? `Bestes Leg: ${e.bestLeg} Darts` : null,
      ],
    });
  }
  if (e.rival) {
    const r = e.rival;
    out.push({
      icon: '⚔️', kicker: 'Dein Rivale', big: r.name, sub: `${r.wins} : ${r.losses}`,
      lines: [r.wins > r.losses ? 'Du hattest die Nase vorn.' : r.wins < r.losses ? 'Nächstes Jahr wird zurückgeschlagen.' : 'Komplett ausgeglichen.'],
    });
  }
  if (e.topMonth) {
    out.push({
      icon: '📅', kicker: 'Dein Darts-Monat', big: MONTHS[e.topMonth.month], sub: pl(e.topMonth.count, 'Spiel', 'Spiele'),
      lines: [e.dayStreak >= 2 ? `Längste Serie: ${e.dayStreak} Spieltage in Folge 🔥` : null],
    });
  }
  if (e.newMilestones.length) {
    const up = e.rankFrom && e.rankFrom.title !== e.rankTo.title;
    out.push({
      icon: '🎖️', kicker: 'Meilensteine', big: de(e.newMilestones.length), sub: `neue Meilensteine · +${de(e.points)} P.`,
      lines: [up ? `Aufstieg: ${e.rankFrom.icon} ${e.rankFrom.title} → ${e.rankTo.icon} ${e.rankTo.title}` : `Rang: ${e.rankTo.icon} ${e.rankTo.title}`],
      chips: e.newMilestones.slice(0, 6).map((m) => `${m.icon} ${m.title}`),
    });
  }
  if (e.zeros) out.push({ icon: '🙈', kicker: 'Auch das gehört dazu', big: de(e.zeros), sub: e.zeros === 1 ? 'Aufnahme mit 0 Punkten' : 'Aufnahmen mit 0 Punkten', lines: ['Niemand hat sie gezählt. Außer uns.'] });
  return out;
}

/** Zeilen fürs Teilen-Bild. */
function yearShareLines(e) {
  return yearSlides(e, 0).slice(1).map((s) => `${s.icon} ${s.kicker}: ${s.big}${s.sub ? ` ${s.sub}` : ''}`.replace(/\s+/g, ' '));
}

/** Gruppen-Folie „Die Besten des Jahres“ (ab 2 Spielern). */
function yearBestSlide(list) {
  const best = (key, fmt, low = false) => {
    const c = list.filter((e) => e[key] != null && e[key] !== 0);
    if (!c.length) return null;
    const w = c.reduce((a, b) => ((low ? b[key] < a[key] : b[key] > a[key]) ? b : a));
    return `${w.name}: ${fmt(w[key])}`;
  };
  return {
    icon: '🏆', kicker: 'Die Besten des Jahres', big: `${list.length} Spieler`, sub: '',
    lines: [
      best('average', (v) => `Ø ${fmt1(v)}`) && `📈 Average – ${best('average', (v) => `Ø ${fmt1(v)}`)}`,
      best('c180', (v) => `${v}× 180`) && `💥 ${best('c180', (v) => `${v}× 180`)}`,
      best('bestCheckout', (v) => `Finish ${v}`) && `🏁 ${best('bestCheckout', (v) => `Finish ${v}`)}`,
      best('wins', (v) => pl(v, 'Sieg', 'Siege')) && `🥇 ${best('wins', (v) => pl(v, 'Sieg', 'Siege'))}`,
      best('darts', (v) => `${de(v)} Darts`) && `🎯 Fleißigste: ${best('darts', (v) => `${de(v)} Darts`)}`,
    ],
  };
}

/**
 * Jahresrückblick als Folge von Karten zum Durchtippen (rechts tippen = weiter, links = zurück, oder wischen).
 * Oben Spieler-Auswahl (ab 2 Spielern auch „Alle“), unten „📤 Als Bild teilen“.
 * Kann auch von der Startseite aus aufgerufen werden (z. B. im Dezember/Januar).
 */
export async function showYearRecap(year = new Date().getFullYear()) {
  const { rows, matches } = await realData();
  const list = yearRecap(rows, matches, year);
  let who = list.length ? list[0].playerId : null;
  let s;
  const box = h('div', { class: 'stack' });
  const draw = () => {
    const e = list.find((x) => x.playerId === who);
    const slides = who === '*' ? [yearBestSlide(list)] : e ? yearSlides(e, year) : [];
    const track = h('div', { class: 'yrtrack' }, slides.map((sl, i) => h('div', { class: `yrslide yr${i % 4}` },
      h('div', { class: 'yricon' }, sl.icon),
      h('div', { class: 'yrkicker' }, sl.kicker),
      h('div', { class: 'yrbig' }, sl.big),
      sl.sub ? h('div', { class: 'yrsub' }, sl.sub) : null,
      sl.lines.filter(Boolean).map((l) => h('div', { class: 'yrline' }, l)),
      sl.chips ? h('div', { class: 'yrchips' }, sl.chips.map((c) => h('span', {}, c))) : null)));
    const dots = h('div', { class: 'yrdots' }, slides.map((_, i) => h('span', { class: i === 0 ? 'on' : '' })));
    const go = (dir) => {
      // Folie selbst mitzählen: schnelles Tippen während der Animation springt sonst nur eine Folie weiter
      cur = Math.max(0, Math.min(slides.length - 1, cur + dir));
      tapAt = Date.now();
      track.scrollTo({ left: cur * (track.clientWidth || 1), behavior: 'smooth' });
    };
    let cur = 0;
    let tapAt = 0;
    // Antippen: rechte Hälfte weiter, linke zurück (wie bei Stories)
    track.addEventListener('click', (ev) => { const r = track.getBoundingClientRect(); go(ev.clientX - r.left > r.width / 2 ? 1 : -1); });
    track.addEventListener('scroll', () => {
      const i = Math.round(track.scrollLeft / (track.clientWidth || 1));
      if (Date.now() - tapAt > 700) cur = i; // gewischt
      [...dots.children].forEach((d, k) => d.classList.toggle('on', k === i));
    }, { passive: true });
    box.replaceChildren(
      h('div', { class: 'sheethead' }, h('h2', {}, `🎆 Dartjahr ${year}`), h('button', { class: 'iconbtn', 'aria-label': 'Schließen', onclick: () => s.close() }, '✕')),
      list.length > 1 ? h('div', { class: 'chips' }, [...list.map((x) => [x.playerId, x.name]), ['*', '🏆 Alle']].map(([id, n]) => h('button', {
        class: `chip ${who === id ? 'on' : ''}`, onclick: () => { who = id; draw(); },
      }, n))) : null,
      slides.length ? [track, dots, h('div', { class: 'small dim', style: { textAlign: 'center' } }, 'Tippen oder wischen zum Weiterblättern')]
        : h('p', { class: 'dim' }, `${year} wurde noch nichts gespielt.`),
      slides.length ? h('button', {
        class: 'btn primary',
        onclick: async () => {
          const sections = who === '*'
            ? [{ title: '🏆 Die Besten des Jahres', lines: yearBestSlide(list).lines.filter(Boolean) }]
            : [{ title: `${e.rankTo.icon} ${e.name}`, lines: yearShareLines(e) }];
          const r = await shareCard(`Dartjahr ${year}`, who === '*' ? `${list.length} Spieler` : `${pl(e.playDays, 'Spieltag', 'Spieltage')} · ${de(e.darts)} Darts`, sections, `madhouse-dartjahr-${year}.png`);
          if (r === 'downloaded') toast('Bild gespeichert');
        },
      }, '📤 Als Bild teilen') : null,
      h('button', { class: 'btn ghost', onclick: () => s.close() }, 'Schließen'));
  };
  draw();
  s = sheet(box);
}

export { MONTHS };
