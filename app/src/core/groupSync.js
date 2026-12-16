// Gruppen-Abgleich online (Firebase, wie das Online-Turnier): Alle Handys mit demselben Gruppen-Code haben
// automatisch dieselben Spiele – und damit jeder auf seinem Handy die richtige Statistik (Average, Doppelquote,
// Trefferbild …), denn die wird wie beim Datei-Abgleich aus den Würfen der Matches neu berechnet.
//
// Ablage: /gruppen/<CODE>/m/<MatchId> = JSON-Text { m: Match, p: [Spieler darin] }
//         /gruppen/<CODE>/i/<MatchId> = updatedAt (kleines Verzeichnis, damit nur Neues geladen wird)
//
// Ablauf (beim Öffnen, wenn die App wieder nach vorne kommt, alle paar Minuten und nach jedem Spiel):
//  1. Verzeichnis holen.  2. Eigene Spiele hochladen, die online fehlen oder älter sind.
//  3. Spiele holen, die hier fehlen oder älter sind, und ZUSAMMENFÜHREN (core/sync.js: planMerge/importSync).
// Es wird nie etwas gelöscht – weder hier noch online. Ohne Netz bleibt alles lokal und geht beim nächsten Mal mit.
// Laufende Spiele und Spiele gegen den Computer (Training) werden nicht übertragen.
//
// Gründen nur mit Gründer-Schlüssel (steht geheim in den Firebase-Regeln): /gruppen/<CODE>/cfg = { ok, k, share }.
// Ohne gegründete Gruppe (cfg/ok) lehnt Firebase jedes Schreiben ab; die ganze Gruppe löschen geht nicht.
// share: 'founder' = nur der Gründer sieht und verschickt den Code, 'all' = alle Mitglieder.

import { FIREBASE_DB_URL } from '../config.js';
import { dbGetAll } from './storage.js';
import { getPlayers, getSettings, updateSettings } from './settings.js';
import { importSync, SYNC_FORMAT } from './sync.js';
import { normCode, newCode } from './cloud.js';

const isBot = (id) => String(id).startsWith('bot:');

/** Gruppen-Code dieses Handys (oder null). */
export const groupCode = () => (FIREBASE_DB_URL ? normCode(getSettings().groupCode) : null);

/** Wird ein Match übertragen? Beendet/abgebrochen, ohne Computer-Gegner. */
export const syncable = (m) => m && m.status !== 'running' && !(m.players || []).some(isBot);

/**
 * Was ist zu tun? (rein, für die Tests)
 * localMatches: Matches dieses Handys; index: { matchId: updatedAt } online.
 * Ergebnis: { push: [Matches hochladen], pull: [Match-Kennungen holen] }
 */
export function planGroupSync(localMatches, index) {
  const idx = index || {};
  const local = new Map(localMatches.map((m) => [m.id, m]));
  // Hoch, wenn online fehlend oder älter (auch Spiele ohne Zeitstempel kommen einmal hoch, danach nie wieder)
  const push = localMatches.filter((m) => syncable(m) && (!(m.id in idx) || idx[m.id] < (m.updatedAt || 0)));
  const pull = Object.entries(idx)
    .filter(([id, u]) => !id.startsWith('_') && (!local.has(id) || (local.get(id).updatedAt || 0) < u))
    .map(([id]) => id);
  return { push, pull };
}

const base = (code) => `${FIREBASE_DB_URL.replace(/\/+$/, '')}/gruppen/${code}`;

// Kein Zugriff: Code erneuert, Gruppe geschlossen – oder (bei der Einrichtung) Firebase-Regeln fehlen
const NO_ACCESS = 'Kein Zugriff auf die Gruppe – wurde der Code erneuert? Hol dir eine neue Einladung vom Gründer und tritt neu bei (deine Spiele bleiben)';
const noAccess = (e) => /^Kein Zugriff/.test(e.message);

async function req(url, method, body) {
  const res = await fetch(url, { method, body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store' });
  if (!res.ok) throw new Error(res.status === 401 || res.status === 403 ? NO_ACCESS : `Online-Dienst antwortet mit ${res.status}`);
  return res.json();
}

/** Mehrere Promises mit begrenzter Gleichzeitigkeit. */
async function pool(items, n, fn) {
  const out = [];
  let i = 0;
  const run = async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, run));
  return out;
}

