// Spielbildschirm: großer Spielstand, aktuelle Aufnahme, Eingabe/Korrektur, Kamera.
import { h, banner, toast, sheet, confirmDialog } from '../dom.js';
import { createMatch, throwRows, derive } from '../../game/match.js';
import { GameSession } from '../../game/session.js';
import { hitLabel, allHits, dartScore } from '../../core/board.js';
import { checkoutPath, checkoutPaths, turnPlan, possibleDoubles, doubleDartRange, bustDoubleDarts, doubleSequences } from '../../rules/checkout.js';
import { boardSvg, hitFromSvgEvent } from '../boardSvg.js';
import { keepAwake } from '../../core/wakelock.js';
import { getSettings, updateSettings, isGuestId, getPlayers } from '../../core/settings.js';
import { say, sayIntro, introBusy, stopIntro, unlock, announceUpNext, announceEvent, unlockedQuips, resetQuipMemory, QUIP_RATES, TAUNT_LEVELS, t as speechText, SPEECH_LANGS, voiceLangOf, dartText } from '../../audio/speech.js';
import { standFrom } from '../../audio/quipPacks.js';
import { INTRO_MODES, introWanted, introLevel, introText, introSeen, rememberIntro, pairKey, nickFor } from '../../audio/intro.js';
import { shareCard } from '../shareCard.js';
import { lsGet, lsSet, dbGetAll } from '../../core/storage.js';
import { playerStats, cricketStats, trainingRecords, trainingKey, matchPlaces, globalMatchPlaces, milestones, playerRank, rankIndex, MEDALS, RANKS } from '../../stats/stats.js';
import { CRICKET_NUMBERS } from '../../rules/cricket.js';
import { getMode } from '../../rules/index.js';
import { isBotId, botLevel, botThrow } from '../../game/bot.js';
import { showMatchDetail } from '../matchDetail.js';
import { rivalries, duelFacts, weekStatus, crownHolder, showcaseIcons, playDayStart, nearGoals, goalText } from '../../stats/progress.js';
import { milestoneToast, rankUpScreen } from '../celebrate.js';
import { planEndBlock } from '../trainingPlanView.js';
import { startHeartbeat, leaveBoard, liveState, isKicked, deviceId } from '../../core/live.js';

/** Checkout-Kürzel („T20“, „D10“, „BULL“, „13“) als Ansagetext. */
const dartWord = (x) => (x === 'BULL' ? dartText({ segment: 25, multiplier: 2 }) : dartText({ segment: +x.replace(/^[TD]/, ''), multiplier: x[0] === 'T' ? 3 : x[0] === 'D' ? 2 : 1 }));

// Summen, die mit 1 bzw. 2 Darts möglich sind (für den Zwischenstand bei der Summen-Eingabe)
const ONE_DART = new Set(allHits().map(dartScore));
const TWO_DARTS = new Set([...ONE_DART].flatMap((a) => [...ONE_DART].map((b) => a + b)));

