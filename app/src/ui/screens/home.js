import { h, confirmDialog, sheet, toast } from '../dom.js';
import { BRAND, APP_VERSION } from '../../config.js';
import { lsGet, lsSet, dbGetAll } from '../../core/storage.js';
import { derive, throwRows } from '../../game/match.js';
import { playerStats } from '../../stats/stats.js';
import { isBotId } from '../../game/bot.js';
import { isTraining } from '../../rules/index.js';
import { GameSession } from '../../game/session.js';
import { showWhatsNewOnce } from '../../changelog.js';
import { getPlayers, getSettings, updateSettings, ownerId, displayName } from '../../core/settings.js';
import { milestones, playerRank } from '../../stats/stats.js';
import { weeklyChallenges, weekStatus, dayStatus, crownHolder, nearGoals, shieldedStreaks, shieldNote } from '../../stats/progress.js';

/** Serien für die Startseite: days/weeks wie bisher, dazu ss (Joker-Stand). */
const streakPart = (ss) => ({ days: ss.day, weeks: ss.week, ss });
import { showEveningRecap, showYearRecap } from '../recapSheet.js';
import { recapYears } from '../../stats/yearRecap.js';
import { liveServer, takeEndedNotice, setCloudCode, setMyBoard, liveActive } from '../../core/live.js';
import { showCode } from '../../core/cloud.js';
import { factOfDay, randomFact } from '../../data/dartwissen.js';

