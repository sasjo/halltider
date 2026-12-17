// Main day per gender and training blocks (section 3 "Önskemål" in docs/halltidspolicy.md).
//
// Preferences are weighed lexicographically, in this order:
//  1. Hard rules and policy (clashes, hall hours, time windows, max sessions/day, weekend rule,
//     number of policy sessions, open activities). Never touched by the improvement below.
//  2. Main day per gender (policy.genderMainDays): a session on a main day should be on the team's gender's
//     main day. Teams with gender 'X' are neutral.
//  3. Training blocks: on the same day and hall, teams of the same gender follow each other (back to back or
//     in parallel on A/B), preferably adjacent grades. Weighs more the older the teams are.
//  4. Other preferences: Sunday evening, no consecutive days, older teams in their primary window, extra time.
//
// This file contains:
//  - blockReport(state, schedule): metrics (mainDayViolations, genderSwitches, perDay).
//  - makeScorer(state): score per hall/day (tiers 2 and 3) and per team (tier 4).
//  - improveSchedule(...): local search that moves and swaps unlocked sessions as long as all hard
//    rules hold and each session stays in its time window (never a worse tier in the window order).

import { DAYS, parseTime, startStep } from './model.js';
import {
  teamMeta,
  halvesOf,
  fitsAny,
  primaryWindows,
  trainingsOf,
  breaksWeekendRule,
  earlyCount,
  longestRun,
  maxDaysInRow,
} from './validate.js';

/** Weights for tier 3 (training blocks) and tier 4 (other preferences). */
export const SW = {
  switch: 8, // broken block: girls' and boys' teams directly after each other on the same half (× age)
  block: 4, // same gender, adjacent grade, directly after each other (× age × proximity)
  gap: 0.5, // factor when there is a gap between the sessions
  parallel: 2, // same gender at the same time on the other half (× age × proximity)
  mixedParallel: 1, // girls and boys at the same time, one on each half (× age)
  genderDay: 1, // girls and boys on the same day (× smallest weight)
  consecutive: 5, // consecutive days (tier 4)
  sunday: 3, // Sunday evening for teams that do not have two weekday sessions (tier 4)
  fallback: 2, // session in a fallback window (e.g. before 18 for grades 7–9) (tier 4)
  extra: 0.5, // each extra session or extra full court (tier 4)
  extend: 1, // each extension to 90 min: before other extra time, after all preferences (tier 4)
};

const WEEKDAYS = new Set(['mon', 'tue', 'wed', 'thu', 'fri']);
const EPS = 1e-9;
const isPolicyKind = (k) => k === 'policy' || k === undefined;

/** Days that are a main day for some gender, and the main days per gender. */
export function mainDayInfo(policy) {
  const per = policy?.genderMainDays ?? {};
  const all = new Set(Object.values(per).flat());
  return { all, per };
}

/** Is a session for the gender on the wrong main day? (Only applies to days that are a main day for some gender.) */
export function isMainDayViolation(info, gender, day) {
  if (gender !== 'F' && gender !== 'P') return false;
  if (!info.all.has(day)) return false;
  const mine = info.per[gender];
  if (!mine || mine.length === 0) return false;
  return !mine.includes(day);
}

/** Proximity in grade: 1 for same/adjacent, decreasing with distance. */
export function proximity(gd) {
  if (gd <= 1) return 1;
  if (gd === 2) return 0.6;
  if (gd <= 4) return 0.3;
  return 0.1;
}

const sexed = (g) => g === 'F' || g === 'P';

// ---------------------------------------------------------------------------

/**
 * Scoring functions. A "session" here is { teamId, hall, day, f, t, half, kind } with times in minutes.
 * dayValue gives { mainDay, value } for a hall and day (tiers 2 and 3), teamValue tier 4 for a team.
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
        // girls and boys on the same day
    const wByTeam = new Map();
    for (const x of items) if (sexed(x.g)) wByTeam.set(x.m.id, x);
    let wF = 0;
    let wP = 0;
    for (const x of wByTeam.values()) {
      if (x.g === 'F') wF += x.m.weight;
      else wP += x.m.weight;
    }
    value -= SW.genderDay * Math.min(wF, wP);

        // adjacent sessions in each half (full court in both)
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
        // at the same time on separate halves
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
      if (e.kind === 'extra' || e.extraFullCourt) v += SW.extra;
      if (e.t - e.f > g.minutes) v += SW.extend;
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

/** Schedule sessions (with "HH:MM") → scoring sessions (minutes). */
export function toItems(schedule) {
  return schedule.map((e) => ({ ...e, f: parseTime(e.from), t: parseTime(e.to) }));
}

