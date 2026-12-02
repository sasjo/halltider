// Schemagenerator enligt halltidspolicyn (avsnitt 3 i docs/halltidspolicy.md).
//
// Ordning:
//  1. Låsta bokningar och låsta pass behålls orörda.
//  2. Sunderbyskolan: förskoleklass–åk 2 får sina pass.
//  3. Helplan i Sundis för lag med rätt till helplan, äldst först, 21–22 före 20–21.
//  4. Grundtilldelning i rundor, äldst först inom varje runda. Därefter flyttas de yngsta
//     lagen före 19 först ("i första hand efter 19").
//  5. Öppen verksamhet på sin angivna tid om den är ledig.
//  (2b) Extratider i Sunderbyskolan till lag som bekräftat (yngst först).
//  6. Extratider i Sundis enligt policy.extraOrder, en tid i taget, runda för runda.
//
// Där flera platser är giltiga väljs en med seedad slump, viktad mot platser som ger bättre
// poäng (girigt med slump). Samma seed ger alltid samma resultat.

import { DAYS, DAY_NAMES, parseTime, formatTime } from './model.js';
import { mulberry32 } from './rng.js';
import {
  halvesOf,
  withinAvailability,
  fitsAny,
  primaryWindows,
  teamMeta,
  breaksWeekendRule,
  longestRun,
  maxDaysInRow,
  teamReport,
} from './validate.js';

// Vikter för lokalt val och för poäng.
const W = {
  noise: 2.5, // slump vid val av plats
  pack: 3, // passet ansluter till hallens kant eller annat pass (undviker luckor)
  block: 2, // träningsblock (samma kön, närliggande årskurs, i följd)
  parallel: 0.8, // samma kön, närliggande årskurs, samtidigt på andra halvan
  gender: 0.5, // flickor och pojkar samma dag
  consecutive: 5, // dagar i rad
  sunday: 3, // söndag kväll till lag som inte har två vardagspass
  fallback: 2, // pass före 19 för lag som i första hand ska ha efter 19
  missing: 100, // saknat policypass
  unplacedOpen: 20, // öppen verksamhet som inte fick plats
  extra: 0.5, // varje extratid/förlängning
};

const WEEKDAYS = new Set(['mon', 'tue', 'wed', 'thu', 'fri']);
const EJECT_DEPTH = 2; // max antal pass som flyttas i en kedja
const EJECT_BRANCH = 6; // max antal alternativ per steg i kedjan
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