export function render(root, params, nav) {
  const active = lsGet('activeMatch', null);
  let resume = null;
  if (active && active.status === 'running') {
    let info = '';
    try {
      const st = derive(active);
      const label = st.mode.id === 'x01' ? '' : ` · ${st.mode.label}`;
      info = active.players.length === 1
        ? `${active.playerNames[0]} · ${st.mode.describe(active.options)}`
        : active.players.length === 2
          ? `${active.playerNames[0]} ${st.scores[0]} : ${st.scores[1]} ${active.playerNames[1]}${label}`
          : `${active.playerNames.map((n, i) => `${n} ${st.scores[i]}`).join(' · ')}${label}`;
    } catch { info = 'Spiel unterbrochen'; }
    resume = h('div', { class: 'card resume stack' },
      h('div', { class: 'dim' }, active.players.length === 1 ? 'Laufendes Training' : 'Laufendes Spiel'),
      h('div', { style: { fontSize: '20px', fontWeight: 700 } }, info),
      h('div', { class: 'row' },
        h('button', { class: 'btn primary', onclick: () => nav.go('game', { match: active }) }, 'Weiterspielen'),
        h('button', {
          class: 'btn ghost',
          onclick: async () => {
            if (await confirmDialog('Spiel abbrechen?', 'Das Spiel wird als abgebrochen gespeichert und taucht nicht in der Match-Statistik auf.', { ok: 'Abbrechen', cancel: 'Zurück', danger: true })) {
              await new GameSession(active).abort();
              lsSet('activeMatch', null);
              nav.go('home');
            }
          },
        }, 'Beenden'),
      ),
    );
  }
  // Abendbilanz: wird nachgeladen und erscheint nur, wenn heute schon gespielt wurde
  // Live-Turnier: nur sichtbar, wenn die App über den Turnier-Server auf dem PC geöffnet wurde
  const liveCard = h('div', { class: 'card stack livecard hidden' },
    h('b', {}, '🏟️ Live-Turnier'),
    h('div', { class: 'small dim livenote' }, 'Diese App läuft über den Turnier-Server auf dem PC.'),
    h('div', { class: 'grid2' },
      h('button', { class: 'btn primary', onclick: () => nav.go('board') }, '🎯 Board-Handy'),
      h('button', { class: 'btn', onclick: () => nav.go('live') }, '📺 Turnierleitung')));
  liveServer().then((i) => {
    const ended = takeEndedNotice();
    if (ended) toast(`Das Online-Turnier ${showCode(ended)} wurde beendet.`);
    if (!liveActive(i)) return; // nur wenn wirklich ein Turnier live ist
    liveCard.classList.remove('hidden');
    if (i.cloud) {
      liveCard.querySelector('.livenote').textContent = 'Du bist mit einem Online-Turnier verbunden (Code ' + showCode(i.code) + ').';
      liveCard.appendChild(h('button', { class: 'btn ghost', onclick: () => { setCloudCode(null); setMyBoard(null); nav.go('home'); } }, '🌐 Turnier verlassen'));
    }
  });
  const tonight = h('div', { class: 'card tonight hidden', onclick: () => showEveningRecap() });
  // Jahresrückblick: vom 1. Dezember bis 31. Januar ein Knopf auf der Startseite (im Januar fürs Vorjahr), nur wenn es Spiele aus dem Jahr gibt
  const yearBtn = h('button', { class: 'btn hidden' });
  const nowD = new Date();
  if (nowD.getMonth() === 11 || nowD.getMonth() === 0) {
    const year = nowD.getMonth() === 0 ? nowD.getFullYear() - 1 : nowD.getFullYear();
    dbGetAll('matches').then((all) => {
      if (!recapYears(all).includes(year)) return;
      yearBtn.textContent = `🎆 Dein Dartjahr ${year} ansehen`;
      yearBtn.onclick = () => showYearRecap(year);
      yearBtn.classList.remove('hidden');
    }).catch(() => {});
  }
  // Fortschritt: Wochenaufgaben, Ränge, Serien, „Fast geschafft“ (wird nachgeladen)
  const progress = h('div', { class: 'homeprogress hidden' });
  progressCard(nav).then((parts) => { if (parts) { progress.replaceChildren(...parts); progress.classList.remove('hidden'); } }).catch((e) => console.warn(e));
  eveningSummary().then((parts) => { if (parts) { tonight.replaceChildren(...parts); tonight.classList.remove('hidden'); } }).catch(() => {});
  // „Wusstest du?“ als Kreidetafel: ein Fakt pro Tag (Wechsel 5 Uhr), 🎲 = anderer Fakt, Tipp öffnet das Handbuch beim Fakt
  const factPos = getSettings().homeFact || 'bottom';
  const fact = factPos === 'off' ? null : factCardHome(nav);
  root.appendChild(h('div', { class: 'home' },
    h('div', { class: 'hero' }, h('span', { class: 'logo', html: BRAND.logoSvg }), h('h1', {}, BRAND.name)),
    resume,
    liveCard,
    factPos === 'top' ? fact : null,
    h('button', { class: 'btn primary', style: { minHeight: '64px', fontSize: '22px' }, onclick: () => nav.go('setup') }, 'Neues Spiel'),
    h('div', { class: 'grid2', style: { gap: '10px' } },
      h('button', { class: 'btn', style: { minHeight: '60px', fontSize: '20px' }, onclick: () => nav.go('training') }, '🎯 Training'),
      h('button', { class: 'btn', style: { minHeight: '60px', fontSize: '20px' }, onclick: () => nav.go('tournament') }, '🏆 Turnier')),
    // Rekorde und Meilensteine: eigene große Knöpfe (nicht mehr in der Statistik)
    h('div', { class: 'grid2', style: { gap: '10px' } },
      h('button', { class: 'btn bigtile', onclick: () => nav.go('records') }, h('span', { class: 'tileicon' }, '🏅'), 'Rekorde'),
      h('button', { class: 'btn bigtile', onclick: () => nav.go('milestones') }, h('span', { class: 'tileicon' }, '🎖️'), 'Meilensteine')),
    tonight,
    yearBtn,
    progress,
    // Spieler, Kamera kalibrieren und Anleitung liegen jetzt im Menü der Einstellungen
    h('div', { class: 'grid2', style: { gap: '10px' } },
      h('button', { class: 'btn', onclick: () => nav.go('stats') }, '📊 Statistik'),
      h('button', { class: 'btn', onclick: () => nav.go('settings') }, '⚙️ Einstellungen')),
    factPos === 'bottom' ? fact : null,
    h('p', { class: 'dim', style: { textAlign: 'center', fontSize: '13px', marginTop: '20px' } }, `${BRAND.name} ${APP_VERSION} · Daten bleiben auf diesem Gerät`),
  ));
  showWhatsNewOnce(); // nach einem Update: Checkliste „Neu in dieser Version“
}