/** Sum of tier 2 (mainDay), tier 3 (block) and tier 4 (team) for a whole schedule. */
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

/** Team sessions per hall|day|half, sorted by time. Full court goes in both halves. */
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
 * Metrics for main day and training blocks.
 * - mainDayViolations: team sessions (policy and extra) on the wrong main day. policyMainDayViolations: policy sessions only.
 * - mainDayViolationsByGroup: { [groupId]: count }.
 * - genderSwitches: number of broken blocks: girls' and boys' teams directly after each other on the same day/hall/half
 *   (full court counts as both halves, teams with gender X are skipped).
 * - perDay[hall][day]: { mainDayViolations, genderSwitches, lanes: { A|B|full: ['16:00–17:00 F14', ...] } }.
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
 * Local search (hill climbing with plateau moves, seeded randomness) over the generator's internal sessions
 * { hall, day, f, t, half, teamId, kind, locked, tiers? }. Changes the sessions in place.
 *
 * Moves: move a session to a free slot, or swap places of two sessions (same hall, length and
 * court type) between two teams. A move is accepted only if
 *  - no clashes arise, the session lies within the hall's hours and on the hall's time grid,
 *  - max sessions per day and the weekend rule hold,
 *  - the session stays in a time window at least as good as the current one (tiers order:
 *    e.g. after 18 before Friday 16–18, full court 21–22 before 20–21, middle school's Mon/Tue sessions
 *    stay Mon/Tue and the Friday session on Friday),
 *  - no team gets more consecutive days over the limit,
 * and if it does not worsen (main day, block, other) lexicographically.
 */
export function improveSchedule({ state, entries, rng, iterations }) {
  const sc = makeScorer(state);
  const { meta, halls, policy } = sc;
  const maxPerDay = policy.maxSessionsPerDay ?? 1;
  const K = (h, d) => `${h}|${d}`;

    // occupancy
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

    /** Window tier for session e at a slot (lower = better, Infinity = not allowed). */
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
  const earlyOverOf = (m) => Math.max(0, earlyCount(m.group, byTeam.get(m.id) ?? []) - (m.group.earlyLimit?.maxSessions ?? Infinity));
  // Locked sessions directly after another locked session are part of the same training.
  const continuation = new Set(trainingsOf(entries.filter((e) => e.locked)).flatMap((tr) => tr.parts.slice(1)));
  const perDayOk = (id) => {
    const c = new Map();
    for (const x of byTeam.get(id) ?? []) {
      if (continuation.has(x)) continue;
      const v = (c.get(x.day) ?? 0) + 1;
      if (v > maxPerDay) return false;
      c.set(x.day, v);
    }
    return true;
  };

    // movable sessions and their possible slots (static: window, hall hours, grid, weekend rule)
  const movable = [];
  for (const e of entries) {
    if (e.locked || !e.teamId || !e.tiers || e.fixedByDraw || !(e.kind === 'policy' || e.kind === 'extra')) continue;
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
  const earlyBefore = new Map();
  for (const m of meta.values()) {
    overBefore.set(m.id, overOf(m));
    if (m.group) earlyBefore.set(m.id, earlyOverOf(m));
  }

    // score cache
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
    /** Is b at least as good as a (lexicographically)? */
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

    /** Are all hard rules satisfied for the moved sessions and their teams? */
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
      if (earlyOverOf(m) > earlyBefore.get(m.id)) return false;
    }
    return true;
  }

  /**
     * Makes a move (list of [session, new slot]). Kept if all hard rules hold and the result
     * does not get worse (main day, block, other); otherwise it is undone.
   */
  function attempt(moves) {
    for (const [e, p] of moves) {
      if (p.cls === undefined) p.cls = classOf(e, rec.get(e).m, p.day, p.f, p.t, p.half);
      if (p.cls > e.cls) return false; // never a worse time window than now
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

    /** Move to another slot; if a movable session is in the way it is moved on (chain). */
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
        // the blocking session takes the free slot, or a random slot of its own
    const q = rng() < 0.5 && b.len === a.len && b.mode === a.mode ? posAt(a.e) : pick(b.positions);
    if (!q) return;
    attempt([[a.e, { ...p, cls: undefined }], [b.e, { ...q, cls: undefined }]]);
  }

    /** Swap places with another team's session (same length and plan type), or rotate three sessions. */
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
