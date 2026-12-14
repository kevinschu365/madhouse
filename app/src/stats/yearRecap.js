// Jahresrückblick „Dein Dartjahr“: alles, was ein Spieler in einem Kalenderjahr geworfen hat.
// Nur lesend auf stats.js / progress.js aufgebaut (collect, milestones, playerRank, rivalries).
import { collect, milestones, playerRank, pointsOfList, playDayNo } from './stats.js';
import { rivalries } from './progress.js';
import { isGuestId } from '../core/settings.js';

/** Grenzen eines Kalenderjahres: [1. Januar, 1. Januar des Folgejahres). */
export function yearRange(year) {
  return [new Date(year, 0, 1).getTime(), new Date(year + 1, 0, 1).getTime()];
}

/** Jahre, in denen beendete Spiele liegen – neuestes zuerst. */
export function recapYears(matches) {
  return [...new Set(matches.filter((m) => m.status === 'finished').map((m) => new Date(m.createdAt).getFullYear()))].sort((a, b) => b - a);
}

/** Doppel, auf das ausgecheckt wurde (wie in stats.js; dort nicht exportiert). */
function finishDouble(r) {
  if (r.segment != null) return r.segment === 25 ? 'BULL' : `D${r.segment}`;
  if (r.doubleTarget) return r.doubleTarget;
  if (r.dart === 1 || r.restBefore === 2) return r.restBefore === 50 ? 'BULL' : `D${r.restBefore / 2}`;
  return null;
}

/** Längste Serie aufeinanderfolgender Zahlen in einer Menge (Spieltage). */
function longestRun(nums) {
  const set = new Set(nums);
  let best = 0;
  for (const n of set) {
    if (set.has(n - 1)) continue;
    let len = 1;
    while (set.has(n + len)) len++;
    best = Math.max(best, len);
  }
  return best;
}

/**
 * Jahresrückblick je Spieler (ohne Gäste). rows/matches: beendete Spiele gegen echte Spieler und Trainings
 * (alle Jahre – für Vorjahresvergleich und Rang am Jahresanfang).
 * Ergebnis: [{ playerId, name, matches, wins, trainings, darts, playDays, average, avgDelta, bestAvg, c180, c140, tons,
 *   bestCheckout, bestLeg, checkouts, favDouble: { target, count } | null, rival: { name, wins, losses } | null,
 *   topMonth: { month, count } | null, dayStreak, newMilestones: [...], points, rankFrom, rankTo, zeros, s26 }],
 * meiste Spiele zuerst.
 */
export function yearRecap(rows, matches, year) {
  const [from, to] = yearRange(year);
  const [pFrom, pTo] = yearRange(year - 1);
  const inside = matches.filter((m) => m.status === 'finished' && m.createdAt >= from && m.createdAt < to);
  const prevYear = matches.filter((m) => m.status === 'finished' && m.createdAt >= pFrom && m.createdAt < pTo);
  const upToEnd = matches.filter((m) => m.createdAt < to);
  const insideIds = new Set(inside.map((m) => m.id));
  const names = new Map();
  for (const m of inside) m.players.forEach((id, i) => names.set(id, m.playerNames[i]));
  const out = [];
  for (const [id, name] of names) {
    if (isGuestId(id)) continue;
    const mine = inside.filter((m) => m.players.includes(id));
    const s = collect(rows, inside, id);
    const average = s.x01Darts ? (s.x01Points / s.x01Darts) * 3 : null;
    let avgDelta = null;
    if (average != null && prevYear.some((m) => m.players.includes(id))) {
      const p = collect(rows, prevYear, id);
      if (p.x01Darts >= 30) avgDelta = average - (p.x01Points / p.x01Darts) * 3;
    }
    // Lieblingsdoppel: häufigstes Checkout-Doppel im Jahr
    const dbl = new Map();
    for (const r of rows) {
      if (r.playerId !== id || !r.checkout || r.mode !== 'x01' || !insideIds.has(r.matchId)) continue;
      const d = finishDouble(r);
      if (d) dbl.set(d, (dbl.get(d) || 0) + 1);
    }
    const favDouble = [...dbl.entries()].sort((a, b) => b[1] - a[1])[0];
    // Haupt-Rivale: meiste Duelle zu zweit im Jahr
    const rv = rivalries(inside, id)[0] || null;
    // Aktivster Monat (Spiele und Trainings)
    const perMonth = Array(12).fill(0);
    for (const m of mine) perMonth[new Date(m.createdAt).getMonth()]++;
    const topIdx = perMonth.indexOf(Math.max(...perMonth));
    // Meilensteine und Rang: Stand am Jahresende, davon die im Jahr erreichten
    const msEnd = milestones(rows, upToEnd, id);
    const newMs = msEnd.filter((m) => m.at && m.at >= from && m.at < to).sort((a, b) => (b.pts || 0) - (a.pts || 0));
    const rankTo = playerRank(msEnd);
    const rankFrom = playerRank(msEnd.map((m) => (m.at && m.at < from ? m : { ...m, at: null })));
    out.push({
      playerId: id, name,
      matches: mine.filter((m) => m.players.length > 1).length,
      wins: s.wins, trainings: s.trainings, darts: s.darts,
      playDays: s.pdays.size,
      average, avgDelta, bestAvg: s.bestAvg || null,
      c180: s.exact[180] || 0, c140: s.t40, tons: s.ton,
      bestCheckout: s.bestCheckout || null, bestLeg: Number.isFinite(s.bestLeg) ? s.bestLeg : null, checkouts: s.checkouts,
      favDouble: favDouble ? { target: favDouble[0], count: favDouble[1] } : null,
      rival: rv ? { name: rv.name, wins: rv.wins, losses: rv.losses } : null,
      topMonth: perMonth[topIdx] ? { month: topIdx, count: perMonth[topIdx] } : null,
      dayStreak: longestRun(mine.map((m) => playDayNo(m.createdAt))),
      newMilestones: newMs, points: pointsOfList(newMs),
      rankFrom: rankFrom.done ? rankFrom.rank : null, rankTo: rankTo.rank,
      zeros: s.zeros, s26: s.exact[26] || 0,
    });
  }
  return out.sort((a, b) => (b.matches + b.trainings) - (a.matches + a.trainings));
}
