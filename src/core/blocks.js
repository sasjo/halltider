// Huvuddag per kön och träningsblock (avsnitt 3 "Önskemål" i docs/halltidspolicy.md).
//
// Önskemålen vägs lexikografiskt, i den här ordningen:
//  1. Hårda regler och policy (krockar, hallens tider, tidsfönster, max pass/dag, helgregel,
//     antal policypass, öppen verksamhet). Rörs aldrig av förbättringen nedan.
//  2. Huvuddag per kön (policy.genderMainDays): pass på en huvuddag ska ligga på lagets köns
//     huvuddag. Lag med kön 'X' är neutrala.
//  3. Träningsblock: samma dag och hall ligger lag av samma kön i följd (efter varandra eller
//     parallellt på A/B), helst närliggande årskurser. Väger tyngre ju äldre lagen är.
//  4. Övriga önskemål: söndag kväll, inte dagar i rad, äldre lag efter 19, extratider.
//
// Här finns:
//  - blockReport(state, schedule): mätvärden (mainDayViolations, genderSwitches, perDay).
//  - makeScorer(state): poäng per hall/dag (nivå 2 och 3) och per lag (nivå 4).
//  - improveSchedule(...): lokal sökning som flyttar och byter olåsta pass så länge alla hårda
//    regler håller och varje pass stannar i sitt tidsfönster (aldrig sämre nivå i fönsterordningen).

import { DAYS, parseTime, startStep } from './model.js';
import {
  teamMeta,
  halvesOf,
  fitsAny,
  primaryWindows,
  breaksWeekendRule,
  longestRun,
  maxDaysInRow,
} from './validate.js';

/** Vikter för nivå 3 (träningsblock) och nivå 4 (övriga önskemål). */
export const SW = {
  switch: 8, // brutet block: flick- och pojklag direkt efter varandra i samma halva (× ålder)
  block: 4, // samma kön, närliggande årskurs, direkt efter varandra (× ålder × närhet)
  gap: 0.5, // faktor när det är en lucka mellan passen
  parallel: 2, // samma kön samtidigt på andra halvan (× ålder × närhet)
  mixedParallel: 1, // flickor och pojkar samtidigt på var sin halva (× ålder)
  genderDay: 1, // flickor och pojkar samma dag (× minsta vikten)
  consecutive: 5, // dagar i rad (nivå 4)
  sunday: 3, // söndag kväll till lag som inte har två vardagspass (nivå 4)
  fallback: 2, // pass före 19 för lag som i första hand ska ha efter 19 (nivå 4)
  extra: 0.5, // varje extratid/förlängning (nivå 4)
};

const WEEKDAYS = new Set(['mon', 'tue', 'wed', 'thu', 'fri']);
const EPS = 1e-9;
const isPolicyKind = (k) => k === 'policy' || k === undefined;

/** Dagar som är huvuddag för något kön, och huvuddagarna per kön. */
export function mainDayInfo(policy) {
  const per = policy?.genderMainDays ?? {};
  const all = new Set(Object.values(per).flat());
  return { all, per };
}

/** Ligger ett pass för könet på fel huvuddag? (Gäller bara dagar som är huvuddag för något kön.) */
export function isMainDayViolation(info, gender, day) {
  if (gender !== 'F' && gender !== 'P') return false;
  if (!info.all.has(day)) return false;
  const mine = info.per[gender];
  if (!mine || mine.length === 0) return false;
  return !mine.includes(day);
}

/** Närhet i årskurs: 1 för samma/intilliggande, avtagande med avståndet. */
export function proximity(gd) {
  if (gd <= 1) return 1;
  if (gd === 2) return 0.6;
  if (gd <= 4) return 0.3;
  return 0.1;
}

const sexed = (g) => g === 'F' || g === 'P';

// ---------------------------------------------------------------------------

/**
 * Poängfunktioner. Ett "pass" här är { teamId, hall, day, f, t, half, kind } med tider i minuter.
 * dayValue ger { mainDay, value } för en hall och dag (nivå 2 och 3), teamValue nivå 4 för ett lag.
 */