let running = null;
let again = false;

/**
 * Einmal abgleichen. Gibt { sent, added, updated, newPlayers } zurück oder wirft bei Netz-/Regel-Fehlern.
 * Läuft schon ein Abgleich, wird danach genau einer nachgeschoben (nichts geht verloren, nichts doppelt).
 */
export function syncGroup() {
  if (running) { again = true; return running; }
  running = (async () => {
    try {
      let r;
      do { again = false; r = await syncOnce(); } while (again);
      return r;
    } finally { running = null; }
  })();
  return running;
}

async function syncOnce() {
  const code = groupCode();
  if (!code) return null;
  const index = (await req(`${base(code)}/i.json`, 'GET')) || {};
  const plan = planGroupSync(await dbGetAll('matches'), index);
  // Hochladen: in Paketen, Match und Verzeichnis-Eintrag in einem Schreibvorgang
  const players = getPlayers();
  for (let k = 0; k < plan.push.length; k += 10) {
    const patch = {};
    for (const m of plan.push.slice(k, k + 10)) {
      patch[`m/${m.id}`] = JSON.stringify({ m, p: players.filter((p) => m.players.includes(p.id)) });
      patch[`i/${m.id}`] = m.updatedAt || 0; // gleicher Wert wie hier, sonst würde es endlos neu geladen
    }
    await req(`${base(code)}.json`, 'PATCH', patch);
  }
  // Holen und zusammenführen (wie eine Abgleich-Datei – Spieler über Nummer bzw. Namen, Neueres gewinnt)
  let res = { added: 0, updated: 0, newPlayers: [] };
  if (plan.pull.length) {
    const got = (await pool(plan.pull, 6, async (id) => {
      const s = await req(`${base(code)}/m/${id}.json`, 'GET');
      try { return typeof s === 'string' ? JSON.parse(s) : null; } catch { return null; }
    })).filter((x) => x && x.m && Array.isArray(x.m.players));
    const seen = new Map();
    for (const x of got) for (const p of x.p || []) if (p && p.id && !seen.has(p.id)) seen.set(p.id, p);
    res = await importSync({ format: SYNC_FORMAT, players: [...seen.values()], matches: got.map((x) => x.m) });
  }
  await refreshShare(code);
  const r = { sent: plan.push.length, added: res.added, updated: res.updated, newPlayers: res.newPlayers || [], at: Date.now() };
  updateSettings({ groupLast: { at: r.at, sent: r.sent, added: r.added, updated: r.updated } });
  return r;
}

/** Gruppe einstellen (Code normalisiert) oder verlassen (null). Lokale Spiele bleiben immer erhalten. */
export function setGroupCode(code) {
  updateSettings({ groupCode: code ? normCode(code) : null, groupName: '', groupLast: null });
}

let errorShown = false;
let timer = null;
let notifyFn = () => {};

/**
 * Automatisch im Hintergrund abgleichen (leise). Meldet sich nur, wenn neue Spiele kamen – oder einmal pro
 * App-Start, wenn der Online-Dienst den Zugriff verweigert (fehlende Regeln). Netz-Aussetzer bleiben still.
 * notify(text): Anzeige (toast), von außen übergeben, damit dieses Modul ohne Oberfläche testbar bleibt.
 */
export async function autoGroupSync(notify = notifyFn) {
  if (!groupCode() || (typeof navigator !== 'undefined' && navigator.onLine === false)) return;
  try {
    const r = await syncGroup();
    const got = r ? r.added + r.updated : 0;
    if (got) notify(`☁️ ${got} ${got === 1 ? 'Spiel' : 'Spiele'} aus der Gruppe übernommen${r.newPlayers.length ? ` · neu: ${r.newPlayers.join(', ')}` : ''}`);
  } catch (e) {
    if (!errorShown && noAccess(e)) { errorShown = true; notify(`☁️ ${e.message}`); }
    else console.warn('Gruppen-Abgleich', e.message);
  }
}

/** Beim App-Start einmal aufrufen: gleich, beim Zurückkommen in die App und alle 4 Minuten abgleichen. */
export function startGroupSync(notify) {
  if (timer) return;
  if (notify) notifyFn = notify;
  const go = () => { if (document.visibilityState === 'visible') autoGroupSync(notify); };
  setTimeout(go, 1500);
  document.addEventListener('visibilitychange', go);
  window.addEventListener('online', go);
  timer = setInterval(go, 4 * 60 * 1000);
}

