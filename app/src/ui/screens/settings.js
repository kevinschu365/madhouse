import { h, toast, confirmDialog, promptDialog } from '../dom.js';
import { getSettings, updateSettings, reloadSettings, getPlayers, displayName, setStreakShield } from '../../core/settings.js';
import { availableVoices, unlock, speechSupported, announceTurn, say, t, voiceLangOf, SPEECH_LANGS, QUIP_RATES, TAUNT_LEVELS } from '../../audio/speech.js';
import { INTRO_MODES } from '../../audio/intro.js';
import { exportAll, importAll, wipeAll, offerFile, dbGetAll } from '../../core/storage.js';
import { wakeLockSupported } from '../../core/wakelock.js';
import { BRAND, APP_VERSION } from '../../config.js';
import { showChangelog } from '../../changelog.js';
import { offerSync, syncImportButton } from '../syncUi.js';
import { importSync, SYNC_FORMAT } from '../../core/sync.js';
import { listCameras } from '../../vision/camera.js';
import { groupCode, syncGroup, setGroupCode, isFounder, shareMode, canShareCode, foundGroup, joinGroup, setShareMode, setFounderKey, groupName, cleanGroupName, setGroupName, createInvite, showInvite, renewGroup } from '../../core/groupSync.js';
import { showCode, cloudEnabled } from '../../core/cloud.js';

// Menüpunkte der Einstellungen; cards = Überschriften der Karten, die auf der Unterseite erscheinen
const SECTIONS = [
  { id: 'phone', icon: '📱', title: 'Dieses Handy & Startseite', note: 'Wer bin ich, was zeigt die Startseite, Serien-Schutz', cards: ['Dieses Handy'] },
  { id: 'voice', icon: '🔊', title: 'Ansagen & Töne', note: 'Stimme, Dialekt, Sprüche, Warntöne', cards: ['Ansage'] },
  { id: 'camera', icon: '📷', title: 'Kamera & Geräte-Check', note: 'Erkennung, Diagnose, Kalibrierung, Gerät', cards: ['Kamera', 'Geräte-Check'] },
  { id: 'tour', icon: '🏆', title: 'Turnier & Live', note: 'Schreiber, Highlights, Handys, Zeitplan', cards: ['Turnier & Live'] },
  { id: 'data', icon: '💾', title: 'Abgleich & Sicherung', note: 'Zweites Handy, Sicherung, Daten löschen', cards: ['Gruppe online', 'Handys abgleichen', 'Daten'] },
];