export function makeScorer(state) {
  const meta = teamMeta(state);
  const halls = new Map(state.halls.map((h) => [h.id, h]));
  const policy = state.policy;
  const info = mainDayInfo(policy);

  function dayValue(hallId, list) {
    const hall = halls.get(hallId);
    let mainDay = 0;
    let value = 0;
    const items = [];
    for (const e of list) {
      const m = e.teamId && meta.get(e.teamId);
      if (!m) continue;
      const g = m.team.gender;
      if (isMainDayViolation(info, g, e.day)) mainDay++;
      items.push({ e, m, g });
    }
    // flickor och pojkar samma dag
    const wByTeam = new Map();
    for (const x of items) if (sexed(x.g)) wByTeam.set(x.m.id, x);
    let wF = 0;
    let wP = 0;
    for (const x of wByTeam.values()) {
      if (x.g === 'F') wF += x.m.weight;
      else wP += x.m.weight;
    }
    value -= SW.genderDay * Math.min(wF, wP);

    // angränsande pass i varje halva (helplan i båda)
    const two = hall?.halves === 2;
    const laneNames = two ? ['A', 'B'] : ['full'];
    for (const ln of laneNames) {
      const lane = items
        .filter((x) => sexed(x.g) && (!two || x.e.half === ln || x.e.half === 'full'))
        .sort((a, b) => a.e.f - b.e.f || a.e.t - b.e.t);
      for (let i = 1; i < lane.length; i++) {
        const a = lane[i - 1];
        const b = lane[i];
        if (a.m.id === b.m.id) continue;
        const w = (a.m.weight + b.m.weight) / 2;
        if (a.g !== b.g) value -= SW.switch * w;
        else value += SW.block * proximity(Math.abs(a.m.blockGrade - b.m.blockGrade)) * w * (a.e.t === b.e.f ? 1 : SW.gap);
      }
    }
    // samtidigt på var sin halva
    if (two) {
      const A = items.filter((x) => sexed(x.g) && x.e.half === 'A');
      const B = items.filter((x) => sexed(x.g) && x.e.half === 'B');
      for (const a of A) {
        for (const b of B) {
          if (a.m.id === b.m.id || !(a.e.f < b.e.t && b.e.f < a.e.t)) continue;
          const w = (a.m.weight + b.m.weight) / 2;
          if (a.g === b.g) value += SW.parallel * proximity(Math.abs(a.m.blockGrade - b.m.blockGrade)) * w;
          else value -= SW.mixedParallel * w;
        }
      }
    }
    return { mainDay, value };
  }

  function teamValue(m, list) {
    if (!m.group) return 0;
    const g = m.group;
    let v = 0;
    for (const e of list) {
      if (isPolicyKind(e.kind) && g.fallbackWindows && e.hall === g.hall && !fitsAny(e.day, e.f, e.t, primaryWindows(g))) {
        v -= SW.fallback * m.weight;
      }
      if (e.kind === 'extra') v += SW.extra;
      if (e.t - e.f > g.minutes) v += SW.extra;
    }
    const days = new Set(list.map((e) => e.day));
    const over = longestRun(days) - maxDaysInRow(policy, m.required);
    if (over > 0) v -= SW.consecutive * m.weight * over;
    const weekdays = [...days].filter((d) => WEEKDAYS.has(d)).length;
    if (days.has('sun') && weekdays < 2) v -= SW.sunday * m.weight;
    return v;
  }

  return { meta, halls, policy, info, dayValue, teamValue };
}

/** Schemapass (med "HH:MM") → poängpass (minuter). */
export function toItems(schedule) {
  return schedule.map((e) => ({ ...e, f: parseTime(e.from), t: parseTime(e.to) }));
}