/** Kreidetafel „💡 Wusstest du?“ für die Startseite – unten zwei Magnete: „Clip gucken“ (falls es einen gibt) und „Mehr lesen“. */
function factCardHome(nav) {
  let f = factOfDay();
  const open = () => nav.go('dartwissen', { focus: f.id, back: 'home' });
  const title = h('h3', {});
  const text = h('p', {});
  const magnets = h('div', { class: 'magnets' });
  const fill = () => {
    title.textContent = f.title;
    text.textContent = f.short || f.text; // Tafel: Kurzfassung, der volle Text steht im Handbuch
    magnets.replaceChildren(
      f.clip ? h('a', { class: 'magnet red', href: f.clip, target: '_blank', rel: 'noopener noreferrer', onclick: (e) => e.stopPropagation() }, '▶ Clip gucken') : null,
      h('button', { class: 'magnet blue', onclick: (e) => { e.stopPropagation(); open(); } }, '📖 Mehr lesen'));
  };
  fill();
  return h('div', { class: 'chalkcard', role: 'button', tabindex: '0', onclick: open },
    h('div', { class: 'chalkhead' },
      h('span', { class: 'chalklabel' }, '💡 Wusstest du?'),
      h('button', { class: 'chalkdice', title: 'Anderer Fakt', onclick: (e) => { e.stopPropagation(); f = randomFact(f.id); fill(); } }, '🎲')),
    title, text, magnets);
}

/**
 * Bilanz des Abends: beendete Matches gegen echte Spieler seit 5 Uhr früh
 * (Spiele nach Mitternacht zählen so noch zum Vorabend). null = heute noch nichts gespielt.
 */
async function eveningSummary() {
  const now = new Date();
  const start = new Date(now);
  start.setHours(5, 0, 0, 0);
  if (now < start) start.setDate(start.getDate() - 1);
  const all = await dbGetAll('matches');
  const today = all.filter((m) => m.status === 'finished' && m.createdAt >= start.getTime()
    && !isTraining(m.mode) && m.players.length > 1 && !m.players.some(isBotId));
  if (!today.length) return null;

  // Duelle zu zweit: je Paar die Siege („Kevin 4 : 2 Anna“)
  const duels = new Map();
  const multi = new Map(); // Spiele mit 3+ Spielern: Siege je Name
  for (const m of today) {
    const winner = m.players[m.winner];
    if (m.players.length === 2) {
      const order = [0, 1].sort((a, b) => m.playerNames[a].localeCompare(m.playerNames[b]));
      const key = order.map((i) => m.players[i]).join('|');
      const d = duels.get(key) || { names: order.map((i) => m.playerNames[i]), ids: order.map((i) => m.players[i]), wins: [0, 0] };
      d.wins[d.ids.indexOf(winner)]++;
      duels.set(key, d);
    } else {
      const name = m.playerNames[m.winner];
      multi.set(name, (multi.get(name) || 0) + 1);
    }
  }
  // X01-Average des Abends je Spieler
  const names = new Map();
  const rows = [];
  for (const m of today) {
    m.players.forEach((id, i) => names.set(id, m.playerNames[i]));
    if (m.mode === 'x01') rows.push(...throwRows(m));
  }
  const avgs = [...names.entries()]
    .map(([id, name]) => ({ name, s: playerStats(rows.filter((r) => r.playerId === id)) }))
    .filter((e) => e.s.darts)
    .sort((a, b) => b.s.average - a.s.average);

  return [
    h('div', { class: 'tonighthead' }, h('b', {}, '🌙 Heute'), h('span', { class: 'dim' }, `${today.length} ${today.length === 1 ? 'Spiel' : 'Spiele'} ›`)),
    ...[...duels.values()].map((d) => h('div', { class: 'duel num' },
      h('span', {}, d.names[0]), h('b', {}, `${d.wins[0]} : ${d.wins[1]}`), h('span', {}, d.names[1]))),
    multi.size ? h('div', { class: 'dim small' }, `Mehrspieler-Siege: ${[...multi.entries()].map(([n, w]) => `${n} ${w}`).join(' · ')}`) : null,
    avgs.length ? h('div', { class: 'dim small' }, `Ø heute (X01): ${avgs.map((e) => `${e.name} ${e.s.average.toFixed(1)}`).join(' · ')}`) : null,
  ];
}