/** Huvudhallen = den hall flest åldersgrupper använder (Sundis). */
function mainHallId(policy) {
  const n = new Map();
  for (const g of policy.groups) n.set(g.hall, (n.get(g.hall) ?? 0) + 1);
  return [...n.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
}

// ---------------------------------------------------------------------------

export function generate(state, { seed = 1, reserveOpenActivities = true } = {}) {
  const rng = mulberry32(seed);
  const policy = state.policy;
  const halls = new Map(state.halls.map((h) => [h.id, h]));
  const meta = teamMeta(state);
  const mainHall = mainHallId(policy);
  const maxPerDay = policy.maxSessionsPerDay ?? 1;

  const entries = []; // interna pass: { id, hall, day, f, t, half, teamId, kind, locked, orig?, tiers?, mode? }
  const occ = new Map(); // hall|day -> [{ f, t, halves, ref, movable }]
  const teamDays = new Map(); // teamId -> Map(day -> antal)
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
  const tie = new Map([...meta.keys()].map((id) => [id, rng()]));
  const oldestFirst = (a, b) => b.ageRank - a.ageRank || tie.get(a.id) - tie.get(b.id);
  const youngestFirst = (a, b) => a.ageRank - b.ageRank || tie.get(a.id) - tie.get(b.id);

  // ---------- beläggning ----------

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
  /** Flyttar/ändrar ett befintligt pass (nya fält i `patch`). */
  function updateEntry(e, patch) {
    unoccupy(e);
    bumpDay(e.teamId, e.day, -1);
    Object.assign(e, patch);
    const hall = halls.get(e.hall);
    occupy({ hall: e.hall, day: e.day, f: e.f, t: e.t, halves: halvesOf(hall, e.half), ref: e, movable: !e.locked });
    bumpDay(e.teamId, e.day, 1);
  }

  // Öppen verksamhet som ännu inte placerats: lagen undviker dessa tider om de kan.
  let reserved = [];
  const isReserved = (c) => {
    const hall = halls.get(c.hall);
    const hv = halvesOf(hall, c.half);
    return reserved.some(
      (r) => r.hall === c.hall && r.day === c.day && r.f < c.t && c.f < r.t && r.halves.some((h) => hv.includes(h)),
    );
  };

  // ---------- kandidater och val ----------

  function teamDaySet(teamId, extraDay) {
    const s = new Set(teamDays.get(teamId)?.keys() ?? []);
    if (extraDay) s.add(extraDay);
    return s;
  }
  function breaksConsecutive(tm, day) {
    return longestRun(teamDaySet(tm.id, day)) > maxDaysInRow(policy, tm.required);
  }

  /** Alla giltiga platser för laget i fönstren (hårda regler). Med allowBlockers även platser med ett flyttbart pass i vägen. */
  function slotCandidates(tm, windows, mode, minutes, { hallId = tm.group.hall, allowBlockers = false } = {}) {
    const hall = halls.get(hallId);
    if (!hall) return [];
    const halves = hall.halves === 2 ? (mode === 'full' ? ['full'] : ['A', 'B']) : ['full'];
    const step = hall.slotMinutes || 30;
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
            if (breaksWeekendRule(policy, tm.required, day, s)) continue;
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

  /** Lokal poäng för att lägga laget på platsen c (högre = bättre). */
  function localScore(tm, c) {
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
      }
    }
    s += W.pack * ((startTouch ? 1 : 0) + (endTouch ? 1 : 0));
    if (breaksConsecutive(tm, c.day)) s -= W.consecutive * tm.weight;
    if (c.day === 'sun') {
      const weekdays = [...teamDaySet(tm.id)].filter((d) => WEEKDAYS.has(d)).length;
      s += weekdays >= 2 ? 0.5 : -W.sunday * tm.weight;
    }
    return s;
  }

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
    return best;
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

  /** Försöker hitta en plats i nivåerna (tiers) i ordning; öppen verksamhets tider undviks i första hand. */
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
   * Placerar ett policypass. Ordning: ledig plats utanför öppen verksamhets tider → flytta andra
   * lags pass (kedja med högst EJECT_DEPTH steg) så att en sådan plats frigörs → samma två steg
   * där öppen verksamhet önskat tid.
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
    return null;
  }

  /**
   * Lägger passet e (som inte är inlagt) på en giltig plats inom e.tiers. Finns ingen ledig plats
   * flyttas ett blockerande pass rekursivt. Vid misslyckande lämnas allt som det var.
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

  /** Flyttar lagpass som ligger på öppen verksamhets önskade tider, om det går utan att något lag förlorar pass. */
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
    return [primary, ...(group.fallbackWindows ?? []).map((w) => [w])];
  }

  // ---------- steg 1: låsta bokningar och låsta pass ----------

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

  // Lag som kan få tider.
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

  /** Nästa policypass för laget. */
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

  // ---------- steg 2: Sunderbyskolan (grupper i andra hallar än huvudhallen) ----------

  const secondary = active.filter((m) => m.group.hall !== mainHall);
  rounds(secondary);

  // ---------- steg 3: helplan ----------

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

  // ---------- steg 4: grundtilldelning i rundor ----------

  rounds(main);
  freeReservedSlots();

  // De yngsta lagen flyttas före 19 först: byt ett äldre lags reservtid mot ett yngre lags ordinarie tid.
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
          if (Y.ageRank >= O.ageRank || !gy.fallbackWindows) return false;
          if (!fitsAny(p.day, p.f, p.t, primaryWindows(gy)) || !fitsAny(p.day, p.f, p.t, primaryWindows(O.group))) return false;
          if (!fitsAny(f.day, f.f, f.t, [...primaryWindows(gy), ...gy.fallbackWindows])) return false;
          if (p.day !== f.day) {
            if (dayCount(O.id, p.day) >= maxPerDay || dayCount(Y.id, f.day) >= maxPerDay) return false;
          }
          if (breaksWeekendRule(policy, O.required, p.day, p.f) || breaksWeekendRule(policy, Y.required, f.day, f.f)) return false;
          return true;
        });
        if (!options.length) continue;
        options.sort((a, b) => youngestFirst(meta.get(a.teamId), meta.get(b.teamId)));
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

  // ---------- steg 5: öppen verksamhet ----------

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

  // ---------- steg 2b: extratider i Sunderbyskolan ----------

  const noExtras = (m) => m.team.declinesExtras === true || (m.team.declinedSessions ?? 0) > 0 || m.required === 0;
  const sbHall = secondary[0]?.group.hall ?? policy.groups.find((g) => g.hall !== mainHall)?.hall;
  if (sbHall && halls.has(sbHall)) {
    const sbWindows = policy.groups.filter((g) => g.hall === sbHall).flatMap((g) => g.windows ?? []);
    for (const gid of policy.sunderbyskolanExtraOrder ?? []) {
      const list = main.filter((m) => m.group.id === gid && m.team.wantsSunderbyskolanExtra === true && !noExtras(m)).sort(youngestFirst);
      for (const m of list) {
        const c = findSlot(m, [sbWindows], 'full', m.group.minutes, { hallId: sbHall });
        if (c) commit(m, c, 'extra');
      }
    }
  }

  // ---------- steg 6: extratider i Sundis ----------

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
    if (!cands.length) return false;
    const c = cands.sort((a, b) => b.v - a.v)[0];
    updateEntry(c.e, { f: c.nf, t: c.nt });
    return true;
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
    const c = findSlot(m, [primaryWindows(g), ...(g.fallbackWindows ?? []).map((w) => [w])], 'full', g.minutes, {
      filter: (x) => !breaksConsecutive(m, x.day),
    });
    if (!c) return false;
    commit(m, c, 'extra');
    return true;
  }

  function tryExtraSession(m) {
    const g = m.group;
    const c = findSlot(m, [primaryWindows(g), ...(g.fallbackWindows ?? []).map((w) => [w])], modeFor(g), g.minutes, {
      filter: (x) => !breaksConsecutive(m, x.day),
    });
    if (!c) return false;
    commit(m, c, 'extra');
    return true;
  }

  for (let round = 0; round < 100; round++) {
    let any = false;
    for (const m of order) {
      if (tryExtend(m) || tryExtraFullCourt(m) || tryExtraSession(m)) any = true;
    }
    if (!any) break;
  }

  // ---------- resultat ----------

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
  return out;
}

