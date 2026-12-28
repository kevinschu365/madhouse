// Einstellungen und Spielerliste (lokal gespeichert).
import { lsGet, lsSet } from './storage.js';
import { newId } from '../game/match.js';

export const DEFAULT_SETTINGS = {
  speechLang: 'de',          // 'de' | 'en' | Dialekt (siehe audio/speech.js)
  quips: true,               // witzige Sprüche nach der Aufnahme (180, Überworfen …)
  quipUnlocks: true,         // freischaltbare Sprüche je Spieler (Rang, Meilensteine, Medaillen); aus = nur die Standard-Sprüche
  quipRate: 'normal',        // wie oft Sprüche kommen: 'rare' (selten) | 'normal' | 'often' (oft)
  announceDart: true,        // jeden Dart ansagen
  announceTurn: true,        // Summe der Aufnahme ansagen
  announceRest: true,        // Rest nach der Aufnahme ansagen
  announceRequire: true,     // Rest vor dem Wurf ansagen, wenn auscheckbar (X01)
  announceRequireName: true, // dabei den Namen dazusagen („Kevin, Rest 80“ statt „Rest 80“)
  taunts: true,              // Sticheleien, wenn jemand mehrere Aufnahmen in Folge unter 40 bleibt
  tauntSmart: true,          // Sticheleien, die Rang und Rivalen kennen (audio/dissPacks.js); aus = nur die allgemeinen
  tauntLevel: 'normal',      // Härte der Sticheleien: 'mild' | 'normal' (mild + hart) | 'brutal' (muss der Spieler freigeschaltet haben)
  intro: 'short',            // Einlauf-Ansage beim Spielstart: 'off' | 'short' (Rang + Name) | 'full' (mit Einleitung, Kampfname, Abend-Krone)
  say26: true,            // bei 26 „Twenty fucking six“ statt „26“
  streakShield: false,       // Serien-Schutz: Joker (aus Wochen-Medaillen) retten Tages-/Wochen-Serie bei einer Lücke
  streakShieldLog: [],       // Zeiträume, in denen der Schutz an war: [[von, bis|null], …] – Ausschalten wirkt nicht rückwirkend
  ownerId: null,             // Wem gehört dieses Handy? (Spieler-Kennung) – Startseite zeigt dann nur ihn
  homeAllPlayers: false,     // Startseite: trotzdem alle Spieler zeigen
  homeShowWeek: true,        // Startseite: Karte „Wochenaufgaben“
  homeShowProgress: true,    // Startseite: Karte „Fortschritt“
  homeFact: 'bottom',        // Startseite: „Wusstest du?“-Kreidetafel – 'bottom' | 'top' | 'off'
  homeCollapsed: {},         // eingeklappte Karten der Startseite: { week, prog }
  voiceURI: null,            // gewählte Stimme (null = automatisch)
  speechRate: 1.0,
  speechVolume: 1,           // Lautstärke der Ansagen im Spiel (0,1–1)
  quiet: false,              // Ruhe-Modus: im Spiel nichts ansagen (🔇 oben im Spiel)
  checkoutHint: true,        // Spiel: Checkout-Weg anzeigen (z. B. T20 T19 D12)
  announceCheckout: false,   // … und vor dem Wurf mit ansagen
  favorites: [],             // Neues Spiel: gespeicherte Einstellungen [{ id, name, setup }]
  trainingGoal: 0,           // Training: Tagesziel in Darts (0 = aus)
  speechPitch: 1.0,          // Stimmlage: unter 1 = tiefer (männlicher), über 1 = höher
  restPause: 1.0,            // Pause (Sekunden) zwischen Summe und Rest
  beeps: true,               // Warntöne
  cameraEnabled: true,       // Kamera-Erkennung im Spiel
  cameraDeviceId: null,      // gewählte Rückkamera (null = Standard)
  cameraAi: false,           // Testfunktion: Dartspitze per KI-Modell suchen (vision/tipModel.js), aus = bisherige Erkennung
  cameraDebug: false,        // Diagnose-Zeile unter dem Kamerabild
  saveCorrectionImages: true,// Bild speichern, wenn ein erkannter Dart korrigiert wird
  autoAdvance: true,         // automatisch weiter, wenn Board leer
  performance: 'auto',       // 'auto' | 'low' | 'high'
  inputMode: 'total',        // Handeingabe: 'dart' (pro Dart) | 'board' (Scheibe) | 'total' (Summe)
  lastSetup: { startScore: 501, setsBestOf: 1, legsBestOf: 3 },
  // Turnier & Live (Turnierleitung am PC)
  tourWriter: true,          // beim Aufruf einen Schreiber ansagen (Verlierer des letzten Spiels an diesem Board)
  tourHighlights: true,      // Highlights (180, Finish 100+) groß in der Live-Ansicht
  tourHighlightSpeech: true, // Highlights zusätzlich ansagen
  tourOnlyConnected: true,   // nur Boards aufrufen, an denen ein Handy verbunden ist
  tourSchedule: true,        // geschätztes Turnierende anzeigen
  tourDelayWarn: true,       // warnen, wenn ein aufgerufenes Spiel nach 5 Minuten nicht begonnen hat
  tourRest: 5,               // Ruhezeit in Minuten: wer gerade gespielt hat, kommt möglichst erst danach wieder dran (0 = aus)
  tourStaleMin: 'auto',      // Spiel läuft ungewöhnlich lange: 'auto' (doppelte übliche Dauer) | Minuten | 0 = aus
  tourCallTwice: false,      // Aufrufe zweimal ansagen (laute Räume)
  tourAbsentWo: 0,           // so viele Minuten „nicht da“ -> nächstes Spiel kampflos an den Gegner (0 = aus)
  tourWatchQr: false,        // Zuschauer-QR klein im Fokus und auf dem Fernseher zeigen
  tourWatchQrPause: true,    // … in Pausen bzw. wenn kein Spiel läuft unten rechts in der Ecke
  tourVolume: 1,             // Ansagen der Turnierleitung: Lautstärke 0–1
  tourVoiceURI: null,        // … eigene Stimme (null = wie in der App)
  tourRate: null,            // … eigenes Tempo (null = wie in der App)
  tourBeforePause: true,     // vor einer geplanten Pause nur Spiele aufrufen, die noch davor fertig werden
  tourPauseEndCalls: true,   // 1 Min. vor Pausenende die ersten Spiele mit ansagen, am Ende „Es geht weiter“
  tourHeadPlace: 'top',      // Turnierleitung: Kacheln 'top' (in der Leiste) | 'cards' (groß als Karten darunter)
  tourHeadShow: true,        // Kacheln oben in der Turnierleitung: true = alle, sonst { prog, boards, next, planned, run, groups, final, end }
  tourBoardGap: 0,           // Board nach Spielende so viele Minuten frei lassen, bevor das nächste Spiel kommt
  tourTheme: 'dark',         // Fokus: 'dark' | 'light' (Fernseher-Fenster: t.tv.theme)
  tourSound: true,          // Ansagen am PC (Aufrufe, Pausen, Highlights); Knopf 🔊 in der Live-Ansicht
  tourPlan: 'auto',          // Live-Ansicht: Turnierbaum/Tabellen 'auto' (breit: daneben) | 'below' | 'off'
  tourRotate: true,          // Fokus/Fernseher: in Pausen automatisch Boards → Gruppen → K.-o. wechseln
  tourRotateSec: 20,         // … alle so viele Sekunden
  tourFocusTimes: true,      // Fokus: Zeiten oben – true = alle, sonst { run, groups, final, end } (false = keine) – Fernseher: t.tv.times
  tourZoomTv: 1,             // Fernseher-Fenster: eigene Größe (A− / A+)
  tourPlanZoomTv: 1,         // Fernseher-Fenster: eigene Größe der Bereiche
  tourZoom: 1,               // Live-Ansicht: Größe von allem (A− / A+, 0,8–1,6)
  tourPlanZoom: 1,           // Live-Ansicht: Größe des Bereichs „Turnier“ (− / ＋, 0,7–2)
};