/** Nach einem beendeten/abgebrochenen Spiel: kurz danach hochladen (game/session.js). */
export function groupSyncAfterMatch() {
  if (groupCode()) setTimeout(() => autoGroupSync(), 800);
}

// ---------- Gründen und Weitergabe ----------

/** Hat dieses Handy einen Gründer-Schlüssel? (Wer ihn hat, darf gründen und die Weitergabe einstellen.) */
export const isFounder = () => !!getSettings().groupFounderKey;

/** Wer darf den Code sehen/verschicken? 'founder' (Standard) oder 'all' – zuletzt online gelesener Stand. */
export const shareMode = () => (getSettings().groupShare === 'all' ? 'all' : 'founder');

/** Darf dieses Handy den Code sehen und verschicken? */
export const canShareCode = () => isFounder() || shareMode() === 'all';

/** Name der Gruppe (zuletzt online gelesen) oder ''. */
export const groupName = () => getSettings().groupName || '';

/** Gruppennamen säubern: höchstens 30 Zeichen, ohne Zeilenumbrüche. */
export const cleanGroupName = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 30);

/** Weitergabe-Einstellung und Namen online lesen (der Name stört nie den Abgleich, falls er fehlt). */
async function refreshShare(code) {
  const s = await req(`${base(code)}/cfg/share.json`, 'GET');
  if (s && s !== getSettings().groupShare) updateSettings({ groupShare: s });
  try {
    const n = cleanGroupName(await req(`${base(code)}/cfg/name.json`, 'GET'));
    if (n !== groupName()) updateSettings({ groupName: n });
  } catch { /* alter Stand der Regeln: ohne Namen weiter */ }
  return s;
}

/** Neue Gruppe gründen (nur mit Gründer-Schlüssel). Gibt den Code zurück. */
export async function foundGroup(name = '') {
  const key = getSettings().groupFounderKey;
  if (!key) throw new Error('Gründen geht nur mit Gründer-Schlüssel');
  const code = newCode();
  try {
    await req(`${base(code)}.json`, 'PATCH', { 'cfg/ok': true, 'cfg/k': key, 'cfg/share': 'founder', ...(cleanGroupName(name) ? { 'cfg/name': cleanGroupName(name) } : {}) });
  } catch (e) {
    if (noAccess(e)) throw new Error('Gründer-Schlüssel stimmt nicht');
    throw e;
  }
  updateSettings({ groupCode: code, groupShare: 'founder', groupName: cleanGroupName(name), groupLast: null });
  return code;
}