export function render(root, params, nav) {
  const body = h('div', { class: 'stack', style: { maxWidth: '560px', margin: '0 auto' } });
  root.appendChild(body);
  let page = params.page || null; // offene Unterseite (SECTIONS.id) oder null = Menü

  const toggle = (key, label, note) => {
    const s = getSettings();
    return h('div', { class: 'list-item' },
      h('span', { class: 'name' }, label, note ? h('div', { class: 'dim', style: { fontSize: '13px' } }, note) : null),
      h('button', { class: `chip ${s[key] ? 'on' : ''}`, onclick: () => { updateSettings({ [key]: !s[key] }); draw(); } }, s[key] ? 'An' : 'Aus'));
  };

  const draw = async () => {
    const s = getSettings();
    const voices = availableVoices(voiceLangOf(s.speechLang));
    const imgCount = (await dbGetAll('images').catch(() => [])).length;
    body.replaceChildren(
      h('div', { class: 'topbar' }, h('button', { class: 'iconbtn', onclick: () => nav.go('home') }, '‹'), h('h1', {}, 'Einstellungen')),
      // Menü: was früher als einzelne Knöpfe auf der Startseite lag
      h('div', { class: 'setmenu' },
        h('button', { class: 'btn bigtile', onclick: () => nav.go('players', { back: 'settings' }) }, h('span', { class: 'tileicon' }, '👥'), 'Spieler'),
        h('button', { class: 'btn bigtile', onclick: () => nav.go('calibrate', { back: 'settings' }) }, h('span', { class: 'tileicon' }, '📷'), 'Kamera kalibrieren'),
        h('button', { class: 'btn bigtile', onclick: () => nav.go('help', { back: 'settings' }) }, h('span', { class: 'tileicon' }, '📖'), 'Anleitung'),
        h('button', { class: 'btn bigtile', onclick: () => showChangelog() }, h('span', { class: 'tileicon' }, '🆕'), `Was ist neu?`),
        h('button', { class: 'btn bigtile', onclick: () => nav.go('dartwissen', { back: 'settings' }) }, h('span', { class: 'tileicon' }, '🧠'), 'Dartwissen')),

      h('div', { class: 'card stack' },
        h('h3', { style: { margin: 0 } }, 'Dieses Handy'),
        h('label', { class: 'field', style: { margin: 0 } }, h('span', {}, 'Ich bin'),
          h('select', { onchange: (e) => { updateSettings({ ownerId: e.target.value || null }); draw(); } },
            h('option', { value: '' }, '– niemand bestimmtes –'),
            getPlayers().map((p) => h('option', { value: p.id, selected: p.id === s.ownerId }, displayName(p))))),
        h('p', { class: 'dim', style: { margin: 0, fontSize: '14px' } }, 'Die Startseite zeigt dann nur deinen Fortschritt, Statistik und Training starten mit dir. Jedes Handy stellt das für sich ein.'),
        toggle('homeShowWeek', 'Startseite: Aufgaben (Tag und Woche) zeigen'),
        toggle('homeShowProgress', 'Startseite: Fortschritt zeigen'),
        toggle('homeAllPlayers', 'Startseite: alle Spieler zeigen', 'Sonst nur du'),
        // „Wusstest du?“-Kreidetafel: unten (Standard), oben oder aus – das Handbuch bleibt über das Menü oben erreichbar
        h('div', { class: 'list-item', style: { flexDirection: 'column', alignItems: 'stretch', gap: '8px' } },
          h('span', { class: 'name' }, '💡 Startseite: „Wusstest du?“-Tafel', h('div', { class: 'dim', style: { fontSize: '13px' } }, 'Ein Dart-Fakt pro Tag. Das ganze Handbuch gibt es immer unter 🧠 Dartwissen.')),
          h('div', { class: 'chips' }, [['bottom', 'Unten'], ['top', 'Oben'], ['off', 'Aus']].map(([k, l]) =>
            h('button', { class: `chip ${(s.homeFact || 'bottom') === k ? 'on' : ''}`, onclick: () => { updateSettings({ homeFact: k }); draw(); } }, l)))),
        // Serien-Schutz: nur auf Wunsch (Standard aus). Ausschalten nimmt schon gerettete Serien nicht zurück.
        h('div', { class: 'list-item' },
          h('span', { class: 'name' }, '🧊 Serien-Schutz (Joker)', h('div', { class: 'dim', style: { fontSize: '13px' } }, 'Jede Wochen-Medaille bringt einen Joker (höchstens 2). Lässt du einen Spieltag oder eine Woche aus, rettet ein Joker deine Serie. Gilt ab dem Einschalten, nicht rückwirkend.')),
          h('button', { class: `chip ${s.streakShield ? 'on' : ''}`, onclick: () => { setStreakShield(!s.streakShield); toast(!s.streakShield ? '🧊 Serien-Schutz an' : 'Serien-Schutz aus', 1400); draw(); } }, s.streakShield ? 'An' : 'Aus')),
      ),

      cloudEnabled() ? groupCard(draw) : null,

      h('div', { class: 'card stack' },
        h('h3', { style: { margin: 0 } }, '📲 Handys abgleichen'),
        h('p', { class: 'dim', style: { margin: 0, fontSize: '14px' } }, 'So haben alle dieselben Spiele, Würfe und Meilensteine: Auf dem Handy, auf dem gespielt wurde, „Spiele senden“ tippen und per AirDrop oder WhatsApp schicken. Auf dem anderen Handy die Datei sichern und hier „einlesen“. Es wird zusammengeführt, nichts geht verloren. Spieler werden über ihre Nummer erkannt (#12345, siehe Spieler); beim ersten Abgleich über den Namen, danach haben beide Handys dieselbe Nummer. Am besten beide Richtungen einmal.'),
        h('button', { class: 'btn primary', onclick: () => offerSync() }, '📤 Spiele senden'),
        syncImportButton('📥 Spiele vom anderen Handy einlesen', () => draw()),
      ),

      h('div', { class: 'card' },
        h('h3', {}, 'Ansage'),
        h('label', { class: 'field' }, h('span', {}, 'Sprache / Dialekt der Ansage'),
          h('select', {
            onchange: (e) => {
              const l = e.target.value;
              // Gewählte Stimme nur zurücksetzen, wenn die Stimmen-Sprache wechselt (Deutsch <-> Englisch)
              const keepVoice = voiceLangOf(l) === voiceLangOf(s.speechLang);
              updateSettings({ speechLang: l, ...(keepVoice ? {} : { voiceURI: null }) });
              unlock();
              window.speechSynthesis && window.speechSynthesis.cancel();
              say(t().test);
              draw();
            },
          }, [...new Set(SPEECH_LANGS.map(([, , g]) => g))].map((g) => h('optgroup', { label: g },
            SPEECH_LANGS.filter(([, , gg]) => gg === g).map(([k, label]) => h('option', { value: k, selected: k === s.speechLang }, label)))))),
        toggle('quips', 'Witzige Sprüche', 'z. B. bei 180, Überwerfen, 0 Punkten und Game shot'),
        toggle('quipUnlocks', 'Freischaltbare Sprüche', 'Jeder Spieler schaltet mit Rang, Meilensteinen und Wochen-Medaillen eigene Sprüche frei (Meilensteine › 🗣️ Sprüche). Aus: nur die Standard-Sprüche'),
        h('div', { class: 'field' }, h('span', {}, 'Wie oft kommen Sprüche?'),
          h('div', { class: 'seg', style: { gridTemplateColumns: 'repeat(3, 1fr)' } }, [['rare', 'Selten'], ['normal', 'Normal'], ['often', 'Oft']].map(([k, label]) => h('button', {
            class: (QUIP_RATES.includes(s.quipRate) ? s.quipRate : 'normal') === k ? 'on' : '', onclick: () => { updateSettings({ quipRate: k }); draw(); },
          }, label))),
          h('div', { class: 'dim', style: { fontSize: '13px' } }, 'Normal: beim Checkout etwa jedes dritte Mal, beim Match-Gewinn öfter. Nie zwei Sprüche in Folge für denselben Spieler.')),
        toggle('taunts', 'Sticheleien bei Formtief', 'Ab 3 Aufnahmen in Folge unter 40 gibt es einen frechen Kommentar. Aus: gar keine Sticheleien'),
        s.taunts ? toggle('tauntSmart', 'Sticheleien mit Rang und Rivalen', '„Für einen Landesmeister ist das dünn“ oder „Anna führt heute vier zu eins“ – nur für Spieler mit Rang, Rivalen nur im Spiel zu zweit (Meilensteine › 🗣️ Sprüche). Aus: nur die allgemeinen Sticheleien') : null,
        s.taunts ? h('div', { class: 'field' }, h('span', {}, 'Wie hart dürfen Sticheleien sein?'),
          h('div', { class: 'seg', style: { gridTemplateColumns: 'repeat(3, 1fr)' } }, [['mild', 'Mild'], ['normal', 'Normal'], ['brutal', 'Brutal']].map(([k, label]) => h('button', {
            class: (TAUNT_LEVELS.includes(s.tauntLevel) ? s.tauntLevel : 'normal') === k ? 'on' : '', onclick: () => { updateSettings({ tauntLevel: k }); draw(); },
          }, label))),
          h('div', { class: 'dim', style: { fontSize: '13px' } }, 'Mild: nur harmlose. Normal: wie bisher (ab 5 Aufnahmen in Folge härter). Brutal: ab 7 Aufnahmen in Folge richtig frech – nur bei Spielern, die das mit ihrem Rang freigeschaltet haben. Es kommen nie mehr Sticheleien als bisher; bei „Sprüche: selten“ nur etwa jede zweite.')) : null,
        h('div', { class: 'field' }, h('span', {}, 'Einlauf beim Spielstart'),
          h('div', { class: 'seg', style: { gridTemplateColumns: 'repeat(3, 1fr)' } }, [['off', 'Aus'], ['short', 'Kurz'], ['full', 'Voll']].map(([k, label]) => h('button', {
            class: (INTRO_MODES.includes(s.intro) ? s.intro : 'short') === k ? 'on' : '', onclick: () => { updateSettings({ intro: k }); draw(); },
          }, label))),
          h('div', { class: 'dim', style: { fontSize: '13px' } }, 'Stellt die Spieler einmal ganz am Anfang eines neuen Spiels vor (2 bis 4 Spieler, nicht im Training). Kurz: „Stammtisch-Ass Kevin gegen Ligaspieler Anna“. Voll: mit Einleitung, Kampfname und Abend-Krone. Beim zweiten Spiel am selben Abend mit denselben Spielern kommt bei „Voll“ nur noch die Kurzform, bei „Kurz“ nichts mehr. Der erste Dart oder die erste Eingabe bricht den Einlauf sofort ab. Kampfname: Spieler oder Meilensteine.')),
        toggle('say26','„Twenty fucking six“ bei 26', 'Statt „26“ – auf Englisch, auch bei deutscher Ansage'),
        toggle('announceDart', 'Jeden Dart ansagen', '„Triple 20“'),
        toggle('announceTurn', 'Summe der Aufnahme ansagen', '„180“'),
        toggle('announceRest', 'Rest ansagen', '„Rest 141“'),
        toggle('announceRequire', 'Rest vor dem Wurf ansagen', 'Nur wenn auscheckbar: „Rest 80“'),
        s.announceRequire ? toggle('announceRequireName', 'Dabei den Namen sagen', '„Kevin, Rest 80“ statt nur „Rest 80“') : null,
        // auch im Spiel unter ☰ (seit 1.38.0) – hier zum Voreinstellen
        toggle('checkoutHint', 'Checkout-Weg anzeigen', 'z. B. T20 T19 D12 unter der Aufnahme'),
        toggle('announceCheckout', 'Checkout-Weg ansagen', '„Rest 80 – Triple 20, Doppel 10“ (braucht „Rest vor dem Wurf“)'),
        toggle('quiet', 'Ruhe-Modus', 'Im Spiel gar nichts ansagen (auch 🔇 oben rechts im Spiel)'),
        h('label', { class: 'field' }, h('span', {}, `Lautstärke: ${Math.round((s.speechVolume ?? 1) * 100)} %`),
          h('input', { type: 'range', min: '0.1', max: '1', step: '0.1', value: String(s.speechVolume ?? 1), onchange: (e) => { updateSettings({ speechVolume: parseFloat(e.target.value) }); unlock(); say(t().test); draw(); } })),
        h('label', { class: 'field' }, h('span', {}, `Stimme (${voices.length} auf diesem Gerät gefunden)`),
          (() => {
            const sel = h('select', { onchange: (e) => updateSettings({ voiceURI: e.target.value || null }) },
              h('option', { value: '' }, 'Automatisch'),
              voices.map((v) => h('option', { value: v.voiceURI, selected: v.voiceURI === s.voiceURI }, `${v.name} (${v.lang})`)));
            return sel;
          })()),
        h('label', { class: 'field' }, h('span', {}, `Sprechtempo: ${s.speechRate.toFixed(1)}`),
          h('input', { type: 'range', min: '0.6', max: '1.5', step: '0.1', value: String(s.speechRate), onchange: (e) => { updateSettings({ speechRate: parseFloat(e.target.value) }); draw(); } })),
        h('label', { class: 'field' }, h('span', {}, `Stimmlage: ${(s.speechPitch ?? 1) < 0.95 ? 'tiefer' : (s.speechPitch ?? 1) > 1.05 ? 'höher' : 'normal'} (${(s.speechPitch ?? 1).toFixed(1)})`),
          h('input', {
            type: 'range', min: '0.5', max: '1.5', step: '0.1', value: String(s.speechPitch ?? 1),
            onchange: (e) => { updateSettings({ speechPitch: parseFloat(e.target.value) }); unlock(); window.speechSynthesis && window.speechSynthesis.cancel(); say(t().test); draw(); },
          })),
        voiceLangOf(s.speechLang) === 'de' ? h('details', { class: 'dim', style: { fontSize: '14px', margin: '4px 0 10px' } },
          h('summary', {}, 'Männliche Stimme aufs iPhone holen'),
          h('p', {}, 'Die App nutzt die Stimmen des iPhones. So lädst du deutsche Männerstimmen (kostenlos):'),
          h('ol', { style: { paddingLeft: '20px', margin: '6px 0' } },
            h('li', {}, 'iPhone-Einstellungen › Bedienungshilfen › Gesprochene Inhalte › Stimmen'),
            h('li', {}, 'Deutsch antippen'),
            h('li', {}, 'Eine Männerstimme laden, z. B. „Martin“ (am besten „Erweitert“), „Eddy“, „Reed“, „Rocko“ oder „Opa“'),
            h('li', {}, 'Madhouse ganz schließen und neu öffnen, dann oben unter „Stimme“ auswählen')),
          h('p', {}, 'Safari gibt Web-Apps oft nur „Anna“ als deutsche Stimme weiter, egal was geladen ist. Dann: Stimmlage „tiefer“ – oder oben bei „Sprache / Dialekt“ die Gruppe „Deutsch mit Akzent“. Dort sprechen Männerstimmen (Holländer, Franzose, Italiener, Spanier, Engländer) deutsch mit Akzent.')) : null,
        h('label', { class: 'field' }, h('span', {}, `Pause zwischen Summe und Rest: ${(s.restPause ?? 1).toFixed(1)} s`),
          h('input', { type: 'range', min: '0', max: '2.5', step: '0.1', value: String(s.restPause ?? 1), onchange: (e) => { updateSettings({ restPause: parseFloat(e.target.value) }); draw(); } })),
        h('button', {
          class: 'btn',
          onclick: () => {
            unlock();
            window.speechSynthesis && window.speechSynthesis.cancel();
            announceTurn({ points: 180, bust: false, finished: false, remaining: 321 });
          },
        }, 'Ansage testen („180“ … „Rest 321“)'),
        !speechSupported() ? h('p', { class: 'dim' }, 'Dieser Browser bietet keine Sprachausgabe an.') :
          voices.length === 0 ? h('p', { class: 'dim' }, 'Keine passende Stimme gefunden. Auf dem iPhone: Einstellungen › Bedienungshilfen › Gesprochene Inhalte › Stimmen – dort eine Stimme laden (z. B. „Anna (Erweitert)“).') : null,
        toggle('beeps', 'Warntöne', 'z. B. wenn die Kamera das Board verliert'),
      ),

      h('div', { class: 'card' },
        h('h3', {}, 'Kamera'),
        toggle('autoAdvance', 'Automatisch weiter, wenn Board leer'),
        toggle('cameraAi', '🧪 KI-Erkennung (Test)', 'Sucht die Dartspitze mit einem KI-Modell statt per Bildvergleich. Lädt beim ersten Mal ca. 18 MB. Gilt ab dem nächsten Spiel'),
        toggle('cameraDebug', 'Kamera-Diagnose anzeigen', 'Zeile unter dem Kamerabild: Bilder/s, Analysen/s, Bewegung – hilft bei der Fehlersuche'),
        toggle('saveCorrectionImages', 'Bild bei Korrektur speichern', `Für späteres Testmaterial. Gespeichert: ${imgCount}`),
        h('div', { class: 'list-item' }, h('span', { class: 'name' }, 'Leistung', h('div', { class: 'dim', style: { fontSize: '13px' } }, 'Automatisch passt die Bildrate an das Gerät an')),
          h('div', { class: 'chips' }, [['auto', 'Auto'], ['low', 'Sparsam'], ['high', 'Hoch']].map(([k, l]) =>
            h('button', { class: `chip ${s.performance === k ? 'on' : ''}`, onclick: () => { updateSettings({ performance: k }); draw(); } }, l)))),
        h('label', { class: 'field' }, h('span', {}, 'Kamera (nach Wechsel neu kalibrieren)'),
          (() => {
            const sel = h('select', {
              onchange: (e) => { updateSettings({ cameraDeviceId: e.target.value || null }); toast('Kamera geändert – bitte neu kalibrieren.'); },
            }, h('option', { value: '' }, 'Standard-Rückkamera'));
            listCameras().then((cams) => {
              for (const c of cams) sel.appendChild(h('option', { value: c.id, selected: c.id === s.cameraDeviceId }, c.label));
              if (!cams.some((c) => c.label && !/^Kamera \d/.test(c.label))) sel.appendChild(h('option', { disabled: true }, '(Namen erscheinen nach der ersten Kamera-Erlaubnis)'));
            }).catch(() => {});
            return sel;
          })()),
        h('button', { class: 'btn', onclick: () => nav.go('calibrate', { mode: 'full', back: 'settings' }) }, 'Neu kalibrieren'),
      ),

      h('div', { class: 'card' },
        h('h3', {}, 'Turnier & Live'),
        h('p', { class: 'dim', style: { margin: '0 0 6px', fontSize: '13px' } }, 'Gilt für die Turnierleitung am PC (Live-Ansicht).'),
        toggle('tourSound', 'Ansagen am PC', 'Aufrufe, Pausen und Sieger ansagen (auch in der Live-Ansicht oben mit 🔊 / 🔇)'),
        toggle('tourWriter', 'Schreiber ansagen', 'Beim Aufruf: „Schreiber: Nils“ – der Verlierer des letzten Spiels an diesem Board'),
        toggle('tourHighlights', 'Highlights auf dem Fernseher', '180 und Finishes ab 100 groß einblenden'),
        s.tourHighlights ? toggle('tourHighlightSpeech', 'Highlights ansagen', '„180! Kevin an Board 2“') : null,
        toggle('tourOnlyConnected', 'Nur Boards mit verbundenem Handy aufrufen', 'Spiele gehen nur an Boards, an denen gerade ein Handy angemeldet ist'),
        toggle('tourSchedule', 'Zeitplan anzeigen', 'Geschätztes Turnierende aus der bisherigen Spieldauer'),
        toggle('tourDelayWarn', 'Warnung bei Verzögerung', 'Aufgerufenes Spiel nach 5 Minuten noch nicht begonnen: gelb markieren und nochmal ansagen'),
        toggle('tourBeforePause', 'Vor einer geplanten Pause nichts Langes mehr aufrufen', 'Nur Spiele, die nach üblicher Dauer noch vor der Pause fertig werden'),
        toggle('tourPauseEndCalls', 'Pausenende mit den ersten Spielen ansagen', '1 Min. vorher „… Als Erstes: Anna gegen Ben“, danach „Es geht weiter!“'),
        h('p', { class: 'dim', style: { margin: '6px 0 0', fontSize: '13px' } }, 'Weitere Einstellungen (Ruhezeit, Board kurz frei lassen, Kacheln, Lautstärke der Ansagen) in der Turnierleitung unter ⚙️ Ansicht.'),
      ),

      h('div', { class: 'card stack' },
        h('h3', {}, 'Daten (nur auf diesem Gerät)'),
        h('button', { class: 'btn', onclick: () => doExport(false) }, 'Sicherung exportieren'),
        imgCount ? h('button', { class: 'btn', onclick: () => doExport(true) }, `Sicherung inkl. ${imgCount} Korrekturbilder`) : null,
        h('label', { class: 'btn', style: { position: 'relative' } }, 'Sicherung importieren',
          h('input', { type: 'file', accept: '.json,application/json', style: { position: 'absolute', inset: 0, opacity: 0 }, onchange: doImport })),
        h('button', {
          class: 'btn danger',
          onclick: async () => {
            if (await confirmDialog('Alle Daten löschen?', 'Spieler, Matches, Statistik, Kalibrierung und Einstellungen werden gelöscht. Vorher eine Sicherung exportieren!', { ok: 'Alles löschen', danger: true })) {
              await wipeAll(); reloadSettings(); toast('Alle Daten gelöscht'); draw();
            }
          },
        }, 'Alle Daten löschen'),
      ),

      h('div', { class: 'card' },
        h('h3', {}, 'Geräte-Check'),
        ...deviceChecks().map(([k, v]) => h('div', { class: 'list-item' }, h('span', { class: 'name', style: { fontSize: '15px' } }, k), h('span', { class: 'dim', style: { fontSize: '14px', textAlign: 'right' } }, v))),
      ),
    );

    // Unterseiten: Die Hauptseite zeigt nur das Menü; ein Menüpunkt zeigt seine Karten auf einer eigenen Seite.
    const cards = [...body.children].filter((el) => el.classList.contains('card'));
    const sectionOf = (card) => SECTIONS.find((x) => x.cards.some((t) => (card.querySelector('h3')?.textContent || '').includes(t)));
    const top = body.firstElementChild;
    if (!page) {
      for (const c of cards) c.remove();
      body.appendChild(h('div', { class: 'setlist' }, SECTIONS.map((x) => h('button', { class: 'setrow', onclick: () => { page = x.id; window.scrollTo(0, 0); draw(); } },
        h('span', { class: 'seticon' }, x.icon),
        h('span', { class: 'settext' }, h('b', {}, x.title), h('span', { class: 'dim small' }, x.note)),
        h('span', { class: 'dim' }, '›')))));
      body.appendChild(h('p', { class: 'dim small', style: { textAlign: 'center' } }, `${BRAND.name} ${APP_VERSION}`));
    } else {
      const sec = SECTIONS.find((x) => x.id === page);
      body.querySelector('.setmenu')?.remove();
      for (const c of cards) if (sectionOf(c) !== sec) c.remove();
      top.replaceChildren(h('button', { class: 'iconbtn', onclick: () => { page = null; draw(); } }, '‹'), h('h1', {}, `${sec.icon} ${sec.title}`));
    }
  };

  async function doExport(includeImages) {
    try {
      const data = await exportAll({ includeImages });
      const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
      const r = await offerFile(`${BRAND.name.toLowerCase()}-sicherung-${stamp}.json`, JSON.stringify(data));
      if (r !== 'aborted') toast('Sicherung erstellt');
    } catch (e) { toast(`Export fehlgeschlagen: ${e.message}`); }
  }

  async function doImport(e) {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    e.target.value = ''; // dieselbe Datei kann so noch einmal gewählt werden
    try {
      const data = JSON.parse(await file.text());
      // Abgleich-Datei vom anderen Handy hier gewählt? Dann zusammenführen statt ablehnen (nichts wird ersetzt).
      if (data && data.format === SYNC_FORMAT) {
        if (!(await confirmDialog('Abgleich-Datei erkannt', 'Das ist eine Abgleich-Datei vom anderen Handy. Die Spiele werden zu deinen dazugelegt, deine eigenen bleiben erhalten.', { ok: 'Zusammenführen' }))) return;
        const r = await importSync(data);
        toast(`${r.added} neu, ${r.updated} aktualisiert${r.newPlayers.length ? ` · neue Spieler: ${r.newPlayers.join(', ')}` : ''}`);
        draw();
        return;
      }
      if (!(await confirmDialog('Sicherung importieren?', 'Vorhandene Matches und Statistiken werden durch die Sicherung ersetzt.', { ok: 'Importieren' }))) return;
      await importAll(data, { replace: true });
      reloadSettings();
      toast('Sicherung importiert');
      draw();
    } catch (err) { toast(`Import fehlgeschlagen: ${err.message}`); }
  }

  draw();
  if (speechSupported()) setTimeout(draw, 800); // Stimmen werden auf iOS verzögert geladen
}