let settings = { ...DEFAULT_SETTINGS, ...lsGet('settings', {}) };
// Einmalig (Version 1.3): Summe wird Standard-Eingabe, auch wenn vorher „Pro Dart“ gespeichert war
if (!settings.inputTotalDefault) {
  settings = { ...settings, inputMode: 'total', inputTotalDefault: true };
  lsSet('settings', settings);
}
const listeners = new Set();

export function getSettings() {
  return settings;
}
export function updateSettings(patch) {
  settings = { ...settings, ...patch };
  lsSet('settings', settings);
  listeners.forEach((fn) => fn(settings));
}
export function reloadSettings() {
  settings = { ...DEFAULT_SETTINGS, ...lsGet('settings', {}) };
}
/** Serien-Schutz an/aus. Merkt sich die Zeiträume, damit Ausschalten gerettete Serien nicht nachträglich reißt. */
export function setStreakShield(on, now = Date.now()) {
  const log = (settings.streakShieldLog || []).map((p) => [...p]);
  const open = log.length && log[log.length - 1][1] == null;
  if (on && !open) log.push([now, null]);
  if (!on && open) log[log.length - 1][1] = now;
  updateSettings({ streakShield: !!on, streakShieldLog: log });
}
export function onSettings(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// ---------- Spieler ----------
// Jeder Spieler hat eine feste Nummer (#12345). Sie wird beim Abgleich mitgeschickt: Darüber erkennt
// das andere Handy den Spieler sicher wieder – auch wenn es zwei Spieler mit gleichem Namen gibt.

/** Neue fünfstellige Nummer, die in der Liste noch nicht vorkommt. */
export function newPlayerCode(list = []) {
  const used = new Set(list.map((p) => p.code));
  let code;
  do code = String(10000 + Math.floor(Math.random() * 90000)); while (used.has(code));
  return code;
}

export function getPlayers() {
  const list = lsGet('players', []);
  // Ältere Spieler (vor 1.8.1) bekommen beim ersten Lesen ihre Nummer
  if (list.some((p) => !p.code)) {
    for (const p of list) if (!p.code) p.code = newPlayerCode(list);
    lsSet('players', list);
  }
  return list;
}
export function savePlayers(list) {
  lsSet('players', list);
}
/** Anzeige mit Nummer, nur wenn der Name mehrfach vorkommt („Kevin #48213“). */
export function displayName(p, list = getPlayers()) {
  const twins = list.filter((x) => x.name.toLowerCase() === p.name.toLowerCase()).length > 1;
  return twins ? `${p.name} #${p.code}` : p.name;
}
export function addPlayer(name) {
  const clean = String(name || '').trim().slice(0, 24);
  if (!clean) throw new Error('Bitte einen Namen eingeben.');
  const list = getPlayers();
  // Gleiche Namen sind erlaubt – die Nummer unterscheidet sie
  const p = { id: newId('p'), code: newPlayerCode(list), name: clean, createdAt: Date.now() };
  list.push(p);
  savePlayers(list);
  return p;
}
export function renamePlayer(id, name) {
  const clean = String(name || '').trim().slice(0, 24);
  if (!clean) throw new Error('Bitte einen Namen eingeben.');
  savePlayers(getPlayers().map((p) => (p.id === id ? { ...p, name: clean } : p)));
}
/**
 * Kampfname eines Spielers setzen (leer = entfernen), höchstens 24 Zeichen. Er wird nur im Einlauf angesagt
 * (audio/intro.js) und erst ab einem bestimmten Rang – das prüfen die Oberfläche und die Ansage.
 * nickAt: Zeitpunkt der Änderung, damit beim Abgleich zwischen Handys der neuere Kampfname gewinnt.
 */
export function setPlayerNick(id, nick, now = Date.now()) {
  const clean = String(nick || '').replace(/\s+/g, ' ').trim().slice(0, 24).trim();
  savePlayers(getPlayers().map((p) => (p.id === id ? { ...p, nick: clean, nickAt: now } : p)));
  return clean;
}
export function removePlayer(id) {
  // Spieler wird nur aus der Auswahl entfernt; alte Statistiken behalten den Namen im Match.
  savePlayers(getPlayers().filter((p) => p.id !== id));
}
/** Spieler, dem dieses Handy gehört (Einstellungen), oder null, wenn keiner gewählt bzw. gelöscht ist. */
export function ownerId() {
  const id = getSettings().ownerId;
  return id && getPlayers().some((p) => p.id === id) ? id : null;
}
// ---------- Gäste ----------
// Gäste spielen nur mit: Sie stehen nicht in der Spielerliste und bekommen keine Statistik, keine Meilensteine
// und keinen Rang. Kennung „guest:…“. Das Match zählt für die echten Mitspieler ganz normal.

/** Ist das ein Gast? */
export const isGuestId = (id) => String(id || '').startsWith('guest:');

/** Neuer Gast; ohne Namen „Gast 1“, „Gast 2“ … (taken = Namen, die schon vergeben sind). */
export function newGuest(name = '', taken = []) {
  let clean = String(name || '').trim().slice(0, 24);
  if (!clean) { let k = 1; while (taken.includes(`Gast ${k}`)) k++; clean = `Gast ${k}`; }
  return { id: newId('guest:g'), name: clean, guest: true };
}

export function playerName(id, fallback = '?') {
  const p = getPlayers().find((x) => x.id === id);
  return p ? p.name : fallback;
}