/** Summa av nivå 2 (mainDay), nivå 3 (block) och nivå 4 (team) för ett helt schema. */
export function preferenceTotals(scorer, items) {
  const byDay = new Map();
  const byTeam = new Map();
  for (const e of items) {
    if (!e.teamId || !scorer.meta.has(e.teamId)) continue;
    const k = `${e.hall}|${e.day}`;
    if (!byDay.has(k)) byDay.set(k, []);
    byDay.get(k).push(e);
    if (!byTeam.has(e.teamId)) byTeam.set(e.teamId, []);
    byTeam.get(e.teamId).push(e);
  }
  let mainDay = 0;
  let block = 0;
  let team = 0;
  for (const [k, list] of byDay) {
    const r = scorer.dayValue(k.split('|')[0], list);
    mainDay += r.mainDay;
    block += r.value;
  }
  for (const m of scorer.meta.values()) team += scorer.teamValue(m, byTeam.get(m.id) ?? []);
  return { mainDay, block, team };
}

// ---------------------------------------------------------------------------

/** Lagpass per hall|dag|halva, sorterade på tid. Helplan läggs i båda halvorna. */
function lanes(halls, items) {
  const out = new Map();
  for (const x of items) {
    const hall = halls.get(x.hall);
    for (const h of halvesOf(hall, x.half)) {
      const k = `${x.hall}|${x.day}|${h}`;
      if (!out.has(k)) out.set(k, []);
      out.get(k).push(x);
    }
  }
  for (const list of out.values()) list.sort((a, b) => a.f - b.f || a.t - b.t);
  return out;
}

/**
 * Mätvärden för huvuddag och träningsblock.
 * - mainDayViolations: lagpass (policy och extra) på fel huvuddag. policyMainDayViolations: bara policypass.
 * - mainDayViolationsByGroup: { [gruppId]: antal }.
 * - genderSwitches: antal brutna block: flick- och pojklag direkt efter varandra samma dag/hall/halva
 *   (helplan räknas som båda halvorna, lag med kön X hoppas över).
 * - perDay[hall][dag]: { mainDayViolations, genderSwitches, lanes: { A|B|full: ['16:00–17:00 F14', ...] } }.
 */
export function blockReport(state, schedule = state.schedule) {
  const meta = teamMeta(state);
  const halls = new Map(state.halls.map((h) => [h.id, h]));
  const info = mainDayInfo(state.policy);
  const items = [];
  for (const e of schedule) {
    const m = e.teamId && meta.get(e.teamId);
    if (!m || !halls.has(e.hall)) continue;
    items.push({ e, m, hall: e.hall, day: e.day, half: e.half, f: parseTime(e.from), t: parseTime(e.to), gender: m.team.gender });
  }

  const perDay = {};
  const slot = (hall, day) => {
    perDay[hall] ??= {};
    perDay[hall][day] ??= { mainDayViolations: 0, genderSwitches: 0, lanes: {} };
    return perDay[hall][day];
  };

  const violations = [];
  for (const x of items) {
    if (!isMainDayViolation(info, x.gender, x.day)) continue;
    violations.push({ entryId: x.e.id, teamId: x.m.id, groupId: x.m.group?.id ?? null, day: x.day, hall: x.hall, kind: x.e.kind });
    slot(x.hall, x.day).mainDayViolations++;
  }

  let genderSwitches = 0;
  for (const [k, list] of lanes(halls, items)) {
    const [hall, day, half] = k.split('|');
    const s = slot(hall, day);
    s.lanes[half] = list.map((x) => `${x.e.from}–${x.e.to} ${x.m.team.name ?? x.m.id}`);
    const sx = list.filter((x) => sexed(x.gender));
    for (let i = 1; i < sx.length; i++) {
      if (sx[i].gender !== sx[i - 1].gender) {
        genderSwitches++;
        s.genderSwitches++;
      }
    }
  }

  const byGroup = {};
  for (const v of violations) byGroup[v.groupId] = (byGroup[v.groupId] ?? 0) + 1;

  for (const hall of Object.keys(perDay)) {
    perDay[hall] = Object.fromEntries(Object.entries(perDay[hall]).sort((a, b) => DAYS.indexOf(a[0]) - DAYS.indexOf(b[0])));
  }

  return {
    mainDayViolations: violations.length,
    policyMainDayViolations: violations.filter((v) => isPolicyKind(v.kind)).length,
    mainDayViolationsByGroup: byGroup,
    violations,
    genderSwitches,
    perDay,
  };
}

