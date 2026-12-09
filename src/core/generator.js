// Schedule generator following the hall-time policy (section 3 in docs/halltidspolicy.md).
//
// Order:
//  1. Locked bookings and locked sessions are kept untouched.
//  2. Sunderbyskolan: preschool class to grade 2 get their sessions.
//  3. Full court in Sundis for teams entitled to it, oldest first, 21–22 before 20–21.
//  4. Base allocation in rounds, oldest first within each round. Afterwards the youngest
//     teams are moved to a fallback window first ("preferably after 18").
//  5. Open activities at their given time if it is free.
//  (2b) Extra time in Sunderbyskolan for teams that confirmed (oldest first, as in Sundis).
//  5b. Extra sessions for very large young groups (policy.largeGroups), youngest first.
//  6. Extra time in Sundis according to policy.extraOrder, one slot at a time, round by round:
//     first all 90-minute extensions, then extra full court and further sessions.
//  7. Local search (src/core/blocks.js): unlocked sessions are moved and swapped between teams to keep
//     teams together by gender (main day) and age (training blocks), without affecting any hard rule,
//     any time window or the number of sessions.
//
// Where several slots are valid, one is picked with seeded randomness, weighted towards slots that give a better
// score (greedy with randomness). The same seed always gives the same result.
//
// The score is lexicographic: hard rules/policy (missing sessions, unplaced open activities)
// ≫ main day per gender ≫ training blocks ≫ other preferences. See blocks.js.

import { DAYS, DAY_NAMES, parseTime, formatTime, startStep, firstPickGender, pickRank } from './model.js';
import { mulberry32 } from './rng.js';
import {
  halvesOf,
  withinAvailability,
  fitsAny,
  primaryWindows,
  teamMeta,
  breaksWeekendRule,
  earlyCount,
  longestRun,
  maxDaysInRow,
  teamReport,
} from './validate.js';
import { makeScorer, preferenceTotals, toItems, improveSchedule, mainDayInfo, isMainDayViolation } from './blocks.js';

export { blockReport } from './blocks.js';

// Weights for local choice and for scoring.
const W = {
  noise: 2.5, // randomness when choosing a slot
  pack: 3, // session adjoins the hall edge or another session (avoids gaps)
  block: 2, // training block (same gender, adjacent grade, back to back)
  parallel: 0.8, // same gender, adjacent grade, at the same time on the other half
  gender: 0.5, // girls and boys on the same day
  switch: 3, // girls and boys back to back on the same half
  mainDay: 25, // session on the other gender's main day
  consecutive: 5, // consecutive days
  sunday: 3, // Sunday evening for teams that do not have two weekday sessions
  fallback: 2, // session in a fallback window (e.g. before 18 for grades 7–9)
};

// Score for the whole schedule: the tiers are separated by large weights (tiers 3 and 4 in blocks.js).
const SCORE = {
  missing: 100000, // missing policy session (tier 1)
  unplacedOpen: 10000, // open activity that did not fit (tier 1)
  mainDay: 1000, // session on the wrong main day (tier 2)
};

const WEEKDAYS = new Set(['mon', 'tue', 'wed', 'thu', 'fri']);

/**
 * Window tiers in the order the generator tries them: firstTryWindows (part of the primary windows, e.g. after 19
 * for grades 7–9 since 18–19 is shared with grades 4–6), the primary windows, then each fallback window.
 */
function windowTiers(group, primary) {
  return [...(group.firstTryWindows ? [group.firstTryWindows] : []), primary, ...(group.fallbackWindows ?? []).map((w) => [w])];
}
const EJECT_DEPTH = 2; // max number of sessions moved in a chain
const EJECT_BRANCH = 6; // max number of alternatives per step in the chain
const key = (hall, day) => `${hall}|${day}`;
const isPolicy = (e) => e.teamId && (e.kind === 'policy' || e.kind === undefined);

function describeWindows(ws) {
  return ws
    .map((w) => {
      const days = w.days.map((d) => DAY_NAMES[d].slice(0, 3).toLowerCase()).join('/');
      const time = w.from || w.to ? ` ${w.from ?? ''}–${w.to ?? ''}` : '';
      return days + time;
    })
    .join(' eller ');
}

