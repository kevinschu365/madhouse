import { h, toast, promptDialog } from '../dom.js';
import { getPlayers, addPlayer, getSettings, updateSettings, displayName, newGuest } from '../../core/settings.js';
import { lsGet } from '../../core/storage.js';
import { unlock } from '../../audio/speech.js';
import { getMode } from '../../rules/index.js';

const MODES = [['x01', 'X01'], ['cricket', 'Cricket'], ['halveit', 'Halve-It'], ['killer', 'Killer'], ['countup', 'Count-Up'], ['baseball', 'Baseball'], ['gotcha', 'Gotcha'], ['scram', 'Scram']];

const MODE_TEXT = {
  x01: 'Double-Out.',
  cricket: 'Cricket 15–20 und Bull. Wer alles geschlossen hat und vorne liegt (oder gleich), gewinnt.',
  cricketCut: 'Cricket 15–20 und Bull. Cut Throat: Deine Punkte bekommt der Gegner, wenig Punkte gewinnen.',
  halveit: 'Halve-It: 9 Runden mit festem Ziel (15, 16, Double, 17, 18, Triple, 19, 20, Bull), Start mit 40 Punkten. Treffer aufs Ziel zählen; kein Treffer in der Runde halbiert deinen Stand. Höchste Punktzahl gewinnt.',
  killer: 'Killer: Jeder bekommt eine Zahl. Triff dein Double, dann bist du Killer. Als Killer kostet jeder Treffer auf das Double eines Gegners ihm ein Leben (dein eigenes kostet dich eins). Der Letzte gewinnt.',
  countup: 'Count-Up: Jeder wirft eine feste Zahl Runden, alle Punkte zählen. Die höchste Summe gewinnt. Gut zum Aufwärmen.',
  baseball: 'Baseball: 9 Innings, im Inning 1 zählt nur die 1, im Inning 2 nur die 2 usw. Single = 1 Run, Double = 2, Triple = 3. Die meisten Runs gewinnen.',
  gotcha: 'Gotcha: Alle zählen von 0 genau auf das Ziel. Landest du genau auf dem Stand eines Gegners, fällt er auf 0 zurück. Drüber = überworfen, die Aufnahme zählt nicht.',
  scram: 'Scram (zu zweit): In Hälfte 1 schließt Spieler 1 die Zahlen 15–20 und Bull mit je einem Treffer, Spieler 2 punktet auf allem, was noch offen ist. Dann Rollentausch. Die meisten Punkte gewinnen (Gleichstand: Spieler 1).',
};