function deviceChecks() {
  const standalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  return [
    ['Als Home-Bildschirm-App gestartet', standalone ? 'ja' : 'nein (im Browser)'],
    ['Sichere Verbindung (HTTPS)', window.isSecureContext ? 'ja' : 'NEIN – Kamera geht nicht'],
    ['Kamera-Schnittstelle', navigator.mediaDevices && navigator.mediaDevices.getUserMedia ? 'vorhanden' : 'fehlt'],
    ['Sprachausgabe', speechSupported() ? `vorhanden (${availableVoices('de').length} dt. / ${availableVoices('en').length} engl. Stimmen)` : 'fehlt'],
    ['Bildschirm anlassen (Wake Lock)', wakeLockSupported() ? 'vorhanden' : 'fehlt – Auto-Sperre in iOS-Einstellungen auf „Nie“ stellen'],
    ['Prozessorkerne (Schätzung)', String(navigator.hardwareConcurrency || '?')],
  ];
}

/**
 * ☁️ Gruppe online: Alle Handys mit demselben Code haben automatisch dieselben Spiele (core/groupSync.js).
 * Gründen nur mit Gründer-Schlüssel; der Gründer stellt ein, ob alle oder nur er den Code sehen und verschicken.
 * Beitreten (Code eintippen), jetzt abgleichen, verlassen. Lokale Spiele bleiben immer.
 */