/** Main hall = the hall used by the most age groups (Sundis). */
function mainHallId(policy) {
  const n = new Map();
  for (const g of policy.groups) n.set(g.hall, (n.get(g.hall) ?? 0) + 1);
  return [...n.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
}

// ---------------------------------------------------------------------------

export function generate(state, { seed = 1, reserveOpenActivities = true, improve = true, iterations } = {}) {
  const rng = mulberry32(seed);
  const policy = state.policy;
  const halls = new Map(state.halls.map((h) => [h.id, h]));
  const meta = teamMeta(state);
  const mainHall = mainHallId(policy);
  const maxPerDay = policy.maxSessionsPerDay ?? 1;
  const mdInfo = mainDayInfo(policy);

  const entries = []; // internal sessions: { id, hall, day, f, t, half, teamId, kind, locked, orig?, tiers?, mode? }
  const occ = new Map(); // hall|day -> [{ f, t, halves, ref, movable }]
  const teamDays = new Map(); // teamId -> Map(day -> count)
  const unplaced = [];
  const usedIds = new Set(state.schedule.filter((e) => e.locked).map((e) => e.id));
  let idCounter = 0;
  const newId = (prefix = `g${seed}-`) => {
    let id;
    do id = `${prefix}${++idCounter}`;
    while (usedIds.has(id));
    usedIds.add(id);
    return id;
  };
  // Same age: the gender that picks first this season goes first; remaining ties are drawn per seed.
  const tie = new Map([...meta.keys()].map((id) => [id, rng()]));
  const firstGender = firstPickGender(policy, state.seasonStartYear);
  const pick = new Map([...meta.values()].map((m) => [m.id, pickRank(m.team, firstGender)]));
  const sameAge = (a, b) => pick.get(a.id) - pick.get(b.id) || tie.get(a.id) - tie.get(b.id);
  const oldestFirst = (a, b) => b.ageRank - a.ageRank || sameAge(a, b);
  const youngestFirst = (a, b) => a.ageRank - b.ageRank || sameAge(a, b);
  // Moving teams to a fallback window: youngest first, and within the same age the team that picked last moves first.
  const youngestMovesFirst = (a, b) => a.ageRank - b.ageRank || -sameAge(a, b);

    // ---------- occupancy ----------

  function occupy(item) {
    const k = key(item.hall, item.day);
    if (!occ.has(k)) occ.set(k, []);
    occ.get(k).push(item);
  }
  function unoccupy(ref) {
    const list = occ.get(key(ref.hall, ref.day));
    const i = list.findIndex((x) => x.ref === ref);
    if (i >= 0) list.splice(i, 1);
  }
  function blockers(hallId, day, halves, f, t) {
    const list = occ.get(key(hallId, day));
    if (!list) return [];
    return list.filter((it) => it.f < t && f < it.t && it.halves.some((h) => halves.includes(h)));
  }
  function dayCount(teamId, day) {
    return teamDays.get(teamId)?.get(day) ?? 0;
  }
  function bumpDay(teamId, day, d) {
    if (!teamId) return;
    if (!teamDays.has(teamId)) teamDays.set(teamId, new Map());
    const m = teamDays.get(teamId);
    m.set(day, (m.get(day) ?? 0) + d);
    if (m.get(day) <= 0) m.delete(day);
  }
  function addEntry(e) {
    entries.push(e);
    const hall = halls.get(e.hall);
    occupy({ hall: e.hall, day: e.day, f: e.f, t: e.t, halves: halvesOf(hall, e.half), ref: e, movable: !e.locked });
    bumpDay(e.teamId, e.day, 1);
    return e;
  }
  function removeEntry(e) {
    entries.splice(entries.indexOf(e), 1);
    unoccupy(e);
    bumpDay(e.teamId, e.day, -1);
  }
    /** Moves/changes an existing session (new fields in `patch`). */
  function updateEntry(e, patch) {
    unoccupy(e);
    bumpDay(e.teamId, e.day, -1);
    Object.assign(e, patch);
    const hall = halls.get(e.hall);
    occupy({ hall: e.hall, day: e.day, f: e.f, t: e.t, halves: halvesOf(hall, e.half), ref: e, movable: !e.locked });
    bumpDay(e.teamId, e.day, 1);
  }

    // Open activities not yet placed: teams avoid these times if they can.
  let reserved = [];
  const isReserved = (c) => {
    const hall = halls.get(c.hall);
    const hv = halvesOf(hall, c.half);
    return reserved.some(
      (r) => r.hall === c.hall && r.day === c.day && r.f < c.t && c.f < r.t && r.halves.some((h) => hv.includes(h)),
    );
  };

    // ---------- candidates and choice ----------

  function teamDaySet(teamId, extraDay) {
    const s = new Set(teamDays.get(teamId)?.keys() ?? []);
    if (extraDay) s.add(extraDay);
    return s;
  }
  function breaksConsecutive(tm, day) {
    return longestRun(teamDaySet(tm.id, day)) > maxDaysInRow(policy, tm.required);
  }

    /**
     * All valid slots for the team in the windows (hard rules). With allowBlockers also slots with a movable session
     * in the way. With largeGroup (extra session for a very large group) the weekend rule and earlyLimit do not apply.
     */
  function slotCandidates(tm, windows, mode, minutes, { hallId = tm.group.hall, allowBlockers = false, largeGroup = false } = {}) {
    const hall = halls.get(hallId);
    if (!hall) return [];
    const el = largeGroup ? null : tm.group.earlyLimit;
    const earlyFull = el && hallId === tm.group.hall
      && earlyCount(tm.group, entries.filter((e) => e.teamId === tm.id)) >= el.maxSessions;
    const elFrom = earlyFull && el.from ? parseTime(el.from) : 0;
    const elTo = earlyFull ? parseTime(el.to) : 0;
    const halves = hall.halves === 2 ? (mode === 'full' ? ['full'] : ['A', 'B']) : ['full'];
    const step = startStep(hall);
    const seen = new Set();
    const out = [];
    for (const w of windows) {
      for (const day of w.days) {
        if (dayCount(tm.id, day) >= maxPerDay) continue;
        for (const av of hall.availability ?? []) {
          if (av.day !== day) continue;
          const lo = Math.max(parseTime(av.from), w.from ? parseTime(w.from) : 0);
          const hi = Math.min(parseTime(av.to), w.to ? parseTime(w.to) : 24 * 60);
          for (let s = Math.ceil(lo / step) * step; s + minutes <= hi; s += step) {
            if (!largeGroup && breaksWeekendRule(policy, tm.required, day, s)) continue;
            if (earlyFull && s < elTo && elFrom < s + minutes) continue;
            for (const half of halves) {
              const k = `${day}|${s}|${half}`;
              if (seen.has(k)) continue;
              seen.add(k);
              const bl = blockers(hallId, day, halvesOf(hall, half), s, s + minutes);
              const c = { hall: hallId, day, f: s, t: s + minutes, half, blockers: bl };
              if (bl.length === 0) out.push(c);
              else if (allowBlockers && bl.length === 1 && bl[0].movable && bl[0].ref.tiers && bl[0].ref.teamId !== tm.id) out.push(c);
            }
          }
        }
      }
    }
    return out;
  }

    /**
     * Local score for putting the team in slot c (higher = better). With `pack: false` only the preferences
     * count (main day, blocks, consecutive days, Sunday), not how well the slot fills the hall.
     */
  function localScore(tm, c, { pack = true } = {}) {
    const hall = halls.get(c.hall);
    const hv = halvesOf(hall, c.half);
    let startTouch = (hall.availability ?? []).some((a) => a.day === c.day && parseTime(a.from) === c.f);
    let endTouch = (hall.availability ?? []).some((a) => a.day === c.day && parseTime(a.to) === c.t);
    let s = 0;
    for (const it of occ.get(key(c.hall, c.day)) ?? []) {
      if (c.blockers?.includes(it)) continue;
      const sameHalf = it.halves.some((h) => hv.includes(h));
      if (sameHalf && it.t === c.f) startTouch = true;
      if (sameHalf && it.f === c.t) endTouch = true;
      const e = it.ref;
      if (!e.teamId || e.teamId === tm.id) continue;
      const o = meta.get(e.teamId);
      if (!o) continue;
      const g1 = tm.team.gender;
      const g2 = o.team.gender;
      if (g1 === 'X' || g2 === 'X') continue;
      if (g1 === g2) {
        const gd = Math.abs(o.blockGrade - tm.blockGrade);
        if (gd <= 2) {
          const f = (gd <= 1 ? 1 : 0.5) * ((o.weight + tm.weight) / 2);
          if (it.t === c.f || it.f === c.t) s += W.block * f;
          else if (it.f < c.t && c.f < it.t) s += W.parallel * f;
        }
      } else {
        s -= W.gender * tm.weight;
        if (sameHalf && (it.t === c.f || it.f === c.t)) s -= W.switch * tm.weight;
      }
    }
    if (isMainDayViolation(mdInfo, tm.team.gender, c.day)) s -= W.mainDay;
    if (pack) s += W.pack * ((startTouch ? 1 : 0) + (endTouch ? 1 : 0));
    if (breaksConsecutive(tm, c.day)) s -= W.consecutive * tm.weight;
    if (c.day === 'sun') {
      const weekdays = [...teamDaySet(tm.id)].filter((d) => WEEKDAYS.has(d)).length;
      s += weekdays >= 2 ? 0.5 : -W.sunday * tm.weight;
    }
    return s;
  }

  /**
   * The draw: the day is chosen with the local score (main day, blocks, ...) and some randomness. On that day the
   * team takes the latest time in the main hall and the earliest time in other halls (Sunderbyskolan).
   */
  function choose(tm, cands) {
    let best = null;
    let bestV = -Infinity;
    for (const c of cands) {
      const v = localScore(tm, c) + rng() * W.noise;
      if (v > bestV) {
        bestV = v;
        best = c;
      }
    }
    if (!best) return null;
    const dir = best.hall === mainHall ? 1 : -1;
    let pick = best;
    for (const c of cands) if (c.day === best.day && c.half === best.half && dir * c.f > dir * pick.f) pick = c;
    return pick;
  }

  function commit(tm, c, kind, extra = {}) {
    return addEntry({
      id: newId(),
      hall: c.hall,
      day: c.day,
      f: c.f,
      t: c.t,
      half: c.half,
      teamId: tm.id,
      kind,
      locked: false,
      ...extra,
    });
  }

    /** Tries to find a slot in the tiers in order; open activities' times are avoided where possible. */
  function findSlot(tm, tiers, mode, minutes, opts = {}) {
    const strictPasses = opts.passes ?? (reserved.length ? [true, false] : [false]);
    for (const strict of strictPasses) {
      for (const tier of tiers) {
        let cands = slotCandidates(tm, tier, mode, minutes, opts);
        if (opts.filter) cands = cands.filter(opts.filter);
        if (strict) cands = cands.filter((c) => !isReserved(c));
        if (cands.length) return choose(tm, cands);
      }
    }
    return null;
  }

  /**
     * Places a policy session. Order: free slot outside open activities' times → move other
     * teams' sessions (chain of at most EJECT_DEPTH steps) so that such a slot is freed → the same two steps
     * where an open activity wanted the time.
   */
  function placePolicy(tm, tiers, mode, extra = {}, { eject = true } = {}) {
    const e = {
      id: newId(), hall: tm.group.hall, day: null, f: 0, t: tm.group.minutes, half: null,
      teamId: tm.id, kind: 'policy', locked: false, tiers, mode, ...extra,
    };
    const strictPasses = reserved.length ? [true, false] : [false];
    for (const strict of strictPasses) {
      if (placeChain(e, eject ? EJECT_DEPTH : 0, strict, new Set([e]))) return e;
    }
    return placeAfterLeavingEarly(tm, e, strictPasses, eject);
  }

  /**
   * The team's earlyLimit (e.g. grades 4–6: at most one session 16–17) may be used up by an earlier session, while
   * the new one only fits in the early window. Then move an earlier early session out of the window and try again.
   */
  function placeAfterLeavingEarly(tm, e, strictPasses, eject) {
    const el = tm.group.earlyLimit;
    if (!el) return null;
    const lo = el.from ? parseTime(el.from) : 0;
    const hi = parseTime(el.to);
    const inEarly = (x) => x.f < hi && lo < x.t;
    const early = entries.filter((x) => x.teamId === tm.id && !x.locked && !x.largeGroup && x.kind === 'policy'
      && x.tiers && x.hall === tm.group.hall && inEarly(x));
    for (const x of early) {
      const pos = { hall: x.hall, day: x.day, f: x.f, t: x.t, half: x.half };
      removeEntry(x);
      const c = findSlot(tm, x.tiers, x.mode ?? modeFor(tm.group, x.hall), x.t - x.f, {
        hallId: x.hall,
        filter: (y) => !inEarly(y),
      });
      if (c) {
        Object.assign(x, { hall: c.hall, day: c.day, f: c.f, t: c.t, half: c.half });
        addEntry(x);
        for (const strict of strictPasses) {
          if (placeChain(e, eject ? EJECT_DEPTH : 0, strict, new Set([e, x]))) return e;
        }
        removeEntry(x);
      }
      Object.assign(x, pos);
      addEntry(x);
    }
    return null;
  }

  /**
     * Puts session e (not yet placed) in a valid slot within e.tiers. If no free slot exists,
     * a blocking session is moved recursively. On failure everything is left as it was.
   */
  function placeChain(e, depth, strict, visited) {
    const tm = meta.get(e.teamId);
    const minutes = e.t - e.f;
    const spot = findSlot(tm, e.tiers, e.mode, minutes, { passes: [strict], hallId: e.hall });
    if (spot) {
      Object.assign(e, { hall: spot.hall, day: spot.day, f: spot.f, t: spot.t, half: spot.half });
      addEntry(e);
      return true;
    }
    if (depth <= 0) return false;
    const saved = { hall: e.hall, day: e.day, f: e.f, t: e.t, half: e.half };
    for (const tier of e.tiers) {
      let cands = slotCandidates(tm, tier, e.mode, minutes, { allowBlockers: true, hallId: e.hall }).filter(
        (x) => x.blockers.length === 1 && !visited.has(x.blockers[0].ref),
      );
      if (strict) cands = cands.filter((x) => !isReserved(x));
      cands = cands
        .map((x) => ({ x, v: localScore(tm, x) + rng() * W.noise }))
        .sort((a, b) => b.v - a.v)
        .slice(0, EJECT_BRANCH)
        .map((a) => a.x);
      for (const cand of cands) {
        const b = cand.blockers[0].ref;
        const bPos = { hall: b.hall, day: b.day, f: b.f, t: b.t, half: b.half };
        removeEntry(b);
        Object.assign(e, { hall: cand.hall, day: cand.day, f: cand.f, t: cand.t, half: cand.half });
        addEntry(e);
        visited.add(b);
        if (placeChain(b, depth - 1, strict, visited)) return true;
        visited.delete(b);
        removeEntry(e);
        Object.assign(e, saved);
        Object.assign(b, bPos);
        addEntry(b);
      }
    }
    return false;
  }

    /** Moves team sessions that sit on open activities' wanted times, if possible without any team losing sessions. */
  function freeReservedSlots() {
    const onReserved = entries.filter((e) => !e.locked && e.teamId && e.tiers && isReserved(e));
    for (const e of onReserved) {
      const pos = { hall: e.hall, day: e.day, f: e.f, t: e.t, half: e.half };
      removeEntry(e);
      if (!placeChain(e, EJECT_DEPTH, true, new Set([e]))) {
        Object.assign(e, pos);
        addEntry(e);
      }
    }
  }

  function modeFor(group, hallId = group.hall) {
    const hall = halls.get(hallId);
    if (!hall || hall.halves !== 2) return 'full';
    return group.court === 'full' ? 'full' : 'half';
  }

  function tiersFor(group, idx) {
    const primary = group.sessionWindows?.[idx] ?? group.windows ?? (group.sessionWindows ?? []).flat();
    return windowTiers(group, primary);
  }

    // ---------- step 1: locked bookings and locked sessions ----------

  for (const b of state.lockedBookings ?? []) {
    const hall = halls.get(b.hall);
    if (!hall) continue;
    occupy({ hall: b.hall, day: b.day, f: parseTime(b.from), t: parseTime(b.to), halves: halvesOf(hall, b.half ?? 'full'), ref: { booking: true, ...b }, movable: false });
  }

  const progress = new Map(); // teamId -> { count, full, filled:Set, failedIdx:Set, failed }
  for (const m of meta.values()) progress.set(m.id, { count: 0, full: 0, filled: new Set(), failedIdx: new Set(), failed: false });

  const lockedOpen = new Set();
  for (const e of state.schedule ?? []) {
    if (!e.locked) continue;
    const hall = halls.get(e.hall);
    if (!hall) continue;
    addEntry({ id: e.id, hall: e.hall, day: e.day, f: parseTime(e.from), t: parseTime(e.to), half: e.half, teamId: e.teamId ?? null, kind: e.kind, locked: true, orig: e });
    if (e.activityId) lockedOpen.add(e.activityId);
    const m = e.teamId && meta.get(e.teamId);
    if (!m || !m.group || !isPolicy(e)) continue;
    const p = progress.get(m.id);
    p.count++;
    if (e.half === 'full' && hall.halves === 2) p.full++;
    if (m.group.sessionWindows) {
      const f = parseTime(e.from);
      const t = parseTime(e.to);
      let idx = m.group.sessionWindows.findIndex((ws, i) => !p.filled.has(i) && fitsAny(e.day, f, t, ws));
      if (idx < 0) idx = m.group.sessionWindows.findIndex((_, i) => !p.filled.has(i));
      if (idx >= 0) p.filled.add(idx);
    }
  }

  reserved = reserveOpenActivities
    ? (state.openActivities ?? [])
        .filter((a) => !lockedOpen.has(a.id) && halls.has(a.hall))
        .map((a) => ({ hall: a.hall, day: a.day, f: parseTime(a.from), t: parseTime(a.to), halves: halvesOf(halls.get(a.hall), a.half ?? 'full') }))
    : [];

    // Teams that can get times.
  const active = [];
  for (const m of meta.values()) {
    if (!m.group) {
      unplaced.push({ teamId: m.id, reason: m.error });
      continue;
    }
    if (!halls.has(m.group.hall)) {
      if (m.required > 0) unplaced.push({ teamId: m.id, reason: `${m.team.name}: hallen "${m.group.hall}" finns inte` });
      continue;
    }
    active.push(m);
  }

    /** Next policy session for the team. */
  function placeNext(m) {
    const p = progress.get(m.id);
    const g = m.group;
    let idx = p.count;
    if (g.sessionWindows) {
      idx = -1;
      for (let i = 0; i < Math.max(m.required, g.sessionWindows.length); i++) {
        if (!p.filled.has(i) && !p.failedIdx.has(i)) {
          idx = i;
          break;
        }
      }
      if (idx < 0) {
        p.failed = true;
        return;
      }
    }
    const e = placePolicy(m, tiersFor(g, idx), modeFor(g));
    if (e) {
      p.count++;
      p.filled.add(idx);
    } else if (g.sessionWindows) {
      p.failedIdx.add(idx);
    } else {
      p.failed = true;
    }
  }

  function rounds(list) {
    const maxReq = Math.max(0, ...list.map((m) => m.required));
    for (let r = 1; r <= maxReq; r++) {
      const order = list
        .filter((m) => {
          const p = progress.get(m.id);
          return !p.failed && p.count < r && p.count < m.required;
        })
        .sort(oldestFirst);
      for (const m of order) placeNext(m);
    }
  }

    // ---------- step 2: Sunderbyskolan (groups in halls other than the main hall) ----------

  const secondary = active.filter((m) => m.group.hall !== mainHall);
  rounds(secondary);
  for (const hallId of new Set(secondary.map((m) => m.group.hall))) youngestEarliest(hallId);

  /**
   * The draw outside the main hall: the earliest times were filled first (oldest team first if they do not
   * suffice); now the youngest teams get the earliest of those times. Teams with one session there take part.
   * The result is kept out of the local search (fixedByDraw); the times can be swapped manually afterwards.
   */
  function youngestEarliest(hallId) {
    const es = entries.filter((e) => e.hall === hallId && e.kind === 'policy' && !e.locked && e.teamId && e.tiers);
    const count = new Map();
    for (const e of es) count.set(e.teamId, (count.get(e.teamId) ?? 0) + 1);
    const list = es.filter((e) => count.get(e.teamId) === 1);
    const slots = list.map((e) => ({ day: e.day, f: e.f, t: e.t, half: e.half, v: rng() }));
    const order = list.map((e) => ({ e, m: meta.get(e.teamId) })).sort((a, b) => youngestFirst(a.m, b.m));
    for (const e of list) removeEntry(e);
    const free = [...slots];
    const plan = [];
    for (const { e, m } of order) {
      const fits = free.filter((s) => s.t - s.f === e.t - e.f && fitsAny(s.day, s.f, s.t, e.tiers.flat())
        && dayCount(m.id, s.day) < maxPerDay && !breaksWeekendRule(policy, m.required, s.day, s.f));
      if (!fits.length) break;
      const first = Math.min(...fits.map((s) => s.f));
      const pick = fits
        .filter((s) => s.f === first)
        .sort((a, b) => Number(isMainDayViolation(mdInfo, m.team.gender, a.day)) - Number(isMainDayViolation(mdInfo, m.team.gender, b.day)) || a.v - b.v)[0];
      free.splice(free.indexOf(pick), 1);
      plan.push([e, pick]);
    }
    if (plan.length === list.length) {
      for (const [e, s] of plan) Object.assign(e, { day: s.day, f: s.f, t: s.t, half: s.half, fixedByDraw: true });
    }
    for (const e of list) addEntry(e);
  }

    // ---------- step 3: full court ----------

  const main = active.filter((m) => m.group.hall === mainHall);
  for (const m of main.filter((x) => x.fullCourt && x.group.fullCourtWindows?.length).sort(oldestFirst)) {
    const p = progress.get(m.id);
    if (p.full >= (m.group.fullCourtSessions ?? 1) || p.count >= m.required) continue;
    const tiers = m.group.fullCourtWindows.map((w) => [w]);
    const e = placePolicy(m, tiers, 'full', { fullCourt: true }, { eject: false });
    if (e) {
      p.count++;
      p.full++;
    }
  }

    // ---------- step 4: base allocation in rounds ----------

  rounds(main);
  freeReservedSlots();

    // The youngest teams are moved first: swap an older team's fallback time for a younger team's regular time, if the
    // younger team may train then (in its own windows or its fallback windows).
  youngestMovedFirst();

  function youngestMovedFirst() {
    for (let guard = 0; guard < 200; guard++) {
      const fb = entries
        .filter((e) => {
          if (e.locked || e.kind !== 'policy' || !e.teamId || e.half === 'full') return false;
          const g = meta.get(e.teamId).group;
          return g.fallbackWindows && e.hall === g.hall && !fitsAny(e.day, e.f, e.t, primaryWindows(g));
        })
        .sort((a, b) => oldestFirst(meta.get(a.teamId), meta.get(b.teamId)));
      let swapped = false;
      for (const f of fb) {
        const O = meta.get(f.teamId);
        const options = entries.filter((p) => {
          if (p.locked || p.kind !== 'policy' || !p.teamId || p.teamId === O.id || p.half === 'full') return false;
          if (p.hall !== f.hall || p.t - p.f !== f.t - f.f) return false;
          const Y = meta.get(p.teamId);
          const gy = Y.group;
          if (Y.ageRank >= O.ageRank || gy.hall !== O.group.hall) return false;
          if (!fitsAny(p.day, p.f, p.t, primaryWindows(gy)) || !fitsAny(p.day, p.f, p.t, primaryWindows(O.group))) return false;
          // The younger team's session must still be within that session's own windows (e.g. Friday for grades 4–6).
          if (!fitsAny(f.day, f.f, f.t, p.tiers?.flat() ?? [...primaryWindows(gy), ...(gy.fallbackWindows ?? [])])) return false;
          if (p.day !== f.day) {
            if (dayCount(O.id, p.day) >= maxPerDay || dayCount(Y.id, f.day) >= maxPerDay) return false;
          }
          if (breaksWeekendRule(policy, O.required, p.day, p.f) || breaksWeekendRule(policy, Y.required, f.day, f.f)) return false;
          if (gy.earlyLimit) {
            const after = [...entries.filter((x) => x.teamId === Y.id && x !== p), f];
            if (earlyCount(gy, after) > gy.earlyLimit.maxSessions) return false;
          }
          return true;
        });
        if (!options.length) continue;
        options.sort((a, b) => youngestMovesFirst(meta.get(a.teamId), meta.get(b.teamId)));
        const p = options[0];
        const Y = meta.get(p.teamId);
        bumpDay(O.id, f.day, -1);
        bumpDay(Y.id, p.day, -1);
        [f.teamId, p.teamId] = [Y.id, O.id];
        [f.tiers, p.tiers] = [p.tiers, f.tiers];
        bumpDay(Y.id, f.day, 1);
        bumpDay(O.id, p.day, 1);
        swapped = true;
        break;
      }
      if (!swapped) break;
    }
  }

  for (const m of active) {
    const p = progress.get(m.id);
    if (p.count < m.required) {
      const g = m.group;
      const where = describeWindows(g.sessionWindows ? g.sessionWindows.filter((_, i) => !p.filled.has(i)).flat() : [...(g.windows ?? []), ...(g.fallbackWindows ?? [])]);
      unplaced.push({
        teamId: m.id,
        reason: `${m.team.name} saknar ${m.required - p.count} av ${m.required} policypass: ingen ledig tid i ${halls.get(g.hall).name} (${where})`,
      });
    }
  }

    // ---------- step 5: open activities ----------

  reserved = [];
  for (const a of state.openActivities ?? []) {
    if (lockedOpen.has(a.id)) continue;
    const hall = halls.get(a.hall);
    const f = parseTime(a.from);
    const t = parseTime(a.to);
    const half = hall && hall.halves === 2 ? a.half ?? 'full' : 'full';
    let why = null;
    if (!hall) why = `hallen "${a.hall}" finns inte`;
    else if (!withinAvailability(hall, a.day, f, t)) why = 'tiden ligger utanför hallens tider';
    else if (blockers(a.hall, a.day, halvesOf(hall, half), f, t).length) why = 'tiden är upptagen';
    if (why) {
      unplaced.push({ teamId: null, activityId: a.id, reason: `${a.label} ${DAY_NAMES[a.day]} ${a.from}–${a.to}: ${why}` });
      continue;
    }
    addEntry({ id: newId(`open-${seed}-`), hall: a.hall, day: a.day, f, t, half, teamId: null, kind: 'open', locked: false, label: a.label, activityId: a.id });
  }

    // ---------- step 2b: extra time in Sunderbyskolan ----------

  const noExtras = (m) => m.team.declinesExtras === true || (m.team.declinedSessions ?? 0) > 0 || m.required === 0;
  const sbHall = secondary[0]?.group.hall ?? policy.groups.find((g) => g.hall !== mainHall)?.hall;
  if (sbHall && halls.has(sbHall)) {
    const sbWindows = policy.groups.filter((g) => g.hall === sbHall).flatMap((g) => g.windows ?? []);
    // The groups that may get extra time there; oldest team first, as in Sundis.
    const sbGroups = policy.sunderbyskolanExtraOrder ?? [];
    const list = main
      .filter((m) => sbGroups.includes(m.group.id) && m.team.wantsSunderbyskolanExtra === true && !noExtras(m))
      .sort(oldestFirst);
    for (const m of list) {
      const c = findSlot(m, [sbWindows], 'full', m.group.minutes, { hallId: sbHall });
      if (c) commit(m, c, 'extra', { tiers: [sbWindows] });
    }
  }

    // ---------- step 5b: extra sessions for very large groups ----------
  // At most maxPlayersPerSession per training: one extra session per training and started group of that size
  // beyond the first. Taken from what is left in the hall before the extra time, youngest first, round by round.
  // The weekend rule does not apply to them.

  const lg = policy.largeGroups;
  if (lg && halls.has(lg.hall)) {
    const lgMode = halls.get(lg.hall).halves === 2 ? 'half' : 'full';
    const wanted = new Map();
    for (const m of active) {
      const n = m.team.squadSize;
      if (!lg.groups.includes(m.group.id) || noExtras(m) || typeof n !== 'number' || n <= lg.maxPlayersPerSession) continue;
      wanted.set(m.id, m.required * (Math.ceil(n / lg.maxPlayersPerSession) - 1));
    }
    const lgTeams = [...wanted.keys()].map((id) => meta.get(id)).sort(youngestFirst);
    for (let round = 0; round < 100; round++) {
      let any = false;
      for (const m of lgTeams) {
        if (!(wanted.get(m.id) > 0)) continue;
        const minutes = lg.minutes ?? m.group.minutes;
        const opts = { hallId: lg.hall, largeGroup: true };
        // Preferably without consecutive days; the group is split, so it is allowed if nothing else is free.
        const c = findSlot(m, [lg.windows], lgMode, minutes, { ...opts, filter: (x) => !breaksConsecutive(m, x.day) })
          ?? findSlot(m, [lg.windows], lgMode, minutes, opts);
        if (!c) {
          wanted.set(m.id, 0);
          continue;
        }
        commit(m, c, 'extra', { tiers: [lg.windows], largeGroup: true });
        wanted.set(m.id, wanted.get(m.id) - 1);
        any = true;
      }
      if (!any) break;
    }
  }

    // ---------- step 6: extra time in Sundis ----------

  const extraTeams = main.filter((m) => !noExtras(m));
  const order = [];
  const used = new Set();
  for (const item of policy.extraOrder ?? []) {
    let list;
    if (item.rest) list = extraTeams.filter((m) => !used.has(m.id));
    else list = extraTeams.filter((m) => !used.has(m.id) && m.group.id === item.group && (item.sessions == null || m.baseSessions === item.sessions));
    for (const m of list.sort(oldestFirst)) {
      used.add(m.id);
      order.push(m);
    }
  }

  function tryExtend(m) {
    const g = m.group;
    const ls = g.longSessions;
    if (!ls) return false;
    const mine = entries.filter((e) => e.teamId === m.id && e.hall === g.hall);
    if (mine.filter((e) => e.t - e.f >= ls.minutes).length >= ls.count) return false;
    const add = ls.minutes - g.minutes;
    const allowed = [...primaryWindows(g), ...(g.fallbackWindows ?? [])];
    const cands = [];
    for (const e of mine) {
      if (e.locked || e.kind !== 'policy' || e.t - e.f !== g.minutes) continue;
      const hall = halls.get(e.hall);
      const hv = halvesOf(hall, e.half);
      for (const [nf, nt] of [[e.f, e.t + add], [e.f - add, e.t]]) {
        if (!withinAvailability(hall, e.day, nf, nt) || !fitsAny(e.day, nf, nt, allowed)) continue;
        if (breaksWeekendRule(policy, m.required, e.day, nf)) continue;
        if (blockers(e.hall, e.day, hv, nf, nt).some((it) => it.ref !== e)) continue;
        cands.push({ e, nf, nt, v: rng() });
      }
    }
    if (cands.length) {
      const c = cands.sort((a, b) => b.v - a.v)[0];
      updateEntry(c.e, { f: c.nf, t: c.nt });
      return true;
    }
    return relocateLong(m, mine, ls);
  }

  /** Preferences only, for checking that a move made for a 90-minute session costs no preference. */
  const prefScore = (tm, c) => localScore(tm, c, { pack: false });
  const PREF_EPS = 1e-9;

  /**
   * No session can grow where it is: move one of the team's 60-minute half-court policy sessions to a free
   * spot that fits the long length, within the windows it was placed under. A session in its primary window
   * only moves within the primary window. Extra time never goes before the preferences, so the move must not
   * make the team's preferences worse (main day, blocks, consecutive days, Sunday).
   */
  function relocateLong(m, mine, ls) {
    const g = m.group;
    const movable = mine.filter((e) => !e.locked && e.kind === 'policy' && e.t - e.f === g.minutes && e.half !== 'full' && e.tiers);
    let best = null;
    for (const e of movable) {
      const inPrimary = fitsAny(e.day, e.f, e.t, e.tiers[0]);
      const tiers = inPrimary ? [e.tiers[0]] : e.tiers;
      const pos = { hall: e.hall, day: e.day, f: e.f, t: e.t, half: e.half };
      removeEntry(e);
      // Scored with e removed, so the day it leaves does not count.
      const before = prefScore(m, pos);
      const c = findSlot(m, tiers, modeFor(g, e.hall), ls.minutes, {
        hallId: e.hall,
        filter: (x) => !breaksConsecutive(m, x.day) && prefScore(m, x) >= before - PREF_EPS,
      });
      const v = c ? localScore(m, c) - localScore(m, pos) : 0;
      Object.assign(e, pos);
      addEntry(e);
      if (!c) continue;
      if (!best || v > best.v) best = { e, c, v };
    }
    if (best) {
      const { e, c } = best;
      updateEntry(e, { hall: c.hall, day: c.day, f: c.f, t: c.t, half: c.half });
      return true;
    }
    return relocateLongMovingOne(m, movable, ls);
  }

  /** Index of the first tier the session fits in where it is now (Infinity if none). */
  function tierOf(e) {
    const i = e.tiers.findIndex((ws) => fitsAny(e.day, e.f, e.t, ws));
    return i < 0 ? Infinity : i;
  }

  /**
   * Free time is often split into 30- and 60-minute gaps. Make room for a long session by moving one other
   * team's session to a free spot that is at least as good a time window for that team (never from the primary window
   * to a fallback window), without new consecutive days for it. Neither team's preferences may get worse.
   */
  function relocateLongMovingOne(m, movable, ls) {
    const g = m.group;
    for (const e of movable) {
      const tiers = fitsAny(e.day, e.f, e.t, e.tiers[0]) ? [e.tiers[0]] : e.tiers;
      const pos = { hall: e.hall, day: e.day, f: e.f, t: e.t, half: e.half };
      removeEntry(e);
      const before = prefScore(m, pos);
      const spots = tiers
        .flatMap((tier) => slotCandidates(m, tier, modeFor(g, e.hall), ls.minutes, { hallId: e.hall, allowBlockers: true }))
        .filter((x) => x.blockers.length === 1 && !x.blockers[0].ref.locked && !breaksConsecutive(m, x.day))
        .filter((x) => prefScore(m, x) >= before - PREF_EPS)
        .map((x) => ({ x, v: localScore(m, x) + rng() * W.noise }))
        .sort((a, b) => b.v - a.v)
        .slice(0, EJECT_BRANCH * 2);
      for (const { x } of spots) {
        const b = x.blockers[0].ref;
        const bm = meta.get(b.teamId);
        const bTier = tierOf(b);
        if (!bm || bTier === Infinity) continue;
        const bPos = { hall: b.hall, day: b.day, f: b.f, t: b.t, half: b.half };
        removeEntry(b);
        const bBefore = prefScore(bm, bPos);
        Object.assign(e, { hall: x.hall, day: x.day, f: x.f, t: x.t, half: x.half });
        addEntry(e);
        const bc = findSlot(bm, b.tiers.slice(0, bTier + 1), b.half === 'full' ? 'full' : modeFor(bm.group, b.hall), bPos.t - bPos.f, {
          hallId: b.hall,
          passes: [false],
          filter: (y) => longestRun(teamDaySet(bm.id, y.day)) <= Math.max(maxDaysInRow(policy, bm.required), longestRun(teamDaySet(bm.id)))
            && prefScore(bm, y) >= bBefore - PREF_EPS,
        });
        if (bc) {
          Object.assign(b, { hall: bc.hall, day: bc.day, f: bc.f, t: bc.t, half: bc.half });
          addEntry(b);
          return true;
        }
        removeEntry(e);
        Object.assign(b, bPos);
        addEntry(b);
      }
      Object.assign(e, pos);
      addEntry(e);
    }
    return false;
  }

  function tryExtraFullCourt(m) {
    const g = m.group;
    if (!g.extraFullCourt) return false;
    if (!(typeof m.team.squadSize === 'number' && m.team.squadSize >= policy.fullCourtMinSquad)) return false;
    const hall = halls.get(g.hall);
    if (hall.halves !== 2) return false;
    const mine = entries.filter((e) => e.teamId === m.id && e.hall === g.hall);
    if (mine.some((e) => e.half === 'full')) return false;
    const up = mine
      .filter((e) => !e.locked && (e.half === 'A' || e.half === 'B'))
      .filter((e) => blockers(e.hall, e.day, ['A', 'B'], e.f, e.t).every((it) => it.ref === e))
      .map((e) => ({ e, v: rng() }))
      .sort((a, b) => b.v - a.v);
    if (up.length) {
      updateEntry(up[0].e, { half: 'full', extraFullCourt: true });
      return true;
    }
    const tiers = windowTiers(g, primaryWindows(g));
    const c = findSlot(m, tiers, 'full', g.minutes, {
      filter: (x) => !breaksConsecutive(m, x.day),
    });
    if (!c) return false;
    commit(m, c, 'extra', { tiers });
    return true;
  }

  function tryExtraSession(m) {
    const g = m.group;
    const tiers = windowTiers(g, primaryWindows(g));
    const c = findSlot(m, tiers, modeFor(g), g.minutes, {
      filter: (x) => !breaksConsecutive(m, x.day),
    });
    if (!c) return false;
    commit(m, c, 'extra', { tiers });
    return true;
  }

  // First all 90-minute extensions, round by round, so another team's extra session never takes their room.
  for (let round = 0; round < 100; round++) {
    let any = false;
    for (const m of order) if (tryExtend(m)) any = true;
    if (!any) break;
  }
  for (let round = 0; round < 100; round++) {
    let any = false;
    for (const m of order) {
      if (tryExtend(m) || tryExtraFullCourt(m) || tryExtraSession(m)) any = true;
    }
    if (!any) break;
  }

    // ---------- step 7: local search for main day and training blocks ----------

  if (improve) improveSchedule({ state, entries, rng, iterations });

    // ---------- result ----------

  const hallOrder = new Map(state.halls.map((h, i) => [h.id, i]));
  const halfOrder = { A: 0, B: 1, full: 2 };
  const schedule = entries
    .slice()
    .sort(
      (a, b) =>
        hallOrder.get(a.hall) - hallOrder.get(b.hall) ||
        DAYS.indexOf(a.day) - DAYS.indexOf(b.day) ||
        a.f - b.f ||
        halfOrder[a.half] - halfOrder[b.half] ||
        String(a.teamId).localeCompare(String(b.teamId)),
    )
    .map(toEntry);

  return {
    seed,
    schedule,
    report: teamReport(state, schedule),
    score: scoreSchedule(state, schedule, unplaced),
    unplaced,
  };
}

function toEntry(e) {
  if (e.orig) return structuredClone(e.orig);
  const out = {
    id: e.id,
    hall: e.hall,
    day: e.day,
    from: formatTime(e.f),
    to: formatTime(e.t),
    half: e.half,
    teamId: e.teamId,
    kind: e.kind,
    locked: false,
  };
  if (e.label) out.label = e.label;
  if (e.activityId) out.activityId = e.activityId;
  if (e.extraFullCourt) out.extraFullCourt = true;
  if (e.largeGroup) out.largeGroup = true;
  return out;
}

// ---------------------------------------------------------------------------

/**
 * Score for a schedule according to section 3 (higher = better). Lexicographic in practice:
 * missing policy sessions and unplaced open activities ≫ sessions on the wrong main day ≫ training blocks
 * (blocks.js, tier 3) ≫ other preferences (Sunday evening, consecutive days, after 19, extra time).
 */
export function scoreSchedule(state, schedule, unplaced = []) {
  const scorer = makeScorer(state);
  let score = 0;
  const policyCount = new Map();
  for (const e of schedule) if (isPolicy(e)) policyCount.set(e.teamId, (policyCount.get(e.teamId) ?? 0) + 1);
  for (const m of scorer.meta.values()) {
    if (!m.group) continue;
    score -= SCORE.missing * Math.max(0, m.required - (policyCount.get(m.id) ?? 0));
  }
  for (const u of unplaced) if (!u.teamId) score -= SCORE.unplacedOpen;
  const p = preferenceTotals(scorer, toItems(schedule));
  score += -SCORE.mainDay * p.mainDay + p.block + p.team;
  return Math.round(score * 1000) / 1000;
}

/**
 * Runs many seeds and returns the `count` best (distinct) variants, best first.
 * Each run is improved with local search, so fewer seeds are needed than without it.
 */
export function generateVariants(state, { count = 5, baseSeed = 1, tries } = {}) {
  const n = tries ?? Math.max(count * 6, 60);
  const results = [];
  const seen = new Set();
  for (let i = 0; i < n; i++) {
    const r = generate(state, { seed: baseSeed + i });
    const sig = JSON.stringify(r.schedule.map((e) => [e.teamId, e.hall, e.day, e.from, e.to, e.half, e.kind]));
    if (seen.has(sig)) continue;
    seen.add(sig);
    results.push(r);
  }
  results.sort((a, b) => b.score - a.score || a.seed - b.seed);
  return results.slice(0, count);
}