// ---------------------------------------------------------------------------

/** Poäng för ett schema enligt önskemålen i avsnitt 3 (högre = bättre). */
export function scoreSchedule(state, schedule, unplaced = []) {
  const meta = teamMeta(state);
  const policy = state.policy;
  let score = 0;

  const byTeam = new Map();
  for (const e of schedule) {
    if (!e.teamId || !meta.has(e.teamId)) continue;
    if (!byTeam.has(e.teamId)) byTeam.set(e.teamId, []);
    byTeam.get(e.teamId).push(e);
  }

  for (const m of meta.values()) {
    if (!m.group) continue;
    const g = m.group;
    const list = byTeam.get(m.id) ?? [];
    const policyCount = list.filter(isPolicy).length;
    score -= W.missing * Math.max(0, m.required - policyCount);

    for (const e of list) {
      const f = parseTime(e.from);
      const t = parseTime(e.to);
      if (isPolicy(e) && g.fallbackWindows && e.hall === g.hall && !fitsAny(e.day, f, t, primaryWindows(g))) {
        score -= W.fallback * m.weight;
      }
      if (e.kind === 'extra') score += W.extra;
      if (t - f > g.minutes) score += W.extra;
    }

    const days = new Set(list.map((e) => e.day));
    const over = longestRun(days) - maxDaysInRow(policy, m.required);
    if (over > 0) score -= W.consecutive * m.weight * over;

    const weekdays = [...days].filter((d) => WEEKDAYS.has(d)).length;
    if (days.has('sun') && weekdays < 2) score -= W.sunday * m.weight;
  }

  for (const u of unplaced) if (!u.teamId) score -= W.unplacedOpen;

  // träningsblock och flickor/pojkar per dag
  const byHallDay = new Map();
  for (const e of schedule) {
    if (!e.teamId || !meta.has(e.teamId)) continue;
    const k = key(e.hall, e.day);
    if (!byHallDay.has(k)) byHallDay.set(k, []);
    byHallDay.get(k).push({ e, m: meta.get(e.teamId), f: parseTime(e.from), t: parseTime(e.to) });
  }
  for (const list of byHallDay.values()) {
    let wF = 0;
    let wP = 0;
    const seenTeams = new Set();
    for (const x of list) {
      if (seenTeams.has(x.m.id)) continue;
      seenTeams.add(x.m.id);
      if (x.m.team.gender === 'F') wF += x.m.weight;
      if (x.m.team.gender === 'P') wP += x.m.weight;
    }
    score -= W.gender * Math.min(wF, wP);
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        if (a.m.id === b.m.id || a.m.team.gender !== b.m.team.gender || a.m.team.gender === 'X') continue;
        const gd = Math.abs(a.m.blockGrade - b.m.blockGrade);
        if (gd > 2) continue;
        const f = (gd <= 1 ? 1 : 0.5) * ((a.m.weight + b.m.weight) / 2);
        if (a.t === b.f || b.t === a.f) score += W.block * f;
        else if (a.f < b.t && b.f < a.t) score += W.parallel * f;
      }
    }
  }
  return Math.round(score * 1000) / 1000;
}

/** Kör många seeds och returnerar de `count` bästa (olika) varianterna, bäst först. */
export function generateVariants(state, { count = 5, baseSeed = 1, tries } = {}) {
  const n = tries ?? Math.max(count * 12, 60);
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