function groupCard(redraw) {
  const code = groupCode();
  const s = getSettings();
  const last = s.groupLast;
  const status = h('div', { class: 'dim', style: { fontSize: '14px' } },
    last ? `Zuletzt abgeglichen: ${new Date(last.at).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })} · ${last.sent} gesendet · ${last.added + last.updated} geholt` : '');
  const run = async (btn) => {
    if (btn) { btn.disabled = true; btn.textContent = '☁️ Gleiche ab …'; }
    try {
      const r = await syncGroup();
      toast(r ? `☁️ Abgleich fertig: ${r.sent} gesendet, ${r.added + r.updated} geholt${r.newPlayers.length ? ` · neu: ${r.newPlayers.join(', ')}` : ''}` : 'Keine Gruppe', 3500);
    } catch (e) {
      toast(`☁️ ${e.message}`, 5000);
    }
    redraw();
  };
  const after = async (c, text) => { toast(`☁️ ${text} ${groupName() ? `„${groupName()}“` : showCode(c)} – erster Abgleich läuft …`, 2500); redraw(); await run(null); };
  const keyButton = h('button', {
    class: 'btn ghost', style: { minHeight: '40px', fontSize: '14px' }, onclick: async () => {
      const v = await promptDialog(isFounder() ? 'Gründer-Schlüssel ändern (leer = entfernen)' : 'Gründer-Schlüssel eingeben', s.groupFounderKey || '', { ok: 'Speichern', placeholder: 'Schlüssel' });
      if (v == null) return;
      try { await setFounderKey(v); } catch (e) { toast(`🔑 ${e.message}`, 3500); return; }
      toast(v.trim() ? '🔑 Gründer-Schlüssel stimmt – du kannst Gruppen gründen' : 'Gründer-Schlüssel entfernt', 2200);
      redraw();
    },
  }, isFounder() ? '🔑 Gründer-Schlüssel ändern' : '🔑 Ich bin Gründer (Schlüssel eingeben)');

  if (!code) {
    return h('div', { class: 'card stack' },
      h('h3', { style: { margin: 0 } }, '☁️ Gruppe online'),
      h('p', { class: 'dim', style: { margin: 0, fontSize: '14px' } }, 'Automatischer Abgleich übers Internet: Alle Handys in derselben Gruppe haben dieselben Spiele – nach jedem Spiel, beim Öffnen und alle paar Minuten, solange die App offen ist. Jeder sieht auf seinem Handy seine richtige Statistik (Average, Doppelquote, Trefferbild …). Es wird nur zusammengeführt, nie etwas gelöscht. Ohne Netz wird später nachgeschickt.'),
      h('button', {
        class: 'btn primary', onclick: async () => {
          const v = await promptDialog('Gruppe beitreten', '', { ok: 'Beitreten', placeholder: 'Einladung, z. B. K7P2Q-X9MAB' });
          if (v == null) return;
          try { await after(await joinGroup(v), 'Gruppe'); } catch (e) { toast(`☁️ ${e.message}`, 4000); }
        },
      }, '🔑 Gruppe beitreten (Einladung eingeben)'),
      isFounder() ? h('button', {
        class: 'btn', onclick: async () => {
          const n = await promptDialog('Name der neuen Gruppe', '', { ok: 'Gründen', placeholder: 'z. B. Dartrunde Dienstag' });
          if (n == null) return;
          try { await after(await foundGroup(n), 'Neue Gruppe'); } catch (e) { toast(`☁️ ${e.message}`, 4000); }
        },
      }, '➕ Neue Gruppe gründen') : null,
      keyButton,
    );
  }
  const shareText = `Madhouse-Gruppe${groupName() ? ` „${groupName()}“` : ''}: In der App unter Einstellungen › Abgleich & Sicherung › ☁️ Gruppe beitreten und diesen Code eingeben: ${showCode(code)}`;
  const mode = shareMode();
  // Teilen: iPhone-Teilen-Menü, sonst in die Zwischenablage, sonst anzeigen
  const shareOut = async (text, show, copied) => {
    if (navigator.share) { try { await navigator.share({ text }); } catch { /* abgebrochen */ } return; }
    try { await navigator.clipboard.writeText(text); toast(copied, 1800); } catch { toast(show, 6000); }
  };
  return h('div', { class: 'card stack' },
    h('h3', { style: { margin: 0 } }, '☁️ Gruppe online'),
    groupName() ? h('div', { style: { fontSize: '22px', fontWeight: 800, textAlign: 'center' } }, groupName())
      : isFounder() ? h('div', { class: 'dim', style: { textAlign: 'center', fontSize: '14px' } }, 'Noch ohne Namen – unten „Gruppe benennen“') : null,
    canShareCode()
      ? h('div', { style: { fontSize: '30px', fontWeight: 800, letterSpacing: '2px', textAlign: 'center' } }, showCode(code))
      : h('div', { class: 'dim', style: { textAlign: 'center', fontSize: '15px' } }, '✅ Du bist in der Gruppe. Neue Mitspieler bekommen eine Einladung vom Gründer.'),
    h('p', { class: 'dim', style: { margin: 0, fontSize: '14px' } }, 'Abgleich läuft automatisch (nach jedem Spiel, beim Öffnen, alle paar Minuten).' + (canShareCode() ? ' Der Gruppen-Code gilt mehrfach – wer ihn kennt, sieht die Spiele der Gruppe. Sicherer sind Einladungen (gelten nur einmal).' : '')),
    status,
    h('button', { class: 'btn primary', onclick: (e) => run(e.currentTarget) }, '🔄 Jetzt abgleichen'),
    // Gründer: Einmal-Einladung (gilt einmal, 7 Tage) – der Gruppen-Code selbst bleibt geheim
    isFounder() ? h('button', {
      class: 'btn', onclick: async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        try {
          const inv = showInvite(await createInvite());
          await shareOut(`Einladung in die Madhouse-Gruppe${groupName() ? ` „${groupName()}“` : ''}: In der App unter Einstellungen › Abgleich & Sicherung › ☁️ „Gruppe beitreten“ tippen und eingeben: ${inv}\n(Gilt nur einmal und 7 Tage lang.)`, `Einladung: ${inv}`, `Einladung ${inv} kopiert`);
        } catch (err) { toast(`☁️ ${err.message}`, 4000); }
        btn.disabled = false;
      },
    }, '📨 Einladung für einen Mitspieler') : null,
    canShareCode() ? h('button', {
      class: 'btn ghost', onclick: () => shareOut(shareText, showCode(code), 'Code kopiert'),
    }, '📤 Gruppen-Code schicken (gilt mehrfach)') : null,
    // Nur der Gründer: Namen ändern
    isFounder() ? h('button', {
      class: 'btn', onclick: async () => {
        const n = await promptDialog(groupName() ? 'Gruppe umbenennen' : 'Gruppe benennen', groupName(), { ok: 'Speichern', placeholder: 'z. B. Dartrunde Dienstag' });
        if (n == null) return;
        try { await setGroupName(n); toast(cleanGroupName(n) ? `Gruppe heißt jetzt „${cleanGroupName(n)}“` : 'Name entfernt', 2000); } catch (e) { toast(`☁️ ${e.message}`, 4000); }
        redraw();
      },
    }, groupName() ? '✏️ Gruppe umbenennen' : '✏️ Gruppe benennen') : null,
    // Nur der Gründer: wer darf den Code sehen und weitergeben?
    isFounder() ? h('div', { class: 'list-item' },
      h('span', { class: 'name' }, 'Code weitergeben', h('div', { class: 'dim', style: { fontSize: '13px' } }, 'Nur ich: die anderen sehen den Code nicht und können ihn nicht verschicken. Alle: jedes Mitglied kann neue Mitspieler einladen.')),
      h('div', { class: 'chips' }, [['founder', 'Nur ich'], ['all', 'Alle']].map(([k, l]) => h('button', {
        class: `chip ${mode === k ? 'on' : ''}`,
        onclick: async () => {
          try { await setShareMode(k); toast(k === 'all' ? 'Alle dürfen den Code weitergeben' : 'Nur du gibst den Code weiter', 1800); } catch (e) { toast(`☁️ ${e.message}`, 4000); }
          redraw();
        },
      }, l)))) : null,
    // Gründer: Code erneuern – der alte Code (und jede Weitergabe davon) wird ungültig
    isFounder() ? h('button', {
      class: 'btn ghost', onclick: async (e) => {
        const btn = e.currentTarget; // vor dem ersten await merken – danach ist currentTarget leer
        if (!(await confirmDialog('Code erneuern?', 'Die Gruppe bekommt einen neuen Code, mit dem alten kann niemand mehr etwas sehen oder hochladen. Alle Spiele ziehen mit um. Die anderen Mitglieder müssen danach mit einer neuen Einladung von dir einmal neu beitreten – ihre Spiele bleiben auf ihren Handys und kommen dann wieder mit. Noch offene Einladungen gelten nicht mehr.', { ok: 'Code erneuern' }))) return;
        btn.disabled = true; btn.textContent = '🔄 Erneuere …';
        try { const c = await renewGroup(); toast(`☁️ Neuer Code ${showCode(c)} – jetzt Einladungen verschicken`, 4000); } catch (err) { toast(`☁️ ${err.message}`, 5000); }
        redraw();
      },
    }, '🔄 Code erneuern (alten ungültig machen)') : null,
    h('button', {
      class: 'btn ghost', onclick: async () => {
        if (!(await confirmDialog('Gruppe verlassen?', 'Der automatische Abgleich hört auf. Alle Spiele auf diesem Handy bleiben erhalten – auch die von den anderen.' + (canShareCode() ? ' Du kannst jederzeit mit dem Code wieder beitreten.' : ' Zum Wiederkommen brauchst du den Code vom Gründer.'), { ok: 'Verlassen' }))) return;
        setGroupCode(null);
        toast('Gruppe verlassen – deine Spiele bleiben', 2500);
        redraw();
      },
    }, 'Gruppe verlassen'),
  );
}