export function render(root, params, nav) {
  const s = getSettings();
  const known = () => getPlayers();
  // Nur echte Spieler. Gegen den Computer wird im Training gespielt (zählt nicht in die Statistik).
  const validId = (id) => known().some((p) => p.id === id);
  const cfg = {
    mode: MODES.some(([k]) => k === s.lastSetup.mode) ? s.lastSetup.mode : 'x01',
    cutThroat: !!s.lastSetup.cutThroat,
    startScore: s.lastSetup.startScore || 501,
    lives: s.lastSetup.lives || 3,
    rounds: s.lastSetup.rounds || 8,
    innings: s.lastSetup.innings || 9,
    target: s.lastSetup.target || 301,
    setsBestOf: s.lastSetup.setsBestOf || 1,
    legsBestOf: s.lastSetup.legsBestOf || 3,
    selected: (s.lastSetup.players || []).filter(validId).slice(0, 6),
    starter: 'p0', // 'p0' … 'p5' | 'bull'
    camera: s.cameraEnabled,
    input: s.inputMode || 'total', // Handeingabe: 'dart' | 'board' | 'total' (Summe nur X01)
    finishDart: !!s.finishDart,     // Summe: im Finish pro Dart (gilt für dieses Spiel, merkt sich die letzte Wahl)
  };
  while (cfg.selected.length < 2) cfg.selected.push(null);
  const body = h('div', { class: 'stack', style: { maxWidth: '560px', margin: '0 auto' } });

  // Auswahlfeld mit Beschriftung; values = [[Wert, Text], …]
  const dropdown = (label, values, current, onPick) => h('label', { class: 'field' }, h('span', {}, label),
    h('select', { onchange: (e) => onPick(e.target.value) },
      values.map(([v, text]) => h('option', { value: String(v), selected: String(v) === String(current) }, text))));

  const maxPlayers = () => getMode(cfg.mode).maxPlayers || 2;
  const guests = []; // Gäste dieses Spiels (ohne Statistik, siehe core/settings.js)
  const nameOf = (id, i) => known().find((p) => p.id === id)?.name || guests.find((g) => g.id === id)?.name || `Spieler ${i + 1}`;

  const NEW = '__neu';
  const GUEST = '__gast';
  const pickPlayer = async (slot, value) => {
    if (value === GUEST) {
      const taken = guests.map((g) => g.name);
      const n = await promptDialog('Gast (ohne Statistik)', newGuest('', taken).name, { ok: 'Mitspielen', placeholder: 'Name' });
      if (n != null) { const g = newGuest(n, taken); guests.push(g); value = g.id; } else value = null;
    }
    if (value === NEW) {
      const n = await promptDialog('Neuer Spieler', '', { ok: 'Anlegen', placeholder: 'Name' });
      if (n != null) {
        try { value = addPlayer(n).id; } catch (e) { toast(e.message); value = null; }
      } else value = null;
    }
    // Gleicher Spieler auf zwei Plätzen -> Plätze tauschen
    const other = cfg.selected.findIndex((id, i) => i !== slot && id && id === value);
    if (other >= 0) cfg.selected[other] = cfg.selected[slot] || null;
    cfg.selected[slot] = value || null;
    draw();
  };

  const draw = () => {
    body.replaceChildren();
    const players = known();
    const hasCal = !!lsGet('calibration', null);
    const max = maxPlayers();
    if (cfg.selected.length > max) cfg.selected = cfg.selected.slice(0, max);
    const sel = cfg.selected;
    const playerOptions = [['', '– wählen –'], ...players.map((p) => [p.id, displayName(p, players)]),
      ...guests.map((g) => [g.id, `👤 ${g.name} (Gast)`]), [NEW, '+ Neuer Spieler …'], [GUEST, '+ Gast (ohne Statistik) …']];
    const ready = sel.length >= 2 && sel.every(Boolean) && new Set(sel).size === sel.length;
    const twoPlayers = sel.length === 2;
    if (cfg.starter === 'bull' && !(cfg.camera && twoPlayers)) cfg.starter = 'p0';
    if (parseInt(cfg.starter.slice(1), 10) >= sel.length) cfg.starter = 'p0';
    // Summe gibt es nur bei X01; die gespeicherte Vorliebe bleibt für das nächste X01-Spiel erhalten
    const input = cfg.input === 'total' && cfg.mode !== 'x01' ? 'dart' : cfg.input;
    const inputOptions = [['camera', 'Kamera'], ['dart', 'Pro Dart'], ['board', 'Scheibe'], ...(cfg.mode === 'x01' ? [['total', 'Summe']] : [])];

    const playerRows = sel.map((id, i) => h('div', { class: 'playerrow' },
      dropdown(`Spieler ${i + 1}`, playerOptions, id || '', (v) => pickPlayer(i, v)),
      sel.length > 2 ? h('button', { class: 'iconbtn', 'aria-label': 'Entfernen', onclick: () => { sel.splice(i, 1); draw(); } }, '✕') : null,
    ));
    const modeOption = {
      x01: () => dropdown('Startwert', [301, 501, 701].map((v) => [v, String(v)]), cfg.startScore, (v) => { cfg.startScore = +v; }),
      cricket: () => dropdown('Variante', [['0', 'Standard'], ['1', 'Cut Throat']], cfg.cutThroat ? '1' : '0', (v) => { cfg.cutThroat = v === '1'; draw(); }),
      halveit: () => null,
      killer: () => dropdown('Leben', [3, 5].map((v) => [v, String(v)]), cfg.lives, (v) => { cfg.lives = +v; }),
      countup: () => dropdown('Runden', [5, 8, 10].map((v) => [v, String(v)]), cfg.rounds, (v) => { cfg.rounds = +v; }),
      baseball: () => dropdown('Innings', [5, 9].map((v) => [v, String(v)]), cfg.innings, (v) => { cfg.innings = +v; }),
      gotcha: () => dropdown('Ziel', [201, 301, 501].map((v) => [v, String(v)]), cfg.target, (v) => { cfg.target = +v; }),
      scram: () => null,
    }[cfg.mode]();

    // ⭐ Favoriten: gespeicherte Einstellungen (Spiel, Format, Spieler, Eingabe) mit einem Tipp übernehmen
    const favs = getSettings().favorites || [];
    const FAV_KEYS = ['mode', 'cutThroat', 'startScore', 'lives', 'rounds', 'innings', 'target', 'setsBestOf', 'legsBestOf', 'camera', 'input'];
    const applyFav = (f) => {
      for (const k of FAV_KEYS) if (f.cfg[k] !== undefined) cfg[k] = f.cfg[k];
      cfg.selected = (f.cfg.players || []).filter(validId).slice(0, 6);
      while (cfg.selected.length < 2) cfg.selected.push(null);
      cfg.starter = 'p0';
      draw();
      toast(`⭐ ${f.name}`, 1200);
    };
    const saveFav = async () => {
      const players = sel.filter((id) => id && validId(id));
      const auto = `${MODES.find(([k]) => k === cfg.mode)?.[1] || cfg.mode}${cfg.mode === 'x01' ? ` ${cfg.startScore}` : ''} · ${cfg.legsBestOf > 1 ? `Bo${cfg.legsBestOf}` : '1 Leg'}${players.length ? ` · ${players.map((id, i) => nameOf(id, i)).join(' vs. ')}` : ''}`;
      const name = await promptDialog('Als Favorit speichern', auto, { ok: 'Speichern', placeholder: 'Name' });
      if (name == null) return;
      const c = Object.fromEntries(FAV_KEYS.map((k) => [k, cfg[k]]));
      updateSettings({ favorites: [...favs, { id: `f${Date.now()}`, name: name.trim() || auto, cfg: { ...c, players } }].slice(-8) });
      draw();
      toast('⭐ Favorit gespeichert');
    };
    const delFav = (f) => { updateSettings({ favorites: favs.filter((x) => x.id !== f.id) }); draw(); };

    body.append(
      h('div', { class: 'topbar' }, h('button', { class: 'iconbtn', onclick: () => nav.go('home') }, '‹'), h('h1', {}, 'Neues Spiel')),
      favs.length ? h('div', { class: 'favrow' }, favs.map((f) => h('div', { class: 'favchip' },
        h('button', { class: 'favgo', onclick: () => applyFav(f) }, `⭐ ${f.name}`),
        h('button', { class: 'favdel', title: 'Favorit löschen', 'aria-label': 'Favorit löschen', onclick: () => delFav(f) }, '✕')))) : null,
      h('div', { class: 'card' },
        // Spiel als Auswahlfeld (es sind zu viele für eine Knopfreihe), im selben Stil wie die Felder darunter
        dropdown('Spiel', MODES, cfg.mode, (v) => { cfg.mode = v; draw(); }),
        h('div', { class: 'players-setup' }, playerRows),
        sel.length < max ? h('button', { class: 'btn ghost', style: { minHeight: '44px', fontSize: '16px', margin: '4px 0' }, onclick: () => { sel.push(null); draw(); } }, '+ Spieler') : null,
        h('div', { class: 'grid3' },
          modeOption,
          dropdown('Sets', [1, 3, 5, 7].map((v) => [v, v === 1 ? 'Keine' : `Best of ${v}`]), cfg.setsBestOf, (v) => { cfg.setsBestOf = +v; draw(); }),
          dropdown(cfg.setsBestOf > 1 ? 'Legs pro Set' : 'Legs', [1, 3, 5, 7, 9, 11].map((v) => [v, v === 1 ? '1 Leg' : `Best of ${v}`]), cfg.legsBestOf, (v) => { cfg.legsBestOf = +v; }),
        ),
        h('div', { class: 'grid2' },
          dropdown('Wer beginnt?', [...sel.map((id, i) => [`p${i}`, nameOf(id, i)]), ...(cfg.camera && twoPlayers ? [['bull', 'Ausbullen (Kamera)']] : [])], cfg.starter, (v) => { cfg.starter = v; }),
          dropdown('Eingabe', inputOptions, cfg.camera ? 'camera' : input, (v) => { cfg.camera = v === 'camera'; if (!cfg.camera) cfg.input = v; draw(); }),
        ),
        // Summen-Eingabe bei X01: auf Wunsch im Finish jeden Dart einzeln (genaueste Doppel-Statistik)
        !cfg.camera && input === 'total' && cfg.mode === 'x01' ? h('div', { class: 'list-item' },
          h('span', { class: 'name' }, 'Im Finish pro Dart', h('div', { class: 'dim', style: { fontSize: '13px' } }, 'Sobald ein Dart aufs Doppel gehen kann, jeden Dart einzeln eintippen – danach wieder Summe. Gilt für dieses Spiel')),
          h('button', { class: `chip ${cfg.finishDart ? 'on' : ''}`, onclick: () => { cfg.finishDart = !cfg.finishDart; draw(); } }, cfg.finishDart ? 'An' : 'Aus')) : null,
        h('p', { class: 'dim', style: { margin: '4px 0 0', fontSize: '14px' } },
          cfg.mode === 'cricket' && cfg.cutThroat ? MODE_TEXT.cricketCut : MODE_TEXT[cfg.mode],
          ' Wer das Leg beginnt, wechselt nach jedem Leg.',
          cfg.camera ? ' Korrekturen per Zahlenfeld; fällt die Kamera aus, kannst du im Menü auf Handeingabe wechseln.' : ' Die Eingabe kannst du im Spiel über ☰ wechseln.',
          cfg.camera && !hasCal ? ' Noch keine Kalibrierung – sie kommt vor dem Spiel.' : ''),
        h('p', { class: 'dim', style: { margin: '6px 0 0', fontSize: '14px' } }, '🤖 Gegen den Computer spielst du im Training – das zählt nicht in deine Statistik.'),
      ),
      h('button', {
        class: 'btn primary', style: { minHeight: '64px', fontSize: '22px' },
        disabled: !ready,
        onclick: () => {
          unlock(); // iOS: Sprachausgabe durch diesen Tipp freischalten
          updateSettings({
            lastSetup: { ...s.lastSetup, mode: cfg.mode, cutThroat: cfg.cutThroat, startScore: cfg.startScore, lives: cfg.lives, rounds: cfg.rounds, innings: cfg.innings, target: cfg.target, setsBestOf: cfg.setsBestOf, legsBestOf: cfg.legsBestOf, players: sel.slice() },
            cameraEnabled: cfg.camera, inputMode: cfg.input, finishDart: cfg.finishDart,
          });
          const options = {
            x01: { startScore: cfg.startScore, doubleOut: true },
            cricket: { cutThroat: cfg.cutThroat },
            halveit: {},
            killer: { lives: cfg.lives },
            countup: { rounds: cfg.rounds },
            baseball: { innings: cfg.innings },
            gotcha: { target: cfg.target },
            scram: {},
          }[cfg.mode];
          const gameParams = {
            setup: {
              mode: cfg.mode,
              options,
              players: sel.slice(),
              playerNames: sel.map((id, i) => nameOf(id, i)),
              setsBestOf: cfg.setsBestOf,
              legsBestOf: cfg.legsBestOf,
              firstStarter: cfg.starter === 'bull' ? 0 : parseInt(cfg.starter.slice(1), 10),
              starterMethod: cfg.starter === 'bull' ? 'bull' : 'tap',
            },
            camera: cfg.camera,
            inputMode: input,
            finishDart: !cfg.camera && input === 'total' && cfg.mode === 'x01' && cfg.finishDart,
          };
          if (cfg.camera) nav.go('calibrate', { mode: 'quickcheck', then: 'game', thenParams: gameParams });
          else nav.go('game', gameParams);
        },
      }, ready ? 'Spiel starten' : 'Spieler wählen'),
      h('button', { class: 'btn ghost', onclick: saveFav }, '☆ Diese Einstellungen als Favorit speichern'),
    );
  };
  draw();
  root.appendChild(body);
}