/**
 * Fortschritt auf der Startseite, in zwei ruhigen Karten:
 *  - Wochenaufgaben: die drei Aufgaben (für alle gleich) und wer wie viele geschafft hat
 *  - Fortschritt: je Spieler Rang-Abzeichen, Balken zum nächsten Rang, Serie und nächstes Ziel
 */
async function progressCard(nav) {
  const s = getSettings();
  if (s.homeShowWeek === false && s.homeShowProgress === false) return null;
  const [rows, matches] = await Promise.all([dbGetAll('throws'), dbGetAll('matches')]);
  const finishedAll = matches.filter((m) => m.status === 'finished');
  const real = finishedAll.filter((m) => !m.players.some(isBotId));
  if (!real.length) return null;
  const ids = new Set(real.map((m) => m.id));
  const usable = rows.filter((r) => ids.has(r.matchId));
  const crown = crownHolder(usable, real);
  const people = getPlayers().filter((p) => real.some((m) => m.players.includes(p.id)));
  if (!people.length) return null;

  // Wem gehört dieses Handy? Dann zeigt die Startseite nur diesen Spieler (andere auf Wunsch).
  const owner = ownerId();
  const showAll = !owner || s.homeAllPlayers === true;
  const visible = showAll ? people : people.filter((p) => p.id === owner);
  const others = people.length - visible.length;
  const data = visible.map((p) => {
    const ms = milestones(usable, real, p.id);
    return { p, ms, rk: playerRank(ms), wk: weekStatus(usable, real, p.id), dy: dayStatus(usable, real, p.id), goal: nearGoals(ms, 1)[0], ...streakPart(shieldedStreaks({ rows: usable, matches: real, dayMatches: finishedAll, weekMatches: real, playerId: p.id })) };
  });
  const redraw = () => nav.go('home');
  const collapsed = s.homeCollapsed || {};
  const toggleCollapse = (key) => { updateSettings({ homeCollapsed: { ...collapsed, [key]: !collapsed[key] } }); redraw(); };
  // Kartenkopf: Tipp klappt die Karte ein und aus. summary = Kurzfassung im eingeklappten Zustand.
  const head = (key, title, right, summary) => h('button', { class: 'cardhead', onclick: () => toggleCollapse(key), 'aria-expanded': String(!collapsed[key]) },
    h('span', { class: 'cardtitle' }, title),
    h('span', { class: 'cardright' }, collapsed[key] ? h('span', { class: 'dim small' }, summary) : right, h('span', { class: `fold ${collapsed[key] ? '' : 'open'}` }, '›')));
  const footer = () => {
    if (!owner) {
      return h('button', { class: 'linkbtn', onclick: () => pickOwner(people, redraw) }, 'Wem gehört dieses Handy? Dann siehst du hier nur dich.');
    }
    return others || s.homeAllPlayers
      ? h('button', { class: 'linkbtn', onclick: () => { updateSettings({ homeAllPlayers: !s.homeAllPlayers }); redraw(); } },
        s.homeAllPlayers ? 'Nur mich zeigen' : `Alle Spieler zeigen (${people.length})`)
      : null;
  };
  const cards = [];

  // Karte 1: Wochenaufgaben
  if (s.homeShowWeek !== false && data.length) {
    const tasks = weeklyChallenges();
    const daysLeft = Math.max(1, Math.ceil((data[0].wk.end - Date.now()) / 86400000));
    const dots = (wk) => h('span', { class: 'dots' }, wk.items.map((i) => h('i', { class: i.done ? 'on' : '' })));
    const mine = data.find((d) => d.p.id === owner) || data[0];
    const summary = `Heute ${mine.dy.done}/3 · Woche ${mine.wk.done}/3`;
    cards.push(h('div', { class: `card homecard ${collapsed.week ? 'folded' : ''}` },
      head('week', 'Aufgaben', h('span', { class: 'dim small' }, `Woche: noch ${daysLeft} ${daysLeft === 1 ? 'Tag' : 'Tage'}`), summary),
      collapsed.week ? null : [
        // Tagesaufgaben: leichter, jeden Spieltag neu (Stand: dein Spieler bzw. der erste)
        h('div', { class: 'tasksub' }, h('span', {}, '☀️ Heute'), h('span', { class: mine.dy.perfect ? 'accent' : '' }, mine.dy.perfect ? '🌟 perfekter Tag' : `${mine.dy.done} / 3`)),
        h('ol', { class: 'tasklist' }, mine.dy.items.map((it) => h('li', { class: it.done ? 'done' : '' },
          h('span', { class: 'tasktext' }, it.text),
          h('span', { class: 'taskstate' }, it.done ? 'geschafft' : `${it.cur} / ${it.goal}`)))),
        h('div', { class: 'tasksub' }, h('span', {}, '🗓️ Diese Woche'), h('span', { class: mine.wk.medal ? 'accent' : '' }, mine.wk.medal ? '🏅 Medaille' : `${mine.wk.done} / 3`)),
        // Jede Aufgabe mit eigenem Stand (dein Spieler bzw. der erste): „1 / 2“ oder „geschafft“
        h('ol', { class: 'tasklist' }, tasks.map((t, i) => {
          const it = mine.wk.items[i];
          return h('li', { class: it.done ? 'done' : '' },
            h('span', { class: 'tasktext' }, t.text),
            h('span', { class: 'taskstate' }, it.done ? 'geschafft' : `${it.cur.toLocaleString('de-DE')} / ${it.goal.toLocaleString('de-DE')}`));
        })),
        data.length > 1 ? h('div', { class: 'dim small', style: { marginTop: '-4px' } }, `Haken und Stand: ${mine.p.name}`) : null,
        data.length > 1
          ? h('div', { class: 'weekplayers' }, data.map(({ p, wk }) => h('span', { class: `wchip ${wk.medal ? 'medal' : ''}` }, p.name, dots(wk))))
          : h('div', { class: 'weekplayers' }, h('span', { class: `wchip ${mine.wk.medal ? 'medal' : ''}` }, mine.wk.medal ? 'Wochen-Medaille geholt' : `${mine.wk.done} von 3 erledigt`, dots(mine.wk))),
        h('div', { class: 'dim small' }, 'Alle drei der Woche = Wochen-Medaille, alle drei des Tages = perfekter Tag. Beides bringt Meilensteine. Neue Tagesaufgaben ab 5 Uhr, neue Wochenaufgaben jeden Montag.'),
      ]));
  }

  // Karte 2: Fortschritt je Spieler
  if (s.homeShowProgress !== false && data.length) {
    const rowsEl = data.map(({ p, rk, weeks, days, goal, ss }) => {
      const span = rk.next ? rk.next.min - rk.rank.min : 1;
      const pct = rk.next ? Math.min(100, Math.round(((rk.points - rk.rank.min) / span) * 100)) : 100;
      // Was zum nächsten Rang fehlt, ohne Emoji: „158 P. bis Weltranglisten-Spieler“
      const need = rk.next
        ? `${[rk.next.min > rk.points ? `${(rk.next.min - rk.points).toLocaleString('de-DE')} P.` : null, rk.next.elite > rk.elite ? `${rk.next.elite - rk.elite} Elite` : null].filter(Boolean).join(' + ')} bis ${rk.next.title}`
        : 'Höchster Rang erreicht';
      const atRisk = days.current && !days.playedToday && !days.pending;
      const note = ss.on ? shieldNote(ss) : null;
      const serie = days.current ? `${days.current} ${days.current === 1 ? 'Tag' : 'Tage'}` : weeks.current ? `${weeks.current} ${weeks.current === 1 ? 'Woche' : 'Wochen'}` : null;
      return h('div', { class: 'prow', onclick: () => nav.go('milestones', { player: p.id }) },
        h('div', { class: 'badge sm', style: `--rc: ${rk.rank.color}` }, rk.rank.icon),
        h('div', { class: 'prowmain' },
          h('div', { class: 'prowtop' },
            h('div', { class: 'prowname' },
              h('b', {}, p.name, crown && crown.playerId === p.id ? h('span', { class: 'crown', title: 'Abend-Krone' }, ' 👑') : null),
              h('span', { class: 'prowrank', style: `color: ${rk.rank.color}` }, rk.rank.title)),
            h('span', { class: 'prowpills' },
              serie ? h('span', { class: 'pill', title: 'Tage bzw. Wochen in Folge gespielt' }, `Serie ${serie}`) : null,
              ss.on ? h('span', { class: 'pill joker', title: 'Serien-Schutz: Joker auf Vorrat (je Wochen-Medaille einer)' }, `🧊 ${ss.jokers}`) : null)),
          h('div', { class: 'rankbar' }, h('div', { style: { width: `${pct}%`, background: rk.rank.color } })),
          h('div', { class: 'prowmeta' }, need),
          goal ? h('div', { class: 'prowgoal' }, h('span', { class: 'dim' }, 'Nächstes Ziel '), `${goal.title} · noch ${goal.left.toLocaleString('de-DE')}`) : null,
          note ? h('div', { class: 'prowjoker' }, note) : null,
          atRisk ? h('div', { class: 'prowwarn' }, ss.on && ss.jokers ? 'Heute noch spielen – sonst springt ein Joker ein' : 'Heute noch spielen, damit die Serie hält') : null,
        ),
        h('span', { class: 'chev' }, '›'),
      );
    });
    const mine = data.find((d) => d.p.id === owner) || data[0];
    cards.push(h('div', { class: `card homecard ${collapsed.prog ? 'folded' : ''}` },
      head('prog', 'Fortschritt', crown ? h('span', { class: 'dim small' }, `Abend-Krone: ${crown.name}`) : null, `${mine.rk.rank.title} · ${mine.rk.points.toLocaleString('de-DE')} P.`),
      collapsed.prog ? null : [rowsEl, footer()]));
  }
  return cards.length ? cards : null;
}

/** Fenster: Wem gehört dieses Handy? Speichert die Auswahl in den Einstellungen. */
function pickOwner(people, done) {
  let s;
  s = sheet(h('div', { class: 'stack' },
    h('div', { class: 'sheethead' }, h('h2', {}, 'Wem gehört dieses Handy?'), h('button', { class: 'iconbtn', 'aria-label': 'Schließen', onclick: () => s.close() }, '✕')),
    h('p', { class: 'dim', style: { margin: 0 } }, 'Die Startseite zeigt dann nur deinen Fortschritt, Statistik und Training starten mit dir. Ändern geht jederzeit unter Einstellungen.'),
    people.map((p) => h('button', { class: 'btn', onclick: () => { updateSettings({ ownerId: p.id }); s.close(); done(); } }, displayName(p))),
  ));
}