// ---------------------------------------------------------------------------

/**
 * Lokal sökning (hill climbing med platåsteg, seedad slump) över generatorns interna pass
 * { hall, day, f, t, half, teamId, kind, locked, tiers? }. Ändrar passen på plats.
 *
 * Drag: flytta ett pass till en ledig plats, eller byt plats på två pass (samma hall, längd och
 * plantyp) mellan två lag. Ett drag godtas bara om
 *  - inga krockar uppstår, passet ligger inom hallens tider och på hallens tidsraster,
 *  - max pass per dag och helgregeln håller,
 *  - passet stannar i ett tidsfönster som är minst lika bra som det nuvarande (tiers-ordningen:
 *    t.ex. efter 19 före fredag 16–19, helplan 21–22 före 20–21, mellanstadiets mån/tis-pass
 *    stannar mån/tis och fredagspasset på fredag),
 *  - inget lag får fler dagar i rad över gränsen,
 * och om det inte försämrar (huvuddag, block, övrigt) lexikografiskt.
 */
export function improveSchedule({ state, entries, rng, iterations }) {
  const sc = makeScorer(state);
  const { meta, halls, policy } = sc;
  const maxPerDay = policy.maxSessionsPerDay ?? 1;
  const K = (h, d) => `${h}|${d}`;

  // beläggning
  const byDay = new Map();
  const listOf = (k) => {
    if (!byDay.has(k)) byDay.set(k, []);
    return byDay.get(k);
  };
  for (const e of entries) listOf(K(e.hall, e.day)).push(e);
  const bookings = new Map();
  for (const b of state.lockedBookings ?? []) {
    const hall = halls.get(b.hall);
    if (!hall) continue;
    const k = K(b.hall, b.day);
    if (!bookings.has(k)) bookings.set(k, []);
    bookings.get(k).push({ f: parseTime(b.from), t: parseTime(b.to), halves: halvesOf(hall, b.half ?? 'full') });
  }
  const byTeam = new Map();
  for (const e of entries) {
    if (!e.teamId) continue;
    if (!byTeam.has(e.teamId)) byTeam.set(e.teamId, []);
    byTeam.get(e.teamId).push(e);
  }

  function isFree(hallId, day, f, t, half, except) {
    const hv = halvesOf(halls.get(hallId), half);
    for (const o of byDay.get(K(hallId, day)) ?? []) {
      if (except.includes(o)) continue;
      if (o.f < t && f < o.t && halvesOf(halls.get(hallId), o.half).some((h) => hv.includes(h))) return false;
    }
    for (const b of bookings.get(K(hallId, day)) ?? []) {
      if (b.f < t && f < b.t && b.halves.some((h) => hv.includes(h))) return false;
    }
    return true;
  }

  /** Fönsternivå för passet e på en plats (lägre = bättre, Infinity = inte tillåtet). */
  function classOf(e, m, day, f, t, half) {
    const g = m.group;
    const len = t - f;
    if (len > g.minutes) {
      const allowed = [...primaryWindows(g), ...(g.fallbackWindows ?? [])];
      if (half === 'full' && g.fullCourtWindows) allowed.push(...g.fullCourtWindows);
      if (!fitsAny(day, f, t, allowed)) return Infinity;
    }
    const cores = len > g.minutes ? [[f, f + g.minutes], [t - g.minutes, t]] : [[f, t]];
    for (let i = 0; i < e.tiers.length; i++) {
      for (const [a, b] of cores) if (fitsAny(day, a, b, e.tiers[i])) return i;
    }
    return Infinity;
  }

  const overOf = (m) => Math.max(0, longestRun(new Set((byTeam.get(m.id) ?? []).map((x) => x.day))) - maxDaysInRow(policy, m.required));
  const perDayOk = (id) => {
    const c = new Map();
    for (const x of byTeam.get(id) ?? []) {
      const v = (c.get(x.day) ?? 0) + 1;
      if (v > maxPerDay) return false;
      c.set(x.day, v);
    }
    return true;
  };

  // flyttbara pass och deras möjliga platser (statiskt: fönster, hallens tider, raster, helgregel)
  const movable = [];
  for (const e of entries) {
    if (e.locked || !e.teamId || !e.tiers || !(e.kind === 'policy' || e.kind === 'extra')) continue;
    const m = meta.get(e.teamId);
    if (!m?.group) continue;
    const hall = halls.get(e.hall);
    if (!hall) continue;
    e.cls = classOf(e, m, e.day, e.f, e.t, e.half);
    if (e.cls === Infinity) continue;
    const len = e.t - e.f;
    const step = startStep(hall);
    const modes = hall.halves === 2 ? (e.half === 'full' ? ['full'] : ['A', 'B']) : ['full'];
    const days = new Set(e.tiers.flat().flatMap((w) => w.days));
    const positions = [];
    for (const av of hall.availability ?? []) {
      if (!days.has(av.day)) continue;
      const lo = parseTime(av.from);
      const hi = parseTime(av.to);
      for (let s = Math.ceil(lo / step) * step; s + len <= hi; s += step) {
        if (breaksWeekendRule(policy, m.required, av.day, s)) continue;
        const c = classOf(e, m, av.day, s, s + len, modes[0]);
        if (c > e.cls) continue;
        for (const half of modes) positions.push({ day: av.day, f: s, t: s + len, half, cls: c });
      }
    }
    movable.push({ e, m, positions, mode: e.half === 'full' ? 'full' : 'half', len });
  }
  if (!movable.length) return;
  const rec = new Map(movable.map((a) => [a.e, a]));
  const partners = new Map();
  for (const a of movable) {
    partners.set(
      a,
      movable.filter((b) => b !== a && b.e.hall === a.e.hall && b.len === a.len && b.mode === a.mode && b.e.teamId !== a.e.teamId),
    );
  }
  const overBefore = new Map();
  for (const m of meta.values()) overBefore.set(m.id, overOf(m));

  // cache av poäng
  const dayCache = new Map();
  const teamCache = new Map();
  const dayVal = (k) => {
    if (!dayCache.has(k)) dayCache.set(k, sc.dayValue(k.split('|')[0], byDay.get(k) ?? []));
    return dayCache.get(k);
  };
  const teamVal = (id) => {
    if (!teamCache.has(id)) teamCache.set(id, sc.teamValue(meta.get(id), byTeam.get(id) ?? []));
    return teamCache.get(id);
  };
  function measure(dayKeys, teamIds) {
    let mainDay = 0;
    let block = 0;
    let team = 0;
    for (const k of dayKeys) {
      const r = dayVal(k);
      mainDay += r.mainDay;
      block += r.value;
    }
    for (const id of teamIds) team += teamVal(id);
    return { mainDay, block, team };
  }
  /** Är b minst lika bra som a (lexikografiskt)? */
  function notWorse(a, b) {
    if (b.mainDay !== a.mainDay) return b.mainDay < a.mainDay;
    if (Math.abs(b.block - a.block) > EPS) return b.block > a.block;
    return b.team >= a.team - EPS;
  }

  function place(e, p) {
    const oldK = K(e.hall, e.day);
    const newK = K(e.hall, p.day);
    if (oldK !== newK) {
      const l = byDay.get(oldK);
      l.splice(l.indexOf(e), 1);
      listOf(newK).push(e);
    }
    e.day = p.day;
    e.f = p.f;
    e.t = p.t;
    e.half = p.half;
    e.cls = p.cls;
  }
  const posOf = (e) => ({ day: e.day, f: e.f, t: e.t, half: e.half, cls: e.cls });
  const same = (e, p) => e.day === p.day && e.f === p.f && e.t === p.t && e.half === p.half;

  /** Är alla hårda regler uppfyllda för de flyttade passen och deras lag? */
  function legal(moved) {
    const teams = new Set();
    for (const e of moved) {
      const a = rec.get(e);
      if (e.cls > a.cls0) return false;
      if (breaksWeekendRule(policy, a.m.required, e.day, e.f)) return false;
      if (!isFree(e.hall, e.day, e.f, e.t, e.half, [e])) return false;
      teams.add(a.m);
    }
    for (const m of teams) {
      if (!perDayOk(m.id)) return false;
      if (overOf(m) > overBefore.get(m.id)) return false;
    }
    return true;
  }

  /**
   * Gör ett drag (lista av [pass, ny plats]). Behålls om alla hårda regler håller och resultatet
   * inte blir sämre (huvuddag, block, övrigt); annars ångras det.
   */
  function attempt(moves) {
    for (const [e, p] of moves) {
      if (p.cls === undefined) p.cls = classOf(e, rec.get(e).m, p.day, p.f, p.t, p.half);
      if (p.cls > e.cls) return false; // aldrig sämre tidsfönster än nu
    }
    const dayKeys = new Set();
    const teamIds = new Set();
    for (const [e, p] of moves) {
      dayKeys.add(K(e.hall, e.day));
      dayKeys.add(K(e.hall, p.day));
      teamIds.add(e.teamId);
    }
    const before = measure(dayKeys, teamIds);
    const old = moves.map(([e]) => [e, posOf(e)]);
    for (const [e, p] of moves) place(e, p);
    const clear = () => {
      for (const k of dayKeys) dayCache.delete(k);
      for (const id of teamIds) teamCache.delete(id);
    };
    if (legal(moves.map(([e]) => e))) {
      clear();
      const after = measure(dayKeys, teamIds);
      if (notWorse(before, after)) return true;
    }
    for (const [e, p] of old) place(e, p);
    clear();
    return false;
  }

  const pick = (list) => list[Math.floor(rng() * list.length)];
  const posAt = (e) => ({ day: e.day, f: e.f, t: e.t, half: e.half });

  /** Flytta till en annan plats; ligger ett flyttbart pass i vägen flyttas det vidare (kedja). */
  function tryMove(a) {
    const p = pick(a.positions);
    if (!p || same(a.e, p)) return;
    const blockers = (byDay.get(K(a.e.hall, p.day)) ?? []).filter(
      (o) => o !== a.e && o.f < p.t && p.f < o.t && halvesOf(halls.get(a.e.hall), o.half).some((h) => halvesOf(halls.get(a.e.hall), p.half).includes(h)),
    );
    if (blockers.length === 0) {
      attempt([[a.e, { ...p, cls: undefined }]]);
      return;
    }
    if (blockers.length !== 1 || !rec.has(blockers[0])) return;
    const b = rec.get(blockers[0]);
    // det blockerande passet tar den lediga platsen, eller en slumpad egen plats
    const q = rng() < 0.5 && b.len === a.len && b.mode === a.mode ? posAt(a.e) : pick(b.positions);
    if (!q) return;
    attempt([[a.e, { ...p, cls: undefined }], [b.e, { ...q, cls: undefined }]]);
  }

  /** Byt plats med ett annat lags pass (samma längd och plantyp), eller rotera tre pass. */
  function trySwap(a) {
    const list = partners.get(a);
    if (!list.length) return;
    const b = pick(list);
    if (rng() < 0.7) {
      attempt([[a.e, posAt(b.e)], [b.e, posAt(a.e)]]);
      return;
    }
    const l2 = partners.get(b).filter((c) => c !== a);
    if (!l2.length) return;
    const c = pick(l2);
    attempt([[a.e, posAt(b.e)], [b.e, posAt(c.e)], [c.e, posAt(a.e)]]);
  }

  for (const a of movable) a.cls0 = a.e.cls;
  const n = iterations ?? movable.length * 60;
  for (let i = 0; i < n; i++) {
    const a = movable[Math.floor(rng() * movable.length)];
    if (rng() < 0.5) trySwap(a);
    else tryMove(a);
  }
  for (const a of movable) delete a.e.cls;
}