export function render(root, params, nav) {
  const match = params.match || createMatch(params.setup);
  if (!params.match && params.finishDart) match.finishDart = true; // Summe: im Finish pro Dart (gilt für dieses Spiel)
  const session = new GameSession(match);
  let useCamera = params.camera ?? (match.camera || false);
  session.match.camera = useCamera;
  if (params.tournament) session.match.tournament = params.tournament; // Turnier-Match (core/tournament.js)
  if (params.liveBoard) session.match.liveBoard = params.liveBoard;    // Live-Turnier: an welchem Board (core/live.js)
  if (session.match.liveBoard) startHeartbeat();                       // Board-Handy meldet sich weiter bei der Turnierleitung
  const mode = session.state.mode;
  const training = mode.kind === 'training';
  const cricket = mode.id === 'cricket';
  const party = !!mode.panel;                        // Halve-It, Killer: eigene Anzeige je Spieler
  const playerCount = session.match.players.length;
  const isBot = (i) => isBotId(session.match.players[i]);
  const botTurn = () => !session.state.finished && isBot(session.state.current);
  let botTimer = null;
  const supportsTotal = !!mode.isPossibleTotal;      // Summen-Eingabe nur bei X01
  let selected = null;       // { turnIndex, dartIndex } zum Korrigieren
  let mult = 1;              // Eingabe-Multiplikator
  // Eingabeart wird beim Spielstart festgelegt und ist im Spiel fest.
  // Einzige Ausnahme: Kamera fällt aus -> Wechsel auf Handeingabe (siehe switchToManual).
  let inputMode = params.inputMode || match.inputMode || getSettings().inputMode || 'total'; // 'dart' | 'board' | 'total'
  if (inputMode === 'total' && !supportsTotal) inputMode = 'dart';
  session.match.inputMode = inputMode;
  let baseInput = inputMode; // gewählte Eingabe; inputMode kann im Finish vorübergehend „Pro Dart“ sein (autoFinishInput)
  let typed = '';                                    // Summen-Eingabe
  let padOpen = !useCamera;  // Mit Kamera ist das Zahlenfeld eingeklappt
  let cam = null;            // Kamera-Steuerung (Stufe 3)
  let disposed = false;
  let statsCache = {};
  let crownId = null;        // Abend-Krone (bester Average am letzten Spieltag)
  // Einlauf-Ansage (audio/intro.js): nur einmal, ganz am Anfang eines neu gestarteten Spiels mit 2 bis 4 Spielern –
  // nicht im Training, nicht beim Weiterspielen (params.match) und nicht am Board-Handy im Live-Turnier
  // (dort ruft die Turnierleitung auf). introOpen: der Einlauf steht noch aus (Rang und Krone werden erst geladen).
  const INTRO_WAIT_MS = 1500; // kommt der Stand später, entfällt der Einlauf – er soll nie in die erste Aufnahme platzen
  const introT0 = Date.now();
  let introOpen = introWanted({ resumed: !!params.match, training, players: playerCount, liveBoard: !!session.match.liveBoard, turns: session.match.turns.length });
  if (introOpen) setTimeout(() => { introOpen = false; }, INTRO_WAIT_MS);
  /** Noch nichts geworfen und nichts eingetippt? */
  const untouched = () => session.match.turns.length === 0 && !session.state.turnDarts.length && !typed;
  // Name mit Krone und Abzeichen-Vitrine („👑 Kevin 🚀🐟“)
  const nameLabel = (i) => {
    const id = session.match.players[i];
    const icons = isBotId(id) ? '' : showcaseIcons(id);
    return `${id === crownId ? '👑 ' : ''}${session.match.playerNames[i]}${icons ? ` ${icons}` : ''}`;
  };

  keepAwake(true);

  // ---------- Aufbau ----------
  const infoEl = h('div', { class: 'info num' });
  const panels = session.match.players.map(() => {
    const name = h('div', { class: 'pname' });
    const score = h('div', { class: 'score num' });
    const sets = h('span');
    const legs = h('span');
    const avg = h('div', { class: 'avg num' });
    const meta = h('div', { class: 'meta num' }); // Runden und Darts im aktuellen Leg
    const last = h('div', { class: 'lastturn num' }); // letzte eigene Aufnahme im Leg
    const el = h('div', { class: training ? 'pp solo' : 'pp' }, name, score, h('div', { class: 'sl num' }, sets, legs), last, meta, avg);
    return { el, name, score, sets, legs, avg, meta, last };
  });
  // Cricket: Tabelle der Marks. Zu zweit: Spieler 1 | Zahl | Spieler 2.
  // Ab 3 Spielern: Zahl | Spieler 1 | Spieler 2 | … (mit Namenskopf, Reihenfolge wie die Spielerfelder).
  const wideCricket = cricket && playerCount > 2;
  const cricketCols = wideCricket ? { gridTemplateColumns: `1.2fr repeat(${playerCount}, 1fr)` } : null;
  const cricketRows = cricket ? CRICKET_NUMBERS.map((n) => {
    const marks = session.match.players.map(() => h('div', { class: 'cm' }));
    const num = h('button', { class: 'cn num', onclick: () => tapCricket(n) }, n === 25 ? 'Bull' : n);
    const cells = wideCricket ? [num, ...marks] : [marks[0], num, marks[1]];
    return { n, el: h('div', { class: 'crow', style: cricketCols }, cells), marks };
  }) : [];
  const cricketHead = wideCricket ? h('div', { class: 'crow chead', style: cricketCols }, h('div', {}), session.match.playerNames.map((nm) => h('div', {}, nm))) : null;
  const cricketEl = cricket ? h('div', { class: wideCricket ? 'cricket wide' : 'cricket' }, cricketHead, cricketRows.map((r) => r.el)) : null;
  const slots = [0, 1, 2].map((i) => h('button', { class: 'slot num', onclick: () => selectSlot(i) }));
  const sumSlot = h('div', { class: 'slot sum num' });
  const hintEl = h('div', { class: 'hint num' });
  const statusEl = h('div', { class: 'status' });
  const alertEl = h('div', { class: 'alert hidden' });
  const camPanel = h('div', { class: 'campanel' });
  const padEl = h('div', { class: 'pad' });
  const nextBtn = h('button', { class: 'btn primary next', onclick: () => doNext('manual') }, 'WEITER');
  // Anwurf wechseln (z. B. nach dem Ausbullen): Der große Knopf heißt vor dem ersten Dart „⇄ ANWURF WECHSELN“.
  // Einmal gedrückt, wird er zum normalen NO-SCORE-Knopf. Wer mit No Score beginnt, tippt 0 ein.
  let starterSwitched = false;
  const canSwitchStarter = () => {
    const m = session.match;
    return !starterSwitched && !training && m.players.length >= 2 && m.turns.length === 0 && !session.state.turnDarts.length && !typed && !m.players.some(isBotId);
  };

  const actions = h('div', { class: 'actions' },
    h('button', { class: 'btn', onclick: () => undo('dart') }, '↶ Dart'),
    h('button', { class: 'btn', onclick: () => undo('turn') }, '↶ Aufn.'),
    nextBtn,
  );

  /** Anwurf an den nächsten Spieler geben (vor dem ersten Dart). Im Live-Turnier geht die Änderung an den PC. */
  function switchStarter() {
    const m = session.match;
    if (m.turns.length || m.players.length < 2) return;
    unlock();
    introOpen = false; stopIntro();
    starterSwitched = true;
    m.firstStarter = (m.firstStarter + 1) % m.players.length;
    m.updatedAt = Date.now();
    session.set(m, 'starter', {});
    session.persist().catch(() => {});
    const name = m.playerNames[m.firstStarter];
    banner(`${name} wirft an`, 1500);
    say(speechText().next(name), { interrupt: true });
  }
  // Hochformat: Kamera oben, Eingabe darunter, Knöpfe unten. Querformat: Knöpfe links unter dem Spielstand.
  // Ruhe-Modus oben rechts: alle Ansagen mit einem Tipp aus und wieder an
  const quietBtn = h('button', { class: 'iconbtn', 'aria-label': 'Ansagen an/aus', onclick: () => {
    const q = !getSettings().quiet;
    updateSettings({ quiet: q });
    if (q) { introOpen = false; stopIntro(); }
    if (q && window.speechSynthesis) window.speechSynthesis.cancel();
    quietBtn.textContent = q ? '🔇' : '🔊';
    toast(q ? '🔇 Ruhe – keine Ansagen' : '🔊 Ansagen wieder an', 1500);
  } }, getSettings().quiet ? '🔇' : '🔊');
  const landscape = window.matchMedia('(orientation: landscape) and (min-width: 640px)');
  const left = h('div', { class: 'left' },
    h('div', { class: training ? 'players solo' : playerCount > 2 ? `players many n${playerCount}` : 'players' }, panels.map((p) => p.el)),
    cricketEl,
    h('div', { class: 'turnrow' }, slots, sumSlot),
    hintEl,
  );
  const right = h('div', { class: 'right' }, alertEl, statusEl, camPanel, padEl);
  const placeActions = () => (landscape.matches ? left : right).appendChild(actions);
  placeActions();
  landscape.addEventListener?.('change', placeActions);
  const screen = h('div', { class: `game${cricket ? ' is-cricket' : ''}${training ? ' is-training' : ''}${party ? ' is-party' : ''}${useCamera ? ' is-cam' : ''}` },
    h('div', { class: 'bar' },
      h('button', { class: 'iconbtn', onclick: openMenu, 'aria-label': 'Menü' }, '☰'),
      infoEl,
      quietBtn,
    ),
    left, right,
  );
  root.appendChild(screen);

  // ---------- Eingabe ----------
  function selectSlot(i) {
    const st = session.state;
    let turnIndex = st.openTurnIndex;
    if (turnIndex < 0) {
      // Noch kein Dart in dieser Aufnahme: Slot 0 = neuer Dart
      selected = null;
      return;
    }
    if (i > st.turnDarts.length) { selected = null; draw(); return; }
    if (selected && selected.turnIndex === turnIndex && selected.dartIndex === i) selected = null;
    else selected = { turnIndex, dartIndex: i };
    if (selected && useCamera) {
      if (!padOpen) { padOpen = true; drawPad(); showPad(); }
      toast('Richtiges Feld antippen: im Kamerabild, auf der Scheibe oder im Zahlenfeld.');
    }
    draw();
  }

  function enter(hit, source = 'manual', extra = {}) {
    unlock();
    introOpen = false; stopIntro(); // der erste Dart bricht den Einlauf ab
    const st = session.state;
    if (st.finished) return;
    if (botTurn()) { toast('Der Computer ist dran.'); return; }
    if (selected && selected.dartIndex < st.turnDarts.length) {
      const old = st.turnDarts[selected.dartIndex];
      if (old && old.source === 'camera' && cam && getSettings().saveCorrectionImages) {
        extra = { ...extra, imageId: cam.saveCorrectionImage(old, hit) };
      }
      const sel = selected;
      selected = null;
      session.correct(sel.turnIndex, sel.dartIndex, hit, extra);
    } else {
      selected = null;
      if (!session.addDart(hit, source, extra)) toast('Aufnahme ist voll – „Weiter“ oder einen Dart antippen zum Korrigieren.');
    }
    mult = 1;
    drawPad();
  }

  /** Mit Kamera ist die Seite länger als der Bildschirm: zu den Tasten scrollen, damit die untere Leiste keine verdeckt. */
  function showPad() {
    if (useCamera) window.scrollTo(0, document.documentElement.scrollHeight);
  }

  function drawPad() {
    padEl.replaceChildren();
    if (cricketEl) cricketEl.dataset.mult = mult; // Tabelle zeigt Double/Triple an
    if (!padOpen) {
      padEl.appendChild(h('button', { class: 'btn ghost', onclick: () => { padOpen = true; drawPad(); showPad(); } }, '⌨ Korrektur / Eingabe'));
      return;
    }
    if (useCamera) padEl.appendChild(h('button', { class: 'btn ghost', style: { minHeight: '40px', fontSize: '15px' }, onclick: () => { padOpen = false; selected = null; drawPad(); draw(); } }, 'Eingabe einklappen'));
    // Mit Kamera wird pro Dart korrigiert, sonst gilt die beim Start gewählte Eingabeart.
    const kind = useCamera ? 'dart' : inputMode;
    if (kind === 'total' && !selected) drawTotalPad();
    else if (kind === 'board') drawBoardPad();
    else drawDartPad();
  }

  const MISS_KEY = () => h('button', { class: 'key miss', onclick: () => enter({ segment: 0, multiplier: 0 }) }, '0 / Daneben');

  // Cricket: Tipp auf eine Zahl der Tabelle. Bull: einfach = 25, mit Double/Triple = Bullseye.
  function tapCricket(n) {
    if (n === 25) enter({ segment: 25, multiplier: mult > 1 ? 2 : 1 });
    else enter({ segment: n, multiplier: mult });
  }

  function drawBoardPad() {
    const wrap = h('div', { class: 'boardwrap', html: boardSvg() });
    const svg = wrap.firstChild;
    svg.addEventListener('click', (e) => enter(hitFromSvgEvent(svg, e).hit));
    padEl.append(wrap, MISS_KEY());
  }

  // Pro Dart: Double/Triple umschalten, dann Zahl. Cricket braucht nur 15–20 und Bull.
  function drawDartPad() {
    const mk = (m, label) => h('button', { class: `key mult${mult === m ? ' on' : ''}`, onclick: () => { mult = mult === m ? 1 : m; drawPad(); } }, label);
    const num = (n) => h('button', { class: 'key num', onclick: () => enter({ segment: n, multiplier: mult }) }, n);
    const bull = (m, label) => h('button', { class: 'key num', onclick: () => enter({ segment: 25, multiplier: m }) }, label);
    if (cricket) {
      // Zahlen werden direkt in der Marks-Tabelle angetippt; hier nur Double/Triple und Daneben
      padEl.append(h('div', { class: 'mults' }, mk(2, 'Double'), mk(3, 'Triple'), MISS_KEY()));
      return;
    }
    padEl.append(
      h('div', { class: 'mults two' }, mk(2, 'Double'), mk(3, 'Triple')),
      h('div', { class: 'keys' }, Array.from({ length: 20 }, (_, i) => num(i + 1))),
      h('div', { class: 'mults' }, MISS_KEY(), bull(1, '25'), bull(2, 'BULL')),
    );
  }

  // ---------- Summen-Eingabe ----------
  // Ziffernfeld in der Mitte, häufige Aufnahmen links und rechts daneben.
  // Übernommen wird mit dem großen Knopf unten (NO SCORE / WEITER 45 / CHECK 100).
  const QUICK_LEFT = [26, 41, 45, 60];
  const QUICK_RIGHT = [85, 100, 140, 180];
  function drawTotalPad() {
    const st = session.state;
    const rest = st.turnEval.startRemaining;
    const val = typed === '' ? null : parseInt(typed, 10);
    let info = 'Summe der Aufnahme eintippen';
    if (val != null) {
      const after = rest - val;
      if (!st.mode.isPossibleTotal(val)) info = `${val} ist mit 3 Darts nicht möglich`;
      else if (after === 0) info = 'Checkout!';
      else if (after < 0 || after === 1) info = 'Überworfen';
      else {
        const part = typedPartial(rest);
        info = part && part.dartsLeft < 3 ? `Rest danach: ${after} · noch ${part.dartsLeft} Dart${part.dartsLeft > 1 ? 's' : ''}` : part ? `Rest danach: ${after} · nächste Aufnahme` : `Rest danach: ${after}`;
      }
    }
    const display = h('div', { class: 'totaldisplay num' }, h('div', { class: 'tv' }, typed || '–'), h('div', { class: 'ti' }, info));
    const digit = (d) => h('button', { class: 'key num', onclick: () => { introOpen = false; stopIntro(); if (typed.length < 3) typed = (typed + d).replace(/^0+(?=\d)/, ''); drawPad(); draw(); } }, d);
    const quick = (q) => h('button', { class: 'key num quick', onclick: () => submitTotal(q) }, q);
    const digitRows = [
      [digit(1), digit(2), digit(3)],
      [digit(4), digit(5), digit(6)],
      [digit(7), digit(8), digit(9)],
      [h('button', { class: 'key', onclick: () => { typed = typed.slice(0, -1); drawPad(); draw(); } }, '⌫'), digit(0), checkKey(rest)],
    ];
    const grid = h('div', { class: 'totalgrid' },
      digitRows.map((row, i) => [quick(QUICK_LEFT[i]), row, quick(QUICK_RIGHT[i])]),
    );
    padEl.append(display, grid);
  }

  // „Check“ checkt den Rest mit einem Tipp aus (bei mehreren möglichen Dart-Anzahlen kommt die Rückfrage)
  function checkKey(rest) {
    const canCheck = !!checkoutPath(rest, 3);
    return h('button', {
      class: `key checkkey${canCheck ? '' : ' off'}`,
      disabled: !canCheck,
      onclick: () => submitTotal(rest),
    }, 'Check');
  }

  async function submitTotal(points) {
    unlock();
    introOpen = false; stopIntro(); // eine Summe bricht den Einlauf ab
    if (points == null || Number.isNaN(points)) { toast('Bitte eine Zahl eintippen.'); return; }
    const st = session.state;
    if (st.finished) return;
    if (botTurn()) { toast('Der Computer ist dran.'); return; }
    if (!st.mode.isPossibleTotal(points)) { toast(`${points} ist mit 3 Darts nicht möglich.`); return; }
    const rest = st.turnEval.startRemaining;
    let darts = 3;
    let doubleDarts = null; // Darts aufs Doppel (für die Checkout-Quote)
    let double = null;      // getroffenes Doppel beim Checkout ('D16', 'BULL'); null = nicht angegeben
    if (points === rest) {
      // Checkout: Mit wie vielen Darts? (nur mögliche Anzahl anbieten)
      const options = [1, 2, 3].filter((n) => checkoutPath(rest, n));
      if (!options.length) { toast(`${rest} ist mit Double-Out nicht auszuchecken.`); return; }
      darts = options.length === 1 ? options[0] : await askDarts(options);
      if (!darts) return;
      // Davon aufs Doppel? Mindestens der Checkout-Dart; bei einem Dart steht es fest
      // (gefragt wird nur, wenn es mehr als eine Möglichkeit gibt – z. B. nicht bei 95 mit 2 Darts)
      const [coMin, coMax] = session.match.options.doubleOut ? doubleDartRange(rest, rest, darts) : [1, darts];
      doubleDarts = darts === 1 ? 1 : coMin === coMax && coMax > 0 ? coMax : await askDoubleDarts('Davon aufs Doppel?', Math.max(1, coMin), coMax || darts);
      if (doubleDarts == null) return;
      // Auf welches Doppel? Steht es nicht fest (z. B. 1 Dart), wird gefragt – für Doppel-Quote und Meilensteine
      if (session.match.options.doubleOut) {
        const dbls = possibleDoubles(rest, darts);
        if (dbls.length === 1) double = dbls[0];
        else if (dbls.length > 1) {
          double = await askDouble(rest, darts, dbls);
          if (double === undefined) return; // Abbrechen: nichts eintragen
        }
      }
    } else {
      // Kein Checkout. Ein Dart geht aufs Doppel, wenn der Rest vor ihm mit einem Dart auszuchecken war
      // (z. B. Rest 60: 20 getroffen, dann zweimal an D20 vorbei; oder 121: T20 T11, D14 daneben -> Rest 28).
      const after = rest - points;
      const bust = after < 0 || after === 1;
      // Gefragt wird nur, wenn mit genau diesen Punkten wirklich ein Dart aufs Doppel gegangen sein kann
      // (Rest 70, 14 geworfen -> Rest 56: unmöglich, keine Frage). Steht die Zahl fest, wird sie ohne Frage eingetragen.
      if (session.match.options.doubleOut) {
        const [lo, hi] = bust ? [0, bustDoubleDarts(rest)] : doubleDartRange(rest, points, 3);
        if (hi > 0 && lo === hi) doubleDarts = hi;
        else if (hi > 0) {
          doubleDarts = await askDoubleDarts('Wie viele Darts aufs Doppel?', lo, hi);
          if (doubleDarts == null) return;
        }
      }
    }
    // Auf welche Doppel gingen die Darts aufs Doppel? Steht es fest, wird es eingetragen; sonst kurz gefragt
    // (Schalter „Nachfragen: Auf welche Doppel?“). Nicht beim Überwerfen und nicht, wenn das Doppel ohnehin klar ist.
    let doubles = null;
    const bustTurn = points !== rest && (rest - points < 0 || rest - points === 1);
    if (session.match.options.doubleOut && doubleDarts > 0 && !bustTurn && !(points === rest && doubleDarts === 1)) {
      const seqs = doubleSequences(rest, points, darts, doubleDarts, points === rest ? double : null);
      if (seqs.length === 1) doubles = seqs[0];
      else if (seqs.length > 1 && getSettings().askDoubleTargets !== false) {
        doubles = await askDoubleTargets(seqs);
        if (doubles === undefined) return; // Abbrechen: nichts eintragen
      }
    }
    const before = session.state;
    const name = session.match.playerNames;
    typed = '';
    selected = null;
    const ev = await session.enterTotal(points, darts, doubleDarts, double, doubles);
    if (!ev) return;
    const now = session.state;
    if (!now.finished && now.legOverall === before.legOverall) banner(`${ev.bust ? 'Überworfen' : points}\n${name[now.current]} ist dran`, 1500);
    if (cam) cam.turnClosed();
    drawPad();
  }

  /**
   * Summen-Eingabe: Auf welche Doppel? Gefragt wird Dart für Dart (es gibt oft sehr viele Wege – ein Fehlwurf kann
   * überall landen). Je Dart das Doppel-Feld D1–D20 und Bull: antippbar nur, was mit den bisherigen Antworten noch
   * möglich ist; das übliche ist umrandet. Steht ein Dart fest, wird er ohne Frage übernommen.
   * Ergebnis: die Abfolge, null = „Weiß ich nicht“, undefined = Abbrechen.
   */
  async function askDoubleTargets(seqs) {
    let pool = seqs;
    const n = seqs[0].length;
    const out = [];
    for (let k = 0; k < n; k++) {
      const opts = [...new Set(pool.map((q) => q[k]))];
      let pick = opts[0];
      if (opts.length > 1) {
        pick = await askDoubleAt(k, n, out, opts, pool[0][k]);
        if (pick == null) return pick; // null = weiß ich nicht, undefined = abbrechen
      }
      out.push(pick);
      pool = pool.filter((q) => q[k] === pick);
    }
    return out;
  }

  function askDoubleAt(k, n, before, possible, usual) {
    const name = (t) => (t === 'BULL' ? 'Bull' : t);
    return new Promise((resolve) => {
      let s;
      const pick = (v) => { resolve(v); s.close(); };
      const key = (id, label, style = {}) => h('button', {
        class: `key dblkey${id === usual ? ' usual' : ''}`, disabled: !possible.includes(id), style, onclick: () => pick(id),
      }, label);
      s = sheet(h('div', { class: 'stack' },
        h('h2', {}, n > 1 ? `${k + 1}. Dart aufs Doppel – worauf?` : 'Auf welches Doppel?'),
        h('p', { class: 'dim', style: { margin: '-6px 0 0', fontSize: '14px' } },
          before.length ? `Bisher: ${before.map(name).join(' → ')} → ?` : 'Worauf hast du gezielt? Für das Doppel-Trefferbild.'),
        h('div', { class: 'keys4' }, ...Array.from({ length: 20 }, (_, i) => key(`D${i + 1}`, `D${i + 1}`))),
        key('BULL', '🎯 Bullseye'),
        h('button', { class: 'btn ghost', onclick: () => pick(null) }, 'Weiß ich nicht'),
        h('button', { class: 'btn ghost', onclick: () => pick(undefined) }, 'Abbrechen'),
      ), { onClose: () => resolve(undefined) });
    });
  }

  /** Auswahl „Darts aufs Doppel“ von min bis max (0–3). Abbrechen = null (nichts wird eingetragen). */
  function askDoubleDarts(title, min, max) {
    return new Promise((resolve) => {
      let s;
      const pick = (n) => { resolve(n); s.close(); };
      s = sheet(h('div', { class: 'stack' },
        h('h2', {}, title),
        h('p', { class: 'dim', style: { margin: '-6px 0 0', fontSize: '14px' } }, 'Für deine Checkout-Quote.'),
        h('div', { class: 'keys4' }, ...[0, 1, 2, 3].map((n) => h('button', { class: 'key', disabled: n < min || n > max, style: { minHeight: '64px', fontSize: '26px' }, onclick: () => pick(n) }, n))),
        h('button', { class: 'btn ghost', onclick: () => pick(null) }, 'Abbrechen'),
      ), { onClose: () => resolve(null) });
    });
  }

  /**
   * Große Karte nach dem Checkout (Summen-Eingabe): Auf welches Doppel? D1–D20 und Bullseye, nur die möglichen
   * sind antippbar, das übliche Doppel ist hervorgehoben. Ergebnis: 'D16' / 'BULL', null = „Weiß ich nicht“
   * (Checkout zählt trotzdem), undefined = Abbrechen.
   */
  function askDouble(rest, darts, possible) {
    return new Promise((resolve) => {
      let s;
      const pick = (v) => { resolve(v); s.close(); };
      const path = checkoutPath(rest, darts);
      const usual = path ? path[path.length - 1] : null;
      const key = (id, label, style = {}) => h('button', {
        class: `key dblkey${id === usual ? ' usual' : ''}`, disabled: !possible.includes(id), style, onclick: () => pick(id),
      }, label);
      s = sheet(h('div', { class: 'stack' },
        h('h2', {}, 'Auf welches Doppel?'),
        h('p', { class: 'dim', style: { margin: '-6px 0 0', fontSize: '14px' } }, `Checkout ${rest} – für deine Doppel-Quote und die Meilensteine.`),
        h('div', { class: 'keys4' }, ...Array.from({ length: 20 }, (_, i) => key(`D${i + 1}`, `D${i + 1}`))),
        key('BULL', '🎯 Bullseye'),
        h('button', { class: 'btn ghost', onclick: () => pick(null) }, 'Weiß ich nicht – ohne Doppel eintragen'),
        h('button', { class: 'btn ghost', onclick: () => pick(undefined) }, 'Abbrechen'),
      ), { onClose: () => resolve(undefined) });
    });
  }

  function askDarts(options) {
    return new Promise((resolve) => {
      let s;
      const pick = (n) => { resolve(n); s.close(); };
      s = sheet(h('div', { class: 'stack' },
        h('h2', {}, 'Checkout! Mit wie vielen Darts?'),
        h('div', { class: 'mults' }, ...[1, 2, 3].map((n) => h('button', { class: 'key', disabled: !options.includes(n), style: { minHeight: '64px', fontSize: '26px' }, onclick: () => pick(n) }, n))),
        h('button', { class: 'btn ghost', onclick: () => pick(null) }, 'Abbrechen'),
      ), { onClose: () => resolve(null) });
    });
  }

  // ---------- Anzeige ----------
  function draw() {
    const st = session.state;
    const m = session.match;
    const setTxt = m.format.setsBestOf > 1 ? `Set ${st.setNo} · ` : '';
    infoEl.textContent = training ? st.mode.describe(m.options) : `${setTxt}Leg ${st.legInSet} · ${st.mode.describe(m.options)}`;
    const ev = st.turnEval;
    if (training) drawTraining(st, m);
    else if (cricket) drawCricket(st, m);
    else if (party) drawParty(st, m);
    else panels.forEach((p, i) => {
      p.el.classList.toggle('active', !st.finished && st.current === i);
      p.name.textContent = nameLabel(i);
      const showScore = i === st.current && !st.finished ? st.turnEval.remaining : st.scores[i];
      p.score.textContent = showScore;
      p.sets.innerHTML = m.format.setsBestOf > 1 ? `Sets <b>${st.setsWon[i]}</b>` : '';
      p.legs.innerHTML = `Legs <b>${st.legsWon[i]}</b>`;
      p.avg.replaceChildren(avgParts(m.players[i], 'Ø', 1));
      p.meta.replaceChildren(legCountParts(st, i));
      p.last.replaceChildren(lastTurnParts(st, i));
    });
    const darts = st.turnDarts;
    slots.forEach((el, i) => {
      const d = darts[i];
      const hit = ev.hits && ev.hits[i];
      el.className = 'slot num' + (d && d.source === 'camera' ? ' cam' : '') + (selected && selected.dartIndex === i ? ' sel' : '') + (hit ? ' hit' : '');
      el.replaceChildren(d ? hitLabel(d) : '–', d ? h('small', {}, d.source === 'camera' ? 'Kamera' : d.source === 'corrected' ? 'korrigiert' : '') : '');
    });
    sumSlot.className = 'slot sum num' + (ev.bust ? ' bust' : '');
    sumSlot.textContent = turnText(ev);
    if (party) setHint(st.finished ? '' : st.mode.targetText(m.options, ev.after || st.leg, st.current));
    else if (!training) drawCheckout(st, m);
    // X01: Solange in der Aufnahme nichts eingegeben ist, heißt „Weiter“ NO SCORE (rot) und trägt 0 ein
    const bot = botTurn();
    const noScore = st.mode.id === 'x01' && !st.finished && !darts.length && !typed && !bot;
    const switchStarterNow = !bot && canSwitchStarter();
    nextBtn.classList.toggle('starterswitch', switchStarterNow);
    nextBtn.classList.toggle('noscore', (noScore && !switchStarterNow) || typed === '0');
    nextBtn.disabled = bot;
    let label = 'WEITER';
    if (bot) label = 'Computer wirft …';
    else if (ev.closed) label = `${darts.slice(0, ev.usedDarts).map(hitLabel).join(', ')} = ${turnText(ev, true)}  ▶`;
    else if (switchStarterNow) label = '⇄ ANWURF WECHSELN';
    else if (noScore || typed === '0') label = 'NO SCORE';
    else if (typed) label = parseInt(typed, 10) === ev.startRemaining ? `CHECK ${typed} ✓` : `WEITER ${typed}`; // Summen-Eingabe
    nextBtn.textContent = label;
    nextBtn.style.fontSize = ev.closed ? '20px' : '';
  }

  /** Hinweiszeile: Hauptweg groß, Alternativen klein daneben. */
  function setHint(main, alts = []) {
    hintEl.replaceChildren();
    if (!main) return;
    hintEl.append(h('div', { class: 'main' }, main), alts.length ? h('div', { class: 'alts' }, alts.map((a) => h('div', {}, a))) : null);
  }

  // X01: Finish-Weg für den aktuellen Rest und die übrigen Darts, plus bis zu 2 Alternativen
  function drawCheckout(st, m) {
    const ev = st.turnEval;
    let rest = ev.remaining;
    let dartsLeft = st.dartsLeft;
    // Summen-Eingabe: Zwischenstand eintippen (z. B. 54 nach T18 bei 141) -> Weg für den neuen Rest
    const part = typedPartial(ev.startRemaining);
    if (part) ({ rest, dartsLeft } = part);
    if (getSettings().checkoutHint === false && st.mode.id === 'x01') { setHint(''); return; } // ☰ › Checkout-Weg anzeigen: aus
    const x01 = !st.finished && !ev.bust && m.options.doubleOut && dartsLeft > 0 && st.mode.id === 'x01';
    const paths = x01 ? checkoutPaths(rest, dartsLeft, 3) : [];
    // Kein Finish möglich, aber in Reichweite: Stellwurf-Plan, der keinen Bogey (169, 159 …) übrig lässt
    const plan = x01 && !paths.length && rest <= 350 ? turnPlan(rest, dartsLeft) : null;
    if (paths.length) setHint(paths[0].join('  '), paths.slice(1).map((p) => p.join(' ')));
    else if (plan) setHint(plan.darts.join('  '), [`stellen · bleibt ${plan.leave}`]);
    else if (part) setHint(rest <= 170 ? `Kein Finish mit ${dartsLeft} Dart${dartsLeft > 1 ? 's' : ''}` : '');
    else setHint(st.hint ? st.hint.join('  ') : '');
  }

  /**
   * Eingetippte Summe als Zwischenstand: Rest danach und übrige Darts.
   * Geht die Zahl mit 1 Dart, bleiben 2; mit 2 Darts bleibt 1; sonst ist die Aufnahme voll
   * und es gilt der Weg für die nächste Aufnahme (3 Darts). null = nichts Sinnvolles eingetippt.
   */
  function typedPartial(startRemaining) {
    if (useCamera || inputMode !== 'total' || !typed) return null;
    const val = parseInt(typed, 10);
    const rest = startRemaining - val;
    if (!val || rest < 2) return null;
    const dartsLeft = ONE_DART.has(val) ? 2 : TWO_DARTS.has(val) ? 1 : 3;
    return { rest, dartsLeft };
  }

  /** „Runde 5 · 13 Darts“ im aktuellen Leg; die laufende Aufnahme zählt schon mit. */
  function legCountParts(st, i) {
    const leg = st.finished ? null : st.legs[st.legs.length - 1];
    const turns = leg ? leg.turns.filter((t) => t.player === i) : [];
    let darts = turns.reduce((n, t) => n + t.ev.usedDarts, 0);
    let rounds = turns.length;
    if (!st.finished && st.current === i) {
      rounds++; // Runde, die gerade geworfen wird
      darts += st.turnEval.usedDarts || 0;
    }
    if (!rounds) return [];
    return [h('span', {}, 'Runde ', h('b', {}, rounds)), h('span', {}, h('b', {}, darts), ' Darts')];
  }

  /**
   * „Zuletzt: T20 T20 5 = 125“ – die letzte abgeschlossene Aufnahme des Spielers im laufenden Leg.
   * So sieht man, wenn man wieder dran ist, was man zuletzt geworfen hat. Bei Summen-Eingabe nur die Punkte.
   */
  function lastTurnParts(st, i) {
    if (st.finished) return [];
    const leg = st.legs[st.legs.length - 1];
    const turns = leg ? leg.turns.filter((t) => t.player === i) : [];
    const t = turns[turns.length - 1];
    if (!t) return [];
    const darts = (t.darts || []).slice(0, t.ev.usedDarts || t.darts.length);
    const result = turnText(t.ev, true);
    return [`Zuletzt: `, darts.length ? `${darts.map(hitLabel).join(' ')} = ` : '', h('b', {}, result)];
  }

  /** „Ø Leg 52.3  Spiel 48.1“ (X01) bzw. „MPR Leg 2.40  Spiel 2.10“ (Cricket), bricht bei Platzmangel um. */
  function avgParts(pid, label, digits) {
    const s = statsCache[pid];
    if (!s || s.game == null) return [];
    const f = (v) => (v == null ? '–' : v.toFixed(digits));
    return [h('span', {}, `${label} Leg `, h('b', {}, f(s.leg))), h('span', {}, 'Spiel ', h('b', {}, f(s.game)))];
  }

  /** Kurzer Text einer Aufnahme (Punkte, Marks, Treffer …). */
  function turnText(ev, long = false) {
    if (mode.turnLabel) return mode.turnLabel(ev);
    if (ev.bust) return long ? 'Bust' : 'BUST';
    return ev.finished ? 'CHECK' : String(ev.points);
  }

  // Training: ein großes Feld mit Stand, Ziel und Fortschritt
  function drawTraining(st, m) {
    const p = panels[0];
    const s = st.mode.status(m.options, st.leg, st.turnEval);
    p.el.classList.toggle('active', !st.finished);
    p.name.textContent = m.playerNames[0];
    p.score.textContent = s.big;
    p.sets.textContent = s.label;
    p.legs.textContent = '';
    p.avg.replaceChildren(...s.lines.filter(Boolean).map((l) => h('div', {}, l)));
    setHint(st.finished ? 'Fertig!' : s.target ? `Ziel: ${s.target}` : st.hint ? st.hint.join('  ') : '');
  }

  // Cricket: Punkte groß, darunter die Marks-Tabelle (live während der Aufnahme)
  const MARK = ['', '╱', '✕', 'Ⓧ'];
  function drawCricket(st, m) {
    const live = st.finished ? st.leg : st.turnEval.after;
    panels.forEach((p, i) => {
      p.el.classList.toggle('active', !st.finished && st.current === i);
      p.name.textContent = nameLabel(i);
      p.score.textContent = live.points[i];
      p.sets.innerHTML = m.format.setsBestOf > 1 ? `Sets <b>${st.setsWon[i]}</b>` : '';
      p.legs.innerHTML = `Legs <b>${st.legsWon[i]}</b>`;
      p.avg.replaceChildren(avgParts(m.players[i], 'MPR', 2));
      p.meta.replaceChildren(legCountParts(st, i));
      p.last.replaceChildren(lastTurnParts(st, i));
    });
    for (const r of cricketRows) {
      const counts = live.marks.map((mk) => mk[r.n]);
      r.marks.forEach((cell, i) => {
        cell.textContent = MARK[Math.min(3, counts[i])];
        cell.className = 'cm' + (counts[i] >= 3 ? ' closed' : '') + (st.current === i && !st.finished ? ' cur' : '');
      });
      // Zahl ist „tot“, wenn alle sie geschlossen haben
      r.el.className = 'crow' + (counts.every((c) => c >= 3) ? ' dead' : '');
    }
    if (cricketHead) [...cricketHead.children].slice(1).forEach((c, i) => c.classList.toggle('cur', st.current === i && !st.finished));
  }

  // Halve-It, Killer: Anzeige je Spieler kommt aus dem Spielmodus (live während der Aufnahme)
  function drawParty(st, m) {
    const live = st.finished ? st.leg : (st.turnEval.after || st.leg);
    panels.forEach((p, i) => {
      const v = st.mode.panel(m.options, live, i);
      p.el.classList.toggle('active', !st.finished && st.current === i);
      p.name.textContent = nameLabel(i);
      p.score.textContent = v.big;
      p.sets.innerHTML = m.format.setsBestOf > 1 ? `Sets <b>${st.setsWon[i]}</b>` : '';
      p.legs.innerHTML = `Legs <b>${st.legsWon[i]}</b>`;
      p.meta.replaceChildren(h('span', {}, v.sub));
      p.avg.replaceChildren();
      p.last.replaceChildren(lastTurnParts(st, i));
    });
  }

  /** Bewertung der zuletzt abgeschlossenen Aufnahme (nach „Weiter“). */
  function lastClosedEval(st) {
    for (let i = st.legs.length - 1; i >= 0; i--) {
      const ts = st.legs[i].turns;
      if (ts.length) return ts[ts.length - 1].ev;
    }
    return null;
  }

  // Durchschnitt pro Spieler im aktuellen Leg und im ganzen Match
  function updateAverages() {
    // throwRows berücksichtigt nur abgeschlossene Aufnahmen
    if (training) return;
    const all = throwRows(session.match);
    const legNo = session.state.legOverall;
    const value = (rows) => {
      if (cricket) { const c = cricketStats(rows); return c.turns ? c.mpr : null; }
      const s = playerStats(rows);
      return s.darts ? s.average : null;
    };
    session.match.players.forEach((pid) => {
      const rows = all.filter((r) => r.playerId === pid);
      statsCache[pid] = { game: value(rows), leg: value(rows.filter((r) => r.legOverall === legNo)) };
    });
  }

  // Vor dem Wurf den Rest ansagen, wenn er auscheckbar ist (X01, z. B. „Kevin, Rest 80“)
  function announceRequire() {
    const st = session.state;
    if (st.finished || st.mode.id !== 'x01' || !session.match.options.doubleOut || !getSettings().announceRequire) return;
    const rest = st.scores[st.current];
    const path = checkoutPath(rest, 3);
    if (!path) return;
    let text = speechText().youRequire(rest);
    // ☰ › Checkout-Weg ansagen: „Rest 80 – Triple 20, Doppel 10“
    if (getSettings().announceCheckout) text += ` – ${path.map((x) => dartWord(x)).join(', ')}`;
    announceUpNext(getSettings().announceRequireName !== false ? `${session.match.playerNames[st.current]}, ${text}` : text);
  }

  // ---------- Ablauf ----------
  async function doNext(reason) {
    if (session.state.finished) { showMatchEnd(); return; }
    if (botTurn() && reason !== 'bot') return; // Der Computer schließt seine Aufnahme selbst ab
    if (reason === 'manual' && canSwitchStarter()) { switchStarter(); return; } // vor dem ersten Dart: Anwurf wechseln
    // Summen-Eingabe: eine eingetippte Zahl mit „Weiter“ übernehmen statt 0 einzutragen
    if (!useCamera && inputMode === 'total' && typed) { submitTotal(parseInt(typed, 10)); return; }
    // NO SCORE (X01, nichts eingegeben): als Summe 0 eintragen. So kommt bei möglichem Finish
    // die Frage „Wie viele Darts aufs Doppel?“ – sonst fehlen die Fehlversuche in der Checkout-Quote.
    if (reason === 'manual' && session.state.mode.id === 'x01' && !session.state.turnDarts.length && !typed) { submitTotal(0); return; }
    const before = session.state;
    const ev = before.turnEval;
    const labels = [...before.turnDarts.slice(0, ev.usedDarts).map(hitLabel)];
    while (!ev.closed && labels.length < 3) labels.push('0');
    selected = null;
    await session.next(reason);
    const st = session.state;
    // Text der abgeschlossenen Aufnahme (fehlende Darts zählen als 0, z. B. bei Bob's 27 dann Minus)
    const summary = `${labels.join(', ')} = ${turnText(lastClosedEval(st) || ev, true)}`;
    if (training) {
      if (!st.finished) {
        const s = st.mode.status(session.match.options, st.leg, st.turnEval);
        const next = s.banner || (s.target ? `Ziel ${s.target}` : '');
        banner(next ? `${summary}\n${next}` : summary, 1400);
      }
    } else if (!st.finished && st.legOverall === before.legOverall) {
      banner(`${summary}\n${session.match.playerNames[st.current]} ist dran`, 1600);
    }
    if (cam) cam.turnClosed();
  }

  session.on((type, data) => {
    if (type === 'next' || type === 'undo' || type === 'correct') updateAverages();
    if (type === 'next' || type === 'undo') autoFinishInput();
    if (type === 'next') { announceRequire(); checkLiveMilestones(); }
    // Summen-Eingabe: Feld neu aufbauen (Rest-Taste hängt vom Rest des Spielers ab, der dran ist)
    if ((type === 'next' || type === 'undo') && !useCamera && inputMode === 'total') { typed = ''; drawPad(); }
    if (type === 'legWon') {
      const name = session.match.playerNames[data.winner];
      banner(data.setWon ? `Set für ${name}!` : `Leg für ${name}!`, 2200);
    }
    if (type === 'matchWon') showMatchEnd();
    if (type === 'error') toast(data.message);
    draw();
    if (cam) cam.sessionChanged(type, data);
    scheduleBot();
  });

  // ---------- Computer-Gegner ----------
  // Wirft Dart für Dart mit kurzer Pause, damit man mitlesen und die Ansage hören kann.
  function scheduleBot() {
    clearTimeout(botTimer);
    if (disposed || !botTurn()) return;
    // Beginnt der Computer, wartet er den Einlauf ab (höchstens ein paar Sekunden)
    if (untouched() && (introOpen || introBusy())) { botTimer = setTimeout(scheduleBot, 300); return; }
    const st = session.state;
    const delay = st.turnEval.closed ? 1100 : st.turnDarts.length ? 900 : 1500;
    botTimer = setTimeout(botStep, delay);
  }

  function botStep() {
    if (disposed || !botTurn() || document.querySelector('.endsheet')) return;
    const st = session.state;
    if (st.turnEval.closed) { doNext('bot'); return; }
    const m = session.match;
    const live = st.turnEval.after || st.leg;
    const target = st.mode.botTarget
      ? st.mode.botTarget(m.options, live, st.current, st.turnEval, st.dartsLeft)
      : { segment: 20, multiplier: 3 };
    session.addDart(botThrow(target, botLevel(m.players[st.current])), 'bot');
  }

  /**
   * Rückgängig. Aufnahmen des Computers werden dabei übersprungen, sonst würde er sofort
   * neu werfen und man käme nie an die eigene Aufnahme heran.
   */
  function undo(kind) {
    clearTimeout(botTimer);
    selected = null;
    const step = () => (kind === 'dart' ? session.undoDart() : session.undoTurn());
    step();
    while (botTurn() && session.match.turns.length) step();
  }

  function showMatchEnd() {
    const st = session.state;
    const m = session.match;
    if (!st.finished) return;
    if (document.querySelector('.endsheet')) return; // schon offen (z. B. doppelt „Weiter“)
    keepAwake(false);
    if (training) { showTrainingEnd(st, m); return; }
    const name = m.playerNames[st.winner];
    const sets = m.format.setsBestOf > 1;
    const result = (sets ? st.setsWon : st.legsWon).join(' : ') + (sets ? ' Sets' : ' Legs');
    const recordsEl = h('div', { class: 'records' });
    const s = sheet(h('div', { class: 'stack endsheet' },
      h('h2', {}, `🏆 ${name} gewinnt!`),
      h('div', { class: 'confirmturn num' }, result),
      m.players.length > 2 ? h('p', { class: 'dim', style: { margin: '-8px 0 0', textAlign: 'center' } }, m.playerNames.join(' · ')) : null,
      recordsEl,
      h('button', { class: 'btn', onclick: () => showMatchDetail(session.match) }, 'Details: Legs & Aufnahmen'),
      // Turnier: zurück zum Turnierbaum statt Revanche
      m.tournament ? h('button', {
        class: 'btn primary',
        onclick: () => { s.close(); nav.go(m.liveBoard ? 'board' : 'tournament', { id: m.tournament.id, celebrate: true, doneGame: m.tournament.game }); },
      }, m.liveBoard ? `🎯 Nächstes Spiel auch an Board ${m.liveBoard}` : '🏆 Zurück zum Turnier') : null,
      // Live-Turnier: Handy abmelden, damit ein anderes Handy dieses Board übernehmen kann (PC zeigt sofort den QR-Code)
      m.tournament && m.liveBoard ? h('button', {
        class: 'btn',
        onclick: async () => { s.close(); await leaveBoard(); toast(`📴 Board ${m.liveBoard} freigegeben`); nav.go('home'); },
      }, `📴 Board ${m.liveBoard} freigeben (Handy abmelden)`) : null,
      m.tournament ? null : h('button', {
        class: 'btn primary',
        onclick: () => {
          s.close();
          // Anwurf rückt einen Platz weiter; Killer bekommt neue Zahlen (prepareOptions)
          const setup = { mode: m.mode, options: m.options, players: m.players, playerNames: m.playerNames, setsBestOf: m.format.setsBestOf, legsBestOf: m.format.legsBestOf, firstStarter: (m.firstStarter + 1) % m.players.length, starterMethod: 'tap' };
          nav.go('game', { setup, camera: useCamera, inputMode });
        },
      }, 'Revanche'),
      h('button', { class: 'btn', onclick: () => { s.close(); nav.go('stats', m.players.some(isBotId) ? { player: m.players[0], tab: 'training' } : {}); } }, 'Statistik'),
      h('button', { class: 'btn ghost', onclick: () => { s.close(); nav.go('home'); } }, 'Startseite'),
      h('button', { class: 'btn ghost', onclick: () => { s.close(); undo('dart'); keepAwake(true); } }, 'Letzten Dart zurücknehmen'),
    ), { dismissable: false });
    showRecords(m, recordsEl);
  }

  /**
   * Spielende: Plätze auf dem persönlichen Treppchen („🥈 Zweitbester Average ever“),
   * neu erreichte Meilensteine und ein neuer Rang. Nur menschliche Spieler, nicht gegen den Computer.
   * Verglichen wird mit allen beendeten Spielen gegen echte Spieler (wie Statistik › Rekorde).
   */
  const quipsOn = () => getSettings().quips !== false && getSettings().quipUnlocks !== false;
  const newQuipsText = (n) => (n === 1 ? '1 neuer Spruch' : `${n} neue Sprüche`);
  async function showRecords(m, el) {
    if (m.players.some(isBotId)) return; // gegen den Computer: Training, keine Rekorde
    try {
      const [rows, matches] = await Promise.all([dbGetAll('throws'), dbGetAll('matches')]);
      const real = [...matches.filter((x) => x.id !== m.id && x.status === 'finished' && !x.players.some(isBotId)), m];
      const ids = new Set(real.map((x) => x.id));
      const usable = [...rows.filter((r) => ids.has(r.matchId) && r.matchId !== m.id), ...throwRows(m)];
      const parts = [];
      // Duell-Bilanz (nur zu zweit): „⚔️ Kevin 14 : 11 Nils“ und Serien
      if (m.players.length === 2) {
        const r = rivalries(real, m.players[0]).find((x) => x.id === m.players[1]);
        if (r) {
          parts.push(h('div', { class: 'recordsub' }, `⚔️ Bilanz ${m.playerNames[0]} ${r.wins} : ${r.losses} ${m.playerNames[1]}`));
          const lead = r.streak > 0 ? m.playerNames[0] : m.playerNames[1];
          const other = r.streak > 0 ? m.playerNames[1] : m.playerNames[0];
          if (Math.abs(r.streak) >= 2) parts.push(h('div', {}, `🔥 ${lead} gewinnt ${Math.abs(r.streak)}× in Folge gegen ${other}`));
        }
      }
      // Bestenliste aller Spieler (nur sinnvoll, wenn mehr als ein Spieler in der Statistik ist)
      if (new Set(usable.map((r) => r.playerId)).size > 1) {
        for (const p of globalMatchPlaces(usable, real, m.id)) {
          if (p.place === 0 && p.best && p.best.playerId !== p.entry.playerId) {
            parts.push(h('div', { class: 'recordsub' }, `😱 ${p.entry.name} nimmt ${p.best.name} den Rekord ab: ${p.def.label} ${p.entry.text} (bisher ${p.best.text})`));
            continue;
          }
          const by = p.best && p.best.playerId !== p.entry.playerId ? ` von ${p.best.name}` : '';
          const ref = p.best && p.best.value > 0 ? ` (${p.place ? 'Rekord' : 'bisher'} ${p.best.text}${by})` : '';
          parts.push(h('div', { class: 'recordsub' }, `🏆 ${MEDALS[p.place]} ${p.entry.name}: ${p.def.places[p.place]} aller Spieler: ${p.entry.text}${ref}`));
        }
      }
      const rankUps = [];
      m.players.forEach((pid, i) => {
        if (isGuestId(pid)) return; // Gäste: keine Treppchen, keine Meilensteine
        const who = m.players.length > 1 ? `${m.playerNames[i]}: ` : '';
        for (const p of matchPlaces(usable, real, pid, m.id)) {
          const ref = p.best && p.best.value > 0 ? ` (${p.place ? 'Rekord' : 'bisher'} ${p.best.text})` : '';
          parts.push(h('div', {}, `${MEDALS[p.place]} ${who}${p.def.places[p.place]} ever: ${p.entry.text}${ref}`));
        }
        const ms = milestones(usable, real, pid);
        const fresh = ms.filter((x) => x.at === m.createdAt);
        // Wochenaufgaben: Medaille in diesem Spiel geholt?
        const wkNow = weekStatus(usable, real, pid);
        const wkBefore = weekStatus(usable.filter((r) => r.matchId !== m.id), real.filter((x) => x.id !== m.id), pid);
        if (wkNow.done > wkBefore.done) parts.push(h('div', {}, `🗓️ ${who}Wochenaufgabe erledigt (${wkNow.done} / 3)${wkNow.medal ? ' – 🏅 Wochen-Medaille!' : ''}`));
        // Sprüche-Sammlung: in diesem Spiel neu freigeschaltet (nur zu sehen, wird nicht angesagt)
        if (quipsOn()) {
          const standNow = standFrom(ms);
          const standBefore = standFrom(ms.map((x) => (x.at === m.createdAt ? { ...x, at: null } : x)));
          standBefore.medals = standNow.medals - (wkNow.medal && !wkBefore.medal ? 1 : 0);
          const nq = unlockedQuips(standNow).length - unlockedQuips(standBefore).length;
          if (nq > 0) parts.push(h('div', {}, `🗣️ ${who}${newQuipsText(nq)} freigeschaltet`));
        }
        if (!fresh.length) return;
        const pts = fresh.reduce((a, x) => a + x.pts, 0);
        parts.push(h('div', { class: 'recordsub' }, `🎖️ ${who}${fresh.length === 1 ? 'Neuer Meilenstein' : `${fresh.length} neue Meilensteine`} (+${pts} Punkte)`));
        const show = fresh.slice(0, 6);
        parts.push(h('div', { class: 'newms' }, show.map((x) => h('span', {}, `${x.icon} ${x.title}`)),
          fresh.length > show.length ? h('span', {}, `+ ${fresh.length - show.length} weitere`) : null));
        const rk = playerRank(ms);
        if (rankIndex(rk.points - pts, rk.elite - fresh.filter((x) => x.elite).length) < rk.index) {
          parts.push(h('div', { class: 'rankup' }, `⬆️ ${who}Neuer Rang: ${rk.rank.icon} ${rk.rank.title}`));
          if (!live.shownRank.has(`${pid}:${rk.index}`)) rankUps.push([rk.rank, m.playerNames[i]]);
        }
      });
      if (parts.length) el.replaceChildren(h('div', { class: 'recordhead' }, '🎉 Glückwunsch!'), parts);
      for (const [rank, name] of rankUps) await rankUpScreen(rank, m.players.length > 1 ? name : '');
    } catch (e) { console.warn('Rekorde nicht ermittelbar', e); }
  }

  // ---------- Feier-Momente: neue Meilensteine schon während des Spiels ----------
  // Beim Start wird gemerkt, was jeder schon hat; nach jeder Aufnahme wird neu gerechnet.
  // stand: Freischalt-Stand je Spieler für die Sprüche-Sammlung (audio/quipPacks.js) – Rang, Meilensteine, Medaillen
  const live = { ready: false, rows: [], matches: [], reached: {}, rank: {}, shownRank: new Set(), timer: null, best: {}, stand: {}, quips: {}, rival: {}, near: {} };
  // Offene Meilensteine mit Zähler: id -> wie viel noch fehlt (für „Fast geschafft“ im Spiel)
  const nearLeft = (ms) => new Map(nearGoals(ms, 999).map((g) => [g.id, g.left]));
  resetQuipMemory();
  // Ansage: Sprüche aus dem Pool des Spielers, der geworfen hat. Gäste und Spiele gegen den Computer: nur Standard.
  session.quipStand = (i) => (live.ready ? live.stand[session.match.players[i]] || null : null);
  // Sticheleien mit Rivalen: Duell-Angabe je Spieler (nur zu zweit zwischen echten Spielern), einmal beim Start berechnet
  session.tauntRival = (i) => (live.ready ? live.rival[session.match.players[i]] || null : null);
  /**
   * Einlauf sprechen, sobald Rang und Krone bekannt sind. standOf(pid): Freischalt-Stand oder null.
   * Entfällt, wenn der Stand zu spät kommt, schon geworfen oder getippt wurde, im Ruhe-Modus oder wenn die
   * Einstellung „Einlauf“ es so will (aus; heute schon gehört: „voll“ -> Kurzform, „kurz“ -> nichts).
   */
  function playIntro(standOf, crown = crownId) {
    if (!introOpen || disposed) return;
    introOpen = false;
    const s = getSettings();
    if (s.quiet || Date.now() - introT0 > INTRO_WAIT_MS || !untouched()) return;
    const m = session.match;
    const day = playDayStart(Date.now());
    const key = pairKey(m.players);
    const mem = lsGet('introSeen', null);
    const level = introLevel(s.intro, introSeen(mem, key, day), playerCount);
    if (!level) return;
    const known = getPlayers();
    const text = introText(m.players.map((pid, i) => {
      const stand = isBotId(pid) || isGuestId(pid) ? null : standOf(pid); // Gäste und Computer: nur der Name
      return { name: m.playerNames[i], rank: stand ? stand.rank : null, nick: nickFor(known.find((p) => p.id === pid), stand), crown: pid === crown };
    }), level, { lang: speechText().voiceLang, langKey: s.speechLang });
    if (text && sayIntro(text)) lsSet('introSeen', rememberIntro(mem, key, day));
  }
  if (!session.match.players.some(isBotId)) {
    Promise.all([dbGetAll('throws'), dbGetAll('matches')]).then(([rows, matches]) => {
      const real = matches.filter((x) => x.id !== session.match.id && x.status === 'finished' && !x.players.some(isBotId));
      const ids = new Set(real.map((x) => x.id));
      live.rows = rows.filter((r) => ids.has(r.matchId));
      live.matches = real;
      const crown = crownHolder(live.rows, real);
      crownId = crown ? crown.playerId : null;
      const pl = session.match.players;
      if (pl.length === 2) pl.forEach((pid, i) => { live.rival[pid] = duelFacts(real, pid, pl[1 - i], session.match.playerNames[1 - i]); });
      for (const pid of session.match.players) {
        if (isGuestId(pid)) continue;
        const ms = milestones(live.rows, real, pid);
        live.near[pid] = nearLeft(ms);
        const stand = standFrom(ms);
        live.stand[pid] = stand;
        live.reached[pid] = stand.reached; // dieselbe Menge: neue Meilensteine gelten sofort auch für die Sprüche
        live.rank[pid] = stand.rank;
        live.quips[pid] = unlockedQuips(stand).length;
        // Bisherige Bestwerte (X01): höchste Aufnahme und höchstes Finish – für „Neuer Bestwert!“ im Spiel
        const ps = playerStats(live.rows.filter((r) => r.playerId === pid));
        live.best[pid] = { turn: ps.highest || 0, finish: ps.highestCheckout || 0, has: ps.darts > 0 };
      }
      live.ready = true;
      draw();
      playIntro((pid) => live.stand[pid] || null);
    }).catch((e) => console.warn('Meilensteine nicht ladbar', e));
  } else if (introOpen && getSettings().intro !== 'off' && !getSettings().quiet) {
    // Gegen den Computer zählt nichts für Meilensteine und Sprüche – der Stand wird hier nur für den Einlauf gelesen
    Promise.all([dbGetAll('throws'), dbGetAll('matches')]).then(([rows, matches]) => {
      const real = matches.filter((x) => x.status === 'finished' && !x.players.some(isBotId));
      const ids = new Set(real.map((x) => x.id));
      const own = rows.filter((r) => ids.has(r.matchId));
      const crown = crownHolder(own, real);
      const stands = {};
      for (const pid of session.match.players) if (!isBotId(pid) && !isGuestId(pid)) stands[pid] = standFrom(milestones(own, real, pid));
      playIntro((pid) => stands[pid] || null, crown ? crown.playerId : null);
    }).catch(() => { introOpen = false; });
  } else introOpen = false;
  function checkLiveMilestones() {
    if (!live.ready || disposed) return;
    clearTimeout(live.timer);
    live.timer = setTimeout(() => {
      const m = session.match;
      const rows = [...live.rows, ...throwRows(m)];
      const all = [...live.matches, m];
      // Gesprochen wird je Aufnahme nur das Wichtigste (Rang vor Meilenstein vor Bestwert) – der Rest ist nur zu sehen
      const speak = [];
      let hinted = false; // schon ein Hinweis (Bestwert / Fast geschafft) in dieser Aufnahme – Toasts überschreiben sich sonst
      m.players.forEach((pid, i) => {
        if (isGuestId(pid) || !live.reached[pid]) return; // Gäste: keine Meilensteine
        // Neuer persönlicher Bestwert schon im Spiel (nur wer schon Spiele hat, sonst wäre alles „neu“)
        const b = live.best[pid];
        if (b && b.has && m.mode === 'x01') {
          const now = playerStats(throwRows(m).filter((r) => r.playerId === pid));
          const who = m.players.length > 1 ? `${m.playerNames[i]}: ` : '';
          if (now.highestCheckout > b.finish) {
            b.finish = now.highestCheckout;
            b.turn = Math.max(b.turn, now.highest); // nur ein Hinweis je Aufnahme
            toast(`🏆 ${who}Neues höchstes Finish – ${b.finish}!`, 3500);
            hinted = true;
            if (getSettings().quips !== false) speak.push([1, `Neuer Bestwert! Höchstes Finish, ${b.finish}.`]);
          } else if (now.highest > b.turn) {
            b.turn = now.highest;
            toast(`🔥 ${who}Neue höchste Aufnahme – ${b.turn}!`, 3500);
            hinted = true;
            if (getSettings().quips !== false) speak.push([1, `Neuer Bestwert! ${b.turn}.`]);
          }
        }
        const ms = milestones(rows, all, pid);
        const got = live.reached[pid];
        const fresh = ms.filter((x) => x.at && !got.has(x.id));
        fresh.forEach((x) => got.add(x.id));
        const who = m.players.length > 1 ? m.playerNames[i] : '';
        for (const x of fresh.slice(0, 3)) milestoneToast(x, who);
        if (fresh.length && getSettings().quips !== false) speak.push([2, `${who ? `${who}, ` : ''}Meilenstein: ${fresh[0].title}`]);
        // „Fast geschafft“: Ziel, das sich in dieser Aufnahme bewegt hat und jetzt ganz nah ist (höchstens ein Hinweis je Aufnahme)
        const before = live.near[pid] || new Map();
        live.near[pid] = nearLeft(ms);
        if (!fresh.length && !hinted && getSettings().nearHints !== false) {
          const g = nearGoals(ms, 20).find((x) => before.has(x.id) && x.left < before.get(x.id) && (x.left <= 3 || x.ratio >= 0.9));
          if (g) {
            hinted = true;
            toast(`🎯 ${who ? `${who}: ` : ''}Fast geschafft! ${goalText(g)}`, 3500);
            if (g.left === 1 && getSettings().quips !== false) speak.push([0, `${who ? `${who}, ` : ''}nur noch eins bis ${g.title}`]);
          }
        }
        const now = standFrom(ms);
        if (now.rank > live.rank[pid]) {
          live.rank[pid] = now.rank;
          live.shownRank.add(`${pid}:${now.rank}`);
          const r = RANKS[now.rank];
          speak.push([3, `${who ? `${who}, ` : ''}neuer Rang: ${r.title}`]);
          rankUpScreen(r, who);
        }
        // Sprüche-Sammlung: neuer Stand gilt sofort; neu Freigeschaltetes wird nur eingeblendet, nicht angesagt
        const stand = live.stand[pid];
        if (stand) {
          stand.rank = Math.max(stand.rank, now.rank);
          stand.medals = Math.max(stand.medals, now.medals);
          const n = unlockedQuips(stand).length;
          if (n > live.quips[pid] && quipsOn()) toast(`🗣️ ${who ? `${who}: ` : ''}${newQuipsText(n - live.quips[pid])}`, 3000);
          live.quips[pid] = n;
        }
      });
      if (speak.length) announceEvent(speak.sort((x, y) => y[0] - x[0])[0][1]);
    }, 60);
  }

  // Ende eines Trainings: Ergebnis, Vergleich mit dem bisherigen Rekord, nochmal
  function showTrainingEnd(st, m) {
    const res = st.mode.result(m.options, st.leg);
    const recordEl = h('p', { class: 'dim', style: { textAlign: 'center', margin: 0 } }, '…');
    const milestonesEl = h('div', { class: 'records' });
    const s = sheet(h('div', { class: 'stack endsheet' },
      h('h2', {}, `${st.mode.label} – fertig`),
      h('div', { class: 'confirmturn num' }, res.text),
      recordEl,
      milestonesEl,
      planEndBlock({ m, res, close: () => s.close(), nav }), // Trainingsplan: „Weiter: Übung 2 von 4“
      h('button', {
        class: 'btn primary',
        onclick: () => {
          s.close();
          const setup = { mode: m.mode, options: m.options, players: m.players, playerNames: m.playerNames, setsBestOf: 1, legsBestOf: 1 };
          nav.go('game', { setup, camera: useCamera });
        },
      }, 'Nochmal'),
      h('button', { class: 'btn', onclick: () => { s.close(); nav.go('training', { player: m.players[0] }); } }, 'Anderes Training'),
      h('button', { class: 'btn ghost', onclick: () => { s.close(); nav.go('home'); } }, 'Startseite'),
      h('button', { class: 'btn ghost', onclick: () => { s.close(); session.undoDart(); keepAwake(true); } }, 'Letzten Dart zurücknehmen'),
    ), { dismissable: false });
    showRecords(m, milestonesEl); // neue Meilensteine (z. B. „Erstes Training“)
    // Rekord aus den gespeicherten Trainings (das aktuelle ist schon gespeichert)
    dbGetAll('matches').then((all) => {
      const key = trainingKey(st.mode, m.options);
      const others = all.filter((x) => x.id !== m.id);
      const rec = trainingRecords(others, m.players[0], getMode)[key];
      if (!rec || !rec.best) { recordEl.textContent = 'Erstes Ergebnis in dieser Variante.'; return; }
      const better = res.better === 'low' ? res.value < rec.best.value : res.value > rec.best.value;
      const same = res.value === rec.best.value;
      recordEl.textContent = better ? `🎉 Neuer Rekord! Bisher: ${rec.best.text}` : same ? `Rekord eingestellt: ${rec.best.text}` : `Rekord: ${rec.best.text} · ${rec.count} Mal gespielt`;
      if (better) recordEl.className = 'accent';
    }).catch(() => { recordEl.textContent = ''; });
  }

  /**
   * ☰ Menü: Schalter bleiben offen (wirken sofort), Ansage per Auswahlliste mit Lautstärke und Tempo,
   * Eingabe wechseln, Statistik und Zwischenstand, Aufnahmen zurücknehmen.
   */
  function openMenu() {
    const box = h('div', { class: 'stack gamemenu' });
    const x01 = session.state.mode.id === 'x01';
    const toggle = (key, label, note, extra = {}) => {
      const on = getSettings()[key] !== false && !!(getSettings()[key] ?? true);
      return h('div', { class: 'list-item' },
        h('span', { class: 'name' }, label, note ? h('div', { class: 'dim', style: { fontSize: '13px' } }, note) : null),
        h('button', { class: `chip ${on ? 'on' : ''}`, onclick: () => { updateSettings({ [key]: !on, ...(on ? {} : extra) }); fill(); draw(); } }, on ? 'An' : 'Aus'));
    };
    const fill = () => {
      const st = getSettings();
      // Eingabe: Pro Dart / Scheibe / Summe (Summe nur bei X01); mit Kamera: Kamera aus – Handeingabe
      const inputs = [['dart', '🎯 Pro Dart'], ['board', '⭕ Scheibe'], ...(supportsTotal ? [['total', '🔢 Summe']] : [])];
      const hasTurns = derive(session.match).legs.some((l) => l.turns.length);
      box.replaceChildren(
        // Kopf bleibt beim Scrollen oben stehen: ✕ schließt das Menü und es geht direkt im Spiel weiter
        h('div', { class: 'sheethead' }, h('h2', {}, 'Menü'), h('button', { class: 'iconbtn', 'aria-label': 'Menü schließen', onclick: () => s.close() }, '✕')),
        h('div', { class: 'menusec' }, '🔊 Ansage'),
        toggle('quiet', 'Ruhe-Modus', 'Gar nichts ansagen (auch 🔇 oben rechts)'),
        h('label', { class: 'field' }, h('span', {}, 'Stimme / Sprache'),
          h('select', {
            onchange: (e) => {
              const k = e.target.value;
              const cur = SPEECH_LANGS.find(([kk]) => kk === getSettings().speechLang) || SPEECH_LANGS[0];
              // Stimme nur behalten, wenn die Stimmen-Sprache gleich bleibt
              updateSettings({ speechLang: k, ...(voiceLangOf(k) === voiceLangOf(cur[0]) ? {} : { voiceURI: null }) });
              window.speechSynthesis && window.speechSynthesis.cancel();
              say(speechText().test);
            },
          }, [...new Set(SPEECH_LANGS.map(([, , g]) => g))].map((g) => h('optgroup', { label: g || 'Weitere' },
            SPEECH_LANGS.filter(([, , gg]) => gg === g).map(([k, label]) => h('option', { value: k, selected: k === st.speechLang }, label)))))),
        h('div', { class: 'list-item' }, h('span', { class: 'name' }, 'Lautstärke'),
          h('input', { type: 'range', min: 0.1, max: 1, step: 0.1, value: st.speechVolume ?? 1, style: { maxWidth: '180px' }, onchange: (e) => { updateSettings({ speechVolume: +e.target.value }); say(speechText().test, { interrupt: true }); } })),
        h('div', { class: 'seg', style: { gridTemplateColumns: 'repeat(3, 1fr)' } }, [[0.85, '🐢 Langsam'], [1, 'Normal'], [1.2, '🐇 Schnell']].map(([v, label]) => h('button', {
          class: (st.speechRate || 1) === v ? 'on' : '', onclick: () => { updateSettings({ speechRate: v }); say(speechText().test, { interrupt: true }); fill(); },
        }, label))),
        toggle('announceDart', 'Jeden Dart ansagen', '„Triple 20“'),
        toggle('announceTurn', 'Summe ansagen', '„180“'),
        x01 ? toggle('announceRest', 'Rest ansagen', '„Rest 141“') : null,
        x01 ? toggle('announceRequire', 'Rest vor dem Wurf ansagen', 'Nur wenn auscheckbar: „Rest 80“') : null,
        toggle('quips', 'Witzige Sprüche', 'Bei 180, Überwerfen, 0 Punkten, Game shot'),
        st.quips !== false ? toggle('quipUnlocks', 'Freischaltbare Sprüche', 'Eigene Sprüche je Spieler nach Rang und Meilensteinen – aus: nur die Standard-Sprüche') : null,
        st.quips !== false ? h('div', { class: 'seg', style: { gridTemplateColumns: 'repeat(3, 1fr)' } }, [['rare', 'Sprüche selten'], ['normal', 'normal'], ['often', 'oft']].map(([k, label]) => h('button', {
          class: (QUIP_RATES.includes(st.quipRate) ? st.quipRate : 'normal') === k ? 'on' : '', onclick: () => { updateSettings({ quipRate: k }); fill(); },
        }, label))) : null,
        toggle('taunts', 'Sticheleien bei Formtief'),
        st.taunts !== false ? toggle('tauntSmart', 'Sticheleien mit Rang und Rivalen', 'Kennen Rang und Duell-Bilanz – aus: nur die allgemeinen Sticheleien') : null,
        st.taunts !== false ? h('div', { class: 'seg', style: { gridTemplateColumns: 'repeat(3, 1fr)' } }, [['mild', 'Härte: mild'], ['normal', 'normal'], ['brutal', 'brutal']].map(([k, label]) => h('button', {
          class: (TAUNT_LEVELS.includes(st.tauntLevel) ? st.tauntLevel : 'normal') === k ? 'on' : '', onclick: () => { updateSettings({ tauntLevel: k }); fill(); },
        }, label))) : null,
        // Einlauf-Ansage beim Spielstart (gilt ab dem nächsten Spiel)
        h('div', { class: 'seg', style: { gridTemplateColumns: 'repeat(3, 1fr)' } }, [['off', 'Einlauf: aus'], ['short', 'kurz'], ['full', 'voll']].map(([k, label]) => h('button', {
          class: (INTRO_MODES.includes(st.intro) ? st.intro : 'short') === k ? 'on' : '', onclick: () => { updateSettings({ intro: k }); fill(); },
        }, label))),
        x01 ? h('div', { class: 'menusec' }, '🎯 Checkout') : null,
        x01 ? toggle('checkoutHint', 'Checkout-Weg anzeigen', 'z. B. T20 T19 D12 unter der Aufnahme') : null,
        x01 ? toggle('announceCheckout', 'Checkout-Weg ansagen', '„Rest 80 – Triple 20, Doppel 10“ (schaltet „Rest vor dem Wurf“ mit ein)', { announceRequire: true }) : null,
        h('div', { class: 'menusec' }, '⌨️ Eingabe'),
        useCamera
          ? h('button', { class: 'btn', onclick: () => { s.close(); askManualInput(); } }, '📷 Kamera aus – Handeingabe')
          : h('div', { class: 'seg', style: { gridTemplateColumns: `repeat(${inputs.length}, 1fr)` } }, inputs.map(([k, label]) => h('button', {
            class: baseInput === k ? 'on' : '', onclick: () => { if (k !== baseInput) { switchToManual(k); autoFinishInput(); toast(`Eingabe: ${label}`, 1200); } fill(); },
          }, label))),
        // Summen-Eingabe genauer machen: Doppel nachfragen (Standard an) und „Im Finish pro Dart“ für dieses Spiel
        !useCamera && baseInput === 'total' && x01 ? toggle('askDoubleTargets', 'Nachfragen: Auf welche Doppel?', 'Wenn nicht eindeutig ist, auf welche Doppel du geworfen hast – Dart für Dart. Aus: nur Eindeutiges zählt') : null,
        !useCamera && baseInput === 'total' && x01 ? h('div', { class: 'list-item' },
          h('span', { class: 'name' }, 'Im Finish pro Dart', h('div', { class: 'dim', style: { fontSize: '13px' } }, 'Sobald ein Dart aufs Doppel gehen kann, jeden Dart einzeln eintippen – danach wieder Summe. Gilt für dieses Spiel')),
          h('button', {
            class: `chip ${finishDartOn() ? 'on' : ''}`,
            onclick: () => {
              session.match.finishDart = !finishDartOn();
              updateSettings({ finishDart: session.match.finishDart }); // nächstes Spiel startet mit dieser Wahl
              session.set(session.match, 'input', {});
              autoFinishInput();
              fill();
            },
          }, finishDartOn() ? 'An' : 'Aus')) : null,
        useCamera ? h('button', { class: 'btn', onclick: () => { s.close(); cam && cam.recalibrate(); } }, 'Neu kalibrieren') : null,
        useCamera ? toggle('autoAdvance', 'Automatisch weiter, wenn Board leer') : null,
        h('div', { class: 'menusec' }, '📊 Spiel'),
        training ? null : h('div', { class: 'grid2' },
          h('button', { class: 'btn', onclick: () => liveStatsSheet() }, '📊 Statistik'),
          h('button', { class: 'btn', onclick: () => shareSnapshot() }, '📤 Stand teilen')),
        toggle('nearHints', '🎯 „Fast geschafft“-Hinweise', 'Im Spiel: „Noch 2 bis ‚50× 100+‘“, wenn ein Meilenstein ganz nah ist'),
        hasTurns ? h('button', { class: 'btn', onclick: () => undoSheet(() => s.close()) }, '↶ Zurück zu einer Aufnahme …') : null,
        h('button', { class: 'btn primary', onclick: () => s.close() }, '▶ Weiterspielen'),
        h('button', { class: 'btn', onclick: () => { s.close(); nav.go('home'); } }, 'Pause (Startseite)'),
      h('button', {
        class: 'btn danger',
        onclick: async () => {
          s.close();
          if (await confirmDialog('Spiel abbrechen?', 'Das Spiel wird als abgebrochen gespeichert.', { ok: 'Spiel abbrechen', cancel: 'Weiterspielen', danger: true })) {
            await session.abort();
            nav.go('home');
          }
        },
      }, 'Spiel abbrechen'));
      quietBtn.textContent = st.quiet ? '🔇' : '🔊';
    };
    fill();
    const s = sheet(box);
  }

  /**
   * ☰ › „Zurück zu einer Aufnahme …“: eigene Liste der letzten Aufnahmen, neueste oben, nach Leg gruppiert.
   * Jede Zeile: „Wurf N“ (die wievielte Aufnahme des Spielers im Leg), Spieler, Ergebnis.
   * Antippen nimmt alle Aufnahmen bis einschließlich dieser zurück (danach neu eintragen).
   */
  function undoSheet(closeMenu) {
    const legs = derive(session.match).legs;
    const all = legs.flatMap((l) => {
      const count = {};
      return l.turns.map((t) => ({ ...t, round: (count[t.player] = (count[t.player] || 0) + 1) }));
    });
    const turns = all.slice(-12).reverse();
    const multiLeg = new Set(turns.map((t) => t.legOverall)).size > 1 || legs.length > 1;
    const who = (tr) => `${multiLeg ? `Leg ${tr.legOverall} · ` : ''}Wurf ${tr.round} · ${session.match.playerNames[tr.player]}`;
    const rows = [];
    let lastLeg = null;
    for (const tr of turns) {
      if (multiLeg && tr.legOverall !== lastLeg) { rows.push(h('div', { class: 'menusec' }, `Leg ${tr.legOverall}`)); lastLeg = tr.legOverall; }
      rows.push(h('button', {
        class: 'list-item undorow',
        onclick: async () => {
          const n = session.match.turns.length - tr.index;
          if (!(await confirmDialog('Zurücknehmen?', `${n} Aufnahme${n > 1 ? 'n' : ''} werden zurückgenommen – bis einschließlich ${who(tr)} (${turnShort(tr)}).`, { ok: 'Zurücknehmen' }))) return;
          clearTimeout(botTimer);
          selected = null;
          for (let i = 0; i < n; i++) session.undoTurn();
          sh.close();
          closeMenu();
        },
      }, h('b', { class: 'accent undowurf' }, `Wurf ${tr.round}`), h('span', { class: 'name' }, session.match.playerNames[tr.player]), h('b', { class: 'num' }, turnShort(tr))));
    }
    const sh = sheet(h('div', { class: 'stack' },
      h('div', { class: 'sheethead' }, h('h2', {}, '↶ Zurück zu einer Aufnahme'), h('button', { class: 'iconbtn', 'aria-label': 'Schließen', onclick: () => sh.close() }, '✕')),
      h('div', { class: 'small dim' }, 'Antippen nimmt alle Aufnahmen bis einschließlich dieser zurück – danach neu eintragen. „Wurf“ = die wievielte Aufnahme des Spielers im Leg.'),
      rows,
      all.length > turns.length ? h('div', { class: 'small dim' }, `Die letzten ${turns.length} Aufnahmen.`) : null,
      h('button', { class: 'btn primary', onclick: () => sh.close() }, 'Zurück zum Menü')));
  }

  /** Kurztext einer Aufnahme für die Liste im Menü: „60“, „Bust“, „Check 40“. */
  function turnShort(tr) {
    const ev = tr.ev || {};
    if (ev.bust) return 'Überworfen';
    if (ev.finished) return `Check ${ev.points ?? ''}`.trim();
    return ev.points != null ? String(ev.points) : tr.darts.map(hitLabel).join(' ');
  }

  /** 📊 im Menü: Statistik dieses Spiels je Spieler (X01: Average, Leg-Average, First 9, Höchste, 180er, Doppelquote). */
  function liveStatsSheet() {
    const m = session.match;
    const rows = throwRows(m);
    const legNo = session.state.legOverall;
    const pct = (v) => `${Math.round(v * 100)} %`;
    const lines = m.players.map((pid, i) => {
      const own = rows.filter((r) => r.playerId === pid);
      if (cricket) { const c = cricketStats(own); return [m.playerNames[i], [['MPR', c.turns ? c.mpr.toFixed(2) : '–'], ['Aufnahmen', c.turns]]]; }
      const a = playerStats(own);
      const l = playerStats(own.filter((r) => r.legOverall === legNo));
      return [m.playerNames[i], [['Ø Spiel', a.darts ? a.average.toFixed(1) : '–'], ['Ø dieses Leg', l.darts ? l.average.toFixed(1) : '–'], ['First 9', a.first9 ? a.first9.toFixed(1) : '–'],
        ['Höchste', a.highest || '–'], ['180 / 140+ / 100+', `${a.c180} / ${a.c140} / ${a.c100}`], ['Doppelquote', a.checkoutAttempts ? `${pct(a.checkoutRate)} (${a.checkouts}/${a.checkoutAttempts})` : '–'],
        ['Höchstes Finish', a.highestCheckout || '–'], ['Darts', a.darts]]];
    });
    const sh = sheet(h('div', { class: 'stack' },
      h('h2', {}, '📊 Dieses Spiel'),
      h('div', { class: 'livestats', style: { gridTemplateColumns: `auto repeat(${m.players.length}, 1fr)` } },
        h('span', {}), lines.map(([n]) => h('b', { class: 'lsname' }, n)),
        lines[0][1].map(([label], r) => [h('span', { class: 'dim' }, label), lines.map(([, vals]) => h('span', { class: 'num' }, String(vals[r][1])))])),
      h('div', { class: 'small dim' }, 'Nur abgeschlossene Aufnahmen.'),
      h('button', { class: 'btn primary', onclick: () => sh.close() }, 'Zurück zum Spiel')));
  }

  /** 📤 im Menü: Zwischenstand als Bild teilen (Stand, Legs/Sets, Average). */
  function shareSnapshot() {
    const m = session.match;
    const st = session.state;
    const sets = m.format.setsBestOf > 1;
    const rows = throwRows(m);
    shareCard(m.playerNames.join(' vs. '), `Zwischenstand · ${st.mode.describe(m.options)} · Leg ${st.legInSet}`, [{
      title: sets ? `Sets ${st.setsWon.join(' : ')} · Legs ${st.legsWon.join(' : ')}` : `Legs ${st.legsWon.join(' : ')}`,
      lines: m.players.map((pid, i) => {
        const a = playerStats(rows.filter((r) => r.playerId === pid));
        return `${m.playerNames[i]}: ${st.mode.id === 'x01' ? `Rest ${st.scores[i]}` : ''}${a.darts ? ` · Ø ${a.average.toFixed(1)}` : ''}`;
      }),
    }], 'madhouse-zwischenstand.png').catch((e) => toast(e.message));
  }

  // ---------- Kamera (Stufe 3) ----------
  async function startCamera() {
    const calibration = lsGet('calibration', null);
    if (!calibration) { switchToManual(inputMode); toast('Keine Kalibrierung – nur Handeingabe.'); return; }
    try {
      const { CameraGame } = await import('../../vision/cameraGame.js');
      if (disposed) return;
      cam = new CameraGame({
        container: camPanel,
        statusEl,
        alertEl,
        calibration,
        session,
        onHit: (hit, info) => { if (botTurn()) return; unlock(); session.addDart(hit, 'camera', info); }, // Darts des Computers gibt es nicht am Board
        onTapHit: (hit) => enter(hit, 'manual'),
        onBoardEmpty: () => { if (!botTurn() && getSettings().autoAdvance && session.state.openTurnIndex >= 0) doNext('auto'); },
        onRecalibrate: () => nav.go('calibrate', { mode: 'full', then: 'game', thenParams: { match: session.match, camera: true } }),
        onBullOff: (winnerIdx) => {
          session.match.firstStarter = winnerIdx;
          session.set(session.match, 'starter', {});
          say(speechText().next(session.match.playerNames[winnerIdx]));
          banner(`${session.match.playerNames[winnerIdx]} beginnt`, 2000);
        },
      });
      await cam.start({ bullOff: session.match.starterMethod === 'bull' && session.match.turns.length === 0 });
    } catch (e) {
      console.error(e);
      if (disposed) return;
      switchToManual(inputMode);
      toast('Kamera konnte nicht gestartet werden – weiter mit Handeingabe.', 4000);
    }
  }

  // Kamera funktioniert nicht: einmalig auf Handeingabe wechseln (einzige Ausnahme von der festen Eingabeart)
  function askManualInput() {
    const opts = [['dart', 'Pro Dart'], ['board', 'Scheibe'], ...(supportsTotal ? [['total', 'Summe']] : [])];
    const s = sheet(h('div', { class: 'stack' },
      h('h2', {}, 'Weiter mit Handeingabe'),
      h('p', { class: 'dim', style: { margin: 0 } }, 'Die Kamera wird für dieses Spiel ausgeschaltet.'),
      opts.map(([k, label]) => h('button', { class: k === inputMode ? 'btn primary' : 'btn', onclick: () => { s.close(); switchToManual(k); } }, label)),
      h('button', { class: 'btn ghost', onclick: () => s.close() }, 'Abbrechen'),
    ));
  }

  /**
   * „Im Finish pro Dart“ (je Spieler, Standard aus): Bei Summen-Eingabe schaltet die Tastatur am Anfang einer Aufnahme
   * auf Pro-Dart um, sobald in dieser Aufnahme ein Dart aufs Doppel gehen kann – danach wieder zurück auf Summe.
   * So ist jeder Versuch auf jedes Doppel genau erfasst. Gespeichert wird nur „Summe“ als Eingabe des Spiels.
   */
  const finishDartOn = () => !!session.match.finishDart;
  function autoFinishInput() {
    if (useCamera || baseInput !== 'total' || !supportsTotal || disposed) return;
    const st = session.state;
    if (st.finished || st.turnDarts.length || botTurn()) return; // nur am Anfang einer Aufnahme umschalten
    const want = !!session.match.options.doubleOut && finishDartOn() && bustDoubleDarts(st.turnEval.startRemaining) > 0;
    const next = want ? 'dart' : 'total';
    if (next === inputMode) return;
    inputMode = next;
    typed = '';
    selected = null;
    drawPad();
    if (want) toast('🎯 Finish – Eingabe pro Dart', 1200);
  }

  function switchToManual(kind) {
    if (cam) { cam.stop(); cam = null; }
    import('../../vision/camera.js').then(({ camera }) => camera.stop()).catch(() => {}); // Kamera freigeben (Akku)
    useCamera = false;
    inputMode = kind === 'total' && !supportsTotal ? 'dart' : kind;
    session.match.camera = false;
    session.match.inputMode = inputMode;
    baseInput = inputMode;
    camPanel.replaceChildren();
    screen.classList.remove('is-cam');
    alertEl.classList.add('hidden');
    statusEl.classList.add('hidden'); // Statuszeile nur für die Kamera
    padOpen = true;
    selected = null;
    typed = '';
    session.set(session.match, 'input', {});
    drawPad();
  }

  drawPad();
  draw();
  updateAverages();
  autoFinishInput();
  if (useCamera) startCamera();
  else statusEl.classList.add('hidden'); // Statuszeile nur für die Kamera

  // Match sofort lokal sichern
  session.set(session.match, 'init', {});

  // Live-Turnier: Hat die Turnierleitung dieses Handy abgemeldet (z. B. weil ein neues Handy das Spiel weiterführt),
  // das Spiel hier beenden – sonst würde dieses Handy den Stand des neuen überschreiben. Prüfung alle 10 Sekunden.
  const kickTimer = session.match.liveBoard && session.match.tournament ? setInterval(async () => {
    try {
      const st = await liveState();
      if (disposed) return;
      const t = st.tournament;
      // Turnierleitung hat das Spiel gestoppt („Neu starten“, „Später spielen“, Ergebnis am PC) oder an ein anderes
      // Board verlegt: hier beenden, Board behalten (das Handy zeigt dann den nächsten Aufruf)
      const call = t && t.calls && session.match.tournament ? t.calls[session.match.tournament.game] : null;
      const stopped = !!(t && t.stopped && t.stopped[session.match.id]);
      const moved = !!(call && call.board && call.board !== session.match.liveBoard);
      if (stopped || moved) {
        clearInterval(kickTimer);
        lsSet('activeMatch', null);
        toast(stopped ? '⏹ Die Turnierleitung hat dieses Spiel beendet bzw. neu angesetzt.' : `↔ Das Spiel wurde an Board ${call.board} verlegt – dort mit „Weiterspielen“ fortsetzen.`, 5000);
        nav.go('board');
        return;
      }
      if (!isKicked(t, { board: session.match.liveBoard, id: deviceId() })) return;
      clearInterval(kickTimer);
      lsSet('activeMatch', null);
      await leaveBoard();
      toast('📴 Die Turnierleitung hat dieses Handy abgemeldet – das Spiel läuft auf einem anderen Handy weiter.', 5000);
      nav.go('home');
    } catch { /* keine Verbindung: später erneut */ }
  }, 5000) : null;

  return () => {
    disposed = true;
    introOpen = false; stopIntro();
    clearTimeout(botTimer);
    clearInterval(kickTimer);
    landscape.removeEventListener?.('change', placeActions);
    keepAwake(false);
    if (cam) cam.stop();
  };
}