/** Einer Gruppe beitreten: prüft, dass es sie gibt. */
export async function joinGroup(input) {
  const raw = String(input || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (raw.length === INVITE_LENGTH) return joinWithInvite(raw);
  const code = normCode(input);
  if (!code) throw new Error('Bitte die Einladung (10 Zeichen) oder den Gruppen-Code (8 Zeichen) eingeben');
  let s = null;
  try { s = await req(`${base(code)}/cfg/share.json`, 'GET'); } catch (e) { if (!noAccess(e)) throw e; }
  if (!s) throw new Error('Diese Gruppe gibt es nicht (mehr) – Code prüfen oder eine neue Einladung holen');
  updateSettings({ groupCode: code, groupShare: s, groupName: '', groupLast: null });
  await refreshShare(code); // holt den Namen
  return code;
}

/** Gründer: einstellen, wer den Code weitergeben darf ('founder' | 'all'). */
export async function setShareMode(mode) {
  const code = groupCode();
  if (!code || !isFounder()) return;
  await req(`${base(code)}.json`, 'PATCH', { 'cfg/share': mode === 'all' ? 'all' : 'founder' });
  updateSettings({ groupShare: mode === 'all' ? 'all' : 'founder' });
}

/**
 * Gründer-Schlüssel auf diesem Handy speichern (leer = entfernen). Wird vorher bei Firebase geprüft:
 * /schluessel/<KEY> ist nur mit dem richtigen Schlüssel lesbar (steht in den Regeln, sonst nirgends).
 */
export async function setFounderKey(key) {
  const k = key ? String(key).toUpperCase().replace(/[^A-Z0-9]/g, '') : ''; // Groß-/Kleinschreibung und Bindestriche egal
  if (k) {
    const res = await fetch(`${FIREBASE_DB_URL.replace(/\/+$/, '')}/schluessel/${encodeURIComponent(k)}.json`, { cache: 'no-store' });
    if (!res.ok) throw new Error(res.status === 401 || res.status === 403 ? 'Gründer-Schlüssel stimmt nicht' : `Online-Dienst antwortet mit ${res.status}`);
  }
  updateSettings({ groupFounderKey: k || null });
}

/** Gründer: Gruppe (um)benennen. */
export async function setGroupName(name) {
  const code = groupCode();
  if (!code || !isFounder()) return;
  const n = cleanGroupName(name);
  await req(`${base(code)}.json`, 'PATCH', { 'cfg/name': n || null });
  updateSettings({ groupName: n });
}

// ---------- Einmal-Einladungen und Code erneuern ----------
// /einladungen/<10 Zeichen> = { g: Gruppen-Code, k: Gründer-Schlüssel, t: Zeitpunkt }. Lesbar ist nur g, und nur
// 7 Tage lang; nach dem Beitreten wird die Einladung gelöscht – weitergeleitet nützt sie also nichts mehr.
// Anlegen nur mit Gründer-Schlüssel (Firebase-Regeln). Der eigentliche Gruppen-Code taucht so nirgends auf.

export const INVITE_LENGTH = 10;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const invBase = () => `${FIREBASE_DB_URL.replace(/\/+$/, '')}/einladungen`;

/** Anzeige einer Einladung: „K7P2Q-X9MAB“. */
export const showInvite = (c) => (c ? `${c.slice(0, 5)}-${c.slice(5)}` : '');

/** Gründer: neue Einmal-Einladung für die aktuelle Gruppe. Gibt den Einladungs-Code zurück. */
export async function createInvite() {
  const code = groupCode();
  const key = getSettings().groupFounderKey;
  if (!code || !key) throw new Error('Einladen kann nur der Gründer');
  const inv = [...crypto.getRandomValues(new Uint8Array(INVITE_LENGTH))].map((x) => ALPHABET[x % ALPHABET.length]).join('');
  await req(`${invBase()}/${inv}.json`, 'PUT', { g: code, k: key, t: { '.sv': 'timestamp' } });
  return inv;
}

/** Mit Einladung beitreten: Gruppe holen, beitreten, Einladung entwerten. */
async function joinWithInvite(inv) {
  let code = null;
  try { code = await req(`${invBase()}/${inv}/g.json`, 'GET'); } catch (e) { if (!noAccess(e)) throw e; }
  if (!code) throw new Error('Diese Einladung gilt nicht (mehr) – schon benutzt oder älter als 7 Tage. Bitte eine neue anfordern');
  const joined = await joinGroup(code);
  try { await req(`${invBase()}/${inv}.json`, 'DELETE'); } catch { /* schon entwertet */ }
  return joined;
}

/**
 * Gründer: Code erneuern. Neue Gruppe mit gleichem Namen und gleicher Weitergabe, alle Spiele dieses Handys
 * ziehen hinein; die alte Gruppe wird geschlossen (danach kein Lesen und Schreiben mehr mit dem alten Code).
 * Die anderen treten mit einer neuen Einladung bei – ihre Spiele bleiben auf ihren Handys und kommen dann mit.
 */
export async function renewGroup() {
  const old = groupCode();
  const key = getSettings().groupFounderKey;
  if (!old || !key) throw new Error('Erneuern kann nur der Gründer');
  await syncGroup(); // erst alles holen, was in der alten Gruppe liegt
  const code = newCode();
  const name = groupName();
  await req(`${base(code)}.json`, 'PATCH', { 'cfg/ok': true, 'cfg/k': key, 'cfg/share': shareMode(), ...(name ? { 'cfg/name': name } : {}) });
  updateSettings({ groupCode: code, groupLast: null });
  await syncGroup(); // alles in die neue Gruppe hochladen
  await req(`${base(old)}.json`, 'PATCH', { 'cfg/zu': key }); // alte Gruppe schließen
  return code;
}
