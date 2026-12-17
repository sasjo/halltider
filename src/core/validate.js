// Validation of a schedule against hard requirements and the policy, plus a policy report per team.
// Also exports small helper functions that the generator reuses.

import { DAYS, DAY_NAMES, parseTime, formatTime, gradeOf, groupOf, requiredSessions, fullCourtEligible, startStep } from './model.js';

// ---------- helpers ----------

/** Halves that a session occupies. In a one-half hall everything is 'full'. */
export function halvesOf(hall, half) {
  if (!hall || hall.halves !== 2) return ['full'];
  if (!half || half === 'full') return ['A', 'B'];
  return [half];
}

/** Does [from, to) (minutes) lie entirely within one of the hall's available intervals that day? */
export function withinAvailability(hall, day, from, to) {
  return (hall.availability ?? []).some(
    (a) => a.day === day && parseTime(a.from) <= from && to <= parseTime(a.to),
  );
}

/** Does the session (day + times in minutes) fit in a time window { days, from?, to? }? */
export function fitsWindow(day, from, to, w) {
  if (!w.days.includes(day)) return false;
  if (w.from && from < parseTime(w.from)) return false;
  if (w.to && to > parseTime(w.to)) return false;
  return true;
}

export const fitsAny = (day, from, to, windows = []) => windows.some((w) => fitsWindow(day, from, to, w));

/** Primary time windows for the group (windows + all sessionWindows). */
export function primaryWindows(group) {
  return [...(group.windows ?? []), ...(group.sessionWindows ?? []).flat()];
}

/**
 * Metadata per team: group, grade, age for priority (senior without birth year counts as oldest),
 * number of policy sessions and weight for preferences (older teams weigh more).
 */
export function teamMeta(state) {
  const map = new Map();
  for (const team of state.teams) {
    let group = null;
    let error = null;
    try {
      group = groupOf(team, state.policy, state.seasonStartYear);
    } catch (err) {
      error = err.message;
    }
    const grade = gradeOf(team, state.seasonStartYear);
    let ageRank = grade;
    if (ageRank === null && group) ageRank = group.grades[1] >= 99 ? 99 : group.grades[1];
    if (ageRank === null) ageRank = 0;
    const blockGrade = Math.min(ageRank, 12);
    const required = group ? requiredSessions(team, group) : 0;
    const baseSessions = group ? team.sessions ?? group.sessions : 0;
    map.set(team.id, {
      id: team.id,
      team,
      group,
      error,
      grade,
      ageRank,
      blockGrade,
      required,
      baseSessions,
      weight: 1 + blockGrade / 4,
      fullCourt: group ? fullCourtEligible(team, group, state.policy) : false,
    });
  }
  return map;
}

/**
 * Does the session break the weekend rule for a team with `trainings` trainings?
 * Without `noTrainingBefore` the whole weekend is closed to those teams.
 */
export function breaksWeekendRule(policy, trainings, day, from) {
  const wr = policy.weekendRule;
  if (!wr) return false;
  const before = wr.noTrainingBefore ? parseTime(wr.noTrainingBefore) : Infinity;
  return trainings <= wr.appliesToTeamsWithMaxSessions && wr.days.includes(day) && from < before;
}

const minutesFrom = (e) => e.f ?? parseTime(e.from);
const minutesTo = (e) => e.t ?? parseTime(e.to);

/**
 * The teams' trainings: sessions directly after each other, or at the same time on both halves, in the same hall on
 * the same day are one training (e.g. 30 min on a half court followed by 60 min on the full court, or a policy session
 * with a 30-minute extension as extra time).
 * Returns [{ teamId, hall, day, f, t, parts }]. Sessions without a team or with an invalid time are left out.
 */
export function trainingsOf(entries) {
  const timed = [];
  for (const e of entries) {
    if (!e.teamId) continue;
    try {
      timed.push({ e, f: minutesFrom(e), t: minutesTo(e) });
    } catch {
      // invalid time: reported by validate
    }
  }
  timed.sort((a, b) => a.f - b.f || a.t - b.t);
  const out = [];
  for (const { e, f, t } of timed) {
    const tr = out.find((x) => x.teamId === e.teamId && x.hall === e.hall && x.day === e.day && f <= x.t);
    if (tr) {
      tr.parts.push(e);
      tr.t = Math.max(tr.t, t);
    } else {
      out.push({ teamId: e.teamId, hall: e.hall, day: e.day, f, t, parts: [e] });
    }
  }
  return out;
}

/** Does the training use both halves of a two-half hall at the same time? */
export function usesFullCourt(hall, training) {
  if (hall?.halves !== 2) return false;
  const on = (half) => training.parts.filter((p) => p.half === half);
  return on('full').length > 0 || on('A').some((a) => on('B').some((b) => minutesFrom(a) < minutesTo(b) && minutesFrom(b) < minutesTo(a)));
}

/** May the team move its session to a half court in the main hall (policy.largeGroups)? */
export function mayMoveAsLargeGroup(policy, team, group) {
  const lg = policy.largeGroups;
  return Boolean(lg) && lg.groups.includes(group?.id) && typeof team.squadSize === 'number' && team.squadSize > lg.moreThanPlayers;
}

/**
 * Number of the team's trainings that overlap the group's earlyLimit window { from?, to, maxSessions }
 * (without `from`: everything before `to`). Sessions back to back count once.
 */
export function earlyCount(group, entries) {
  const el = group?.earlyLimit;
  if (!el) return 0;
  const lo = el.from ? parseTime(el.from) : 0;
  const hi = parseTime(el.to);
  const early = entries.filter((e) => e.hall === group.hall && e.f < hi && lo < e.t);
  return early.filter((e, i) => !early.some((o, j) => j !== i && o.day === e.day && o.f <= e.f && e.f <= o.t && (o.f < e.f || j < i))).length;
}

/** Longest run of consecutive days (Sunday → Monday counts as consecutive). */
export function longestRun(daySet) {
  if (daySet.size === 0) return 0;
  if (daySet.size >= 7) return 7;
  const has = DAYS.map((d) => daySet.has(d));
  let best = 0;
  for (let i = 0; i < 7; i++) {
    if (!has[i] || has[(i + 6) % 7]) continue; // only start where a run begins
    let n = 0;
    while (n < 7 && has[(i + n) % 7]) n++;
    best = Math.max(best, n);
  }
  return best;
}

/** Maximum allowed consecutive days for a team with `trainings` trainings. */
export function maxDaysInRow(policy, trainings) {
  const c = policy.consecutiveDays;
  if (!c) return 7;
  return trainings <= c.teamsWithMaxSessions ? c.maxInRowSmallTeams : c.maxInRowOtherTeams;
}

const isPolicy = (e) => e.teamId && (e.kind === 'policy' || e.kind === undefined);
const halfText = (e) => (e.half === 'full' ? 'helplan' : `halva ${e.half}`);

function entryText(state, e, meta) {
  const who = meta.get(e.teamId)?.team.name ?? e.label ?? e.teamId ?? 'Pass';
  return `${who} ${DAY_NAMES[e.day] ?? e.day} ${e.from}–${e.to}`;
}

/** Can the team's sessions be distributed over the group's sessionWindows (one session per window)? */
function matchesSessionWindows(entries, sessionWindows) {
  const k = sessionWindows.length;
  const need = Math.min(entries.length, k);
  const fits = entries.map((e) => sessionWindows.map((ws) => fitsAny(e.day, parseTime(e.from), parseTime(e.to), ws)));
  let best = 0;
  const used = new Array(k).fill(false);
  const rec = (i, count) => {
    best = Math.max(best, count);
    if (i === entries.length || best >= need) return;
    for (let j = 0; j < k; j++) {
      if (!used[j] && fits[i][j]) {
        used[j] = true;
        rec(i + 1, count + 1);
        used[j] = false;
      }
    }
    rec(i + 1, count);
  };
  rec(0, 0);
  return best >= need;
}

// ---------- validate ----------

/**
 * Checks a schedule. error = clash, outside hall hours, more sessions per day than allowed,
 * unknown team/hall, invalid half. warning = deviations from the policy.
 */
export function validate(state, schedule = state.schedule) {
  const out = [];
  const policy = state.policy;
  const halls = new Map(state.halls.map((h) => [h.id, h]));
  const meta = teamMeta(state);
  const add = (severity, code, message, extra = {}) => out.push({ ...extra, severity, code, message });

    // Sessions that are part of a training with several sessions back to back
  const trainingsByTeam = new Map();
  const combined = new Set();
  for (const tr of trainingsOf(schedule)) {
    if (!trainingsByTeam.has(tr.teamId)) trainingsByTeam.set(tr.teamId, []);
    trainingsByTeam.get(tr.teamId).push(tr);
    if (tr.parts.length > 1) for (const e of tr.parts) combined.add(e);
  }

    // --- per session
  const valid = [];
  for (const e of schedule) {
    const hall = halls.get(e.hall);
    const text = entryText(state, e, meta);
    if (!hall) {
      add('error', 'unknown-hall', `${text}: okänd hall "${e.hall}"`, { entryId: e.id, teamId: e.teamId ?? undefined });
      continue;
    }
    if (e.teamId && !meta.has(e.teamId)) {
      add('error', 'unknown-team', `Passet ${DAY_NAMES[e.day] ?? e.day} ${e.from}–${e.to} har ett okänt lag "${e.teamId}"`, { entryId: e.id });
    }
    let f, t;
    try {
      f = parseTime(e.from);
      t = parseTime(e.to);
    } catch {
      add('error', 'invalid-time', `${text}: ogiltig tid`, { entryId: e.id });
      continue;
    }
    if (hall.halves !== 2 && (e.half === 'A' || e.half === 'B')) {
      add('error', 'invalid-half', `${text}: ${hall.name} har inga halvplaner`, { entryId: e.id, teamId: e.teamId ?? undefined });
    }
    if (f >= t || !withinAvailability(hall, e.day, f, t)) {
      add('error', 'outside-hall-hours', `${text} ligger utanför ${hall.name}s tider`, { entryId: e.id, teamId: e.teamId ?? undefined });
    }
    const step = startStep(hall);
    if (e.teamId && !combined.has(e) && step > (hall.slotMinutes ?? 30) && f % step !== 0) {
      const what = step === 60 ? 'på hel timme' : `på jämna ${step} minuter`;
      add('warning', 'start-time', `${text}: passen i ${hall.name} ska börja ${what}`, { entryId: e.id, teamId: e.teamId });
    }
    valid.push({ e, hall, f, t });
  }

    // --- clashes (including locked bookings)
  const bookings = (state.lockedBookings ?? [])
    .filter((b) => halls.has(b.hall))
    .map((b) => ({ e: b, hall: halls.get(b.hall), f: parseTime(b.from), t: parseTime(b.to), booking: true }));
  const all = [...valid, ...bookings];
  for (let i = 0; i < valid.length; i++) {
    const x = valid[i];
    const hx = halvesOf(x.hall, x.e.half);
    for (let j = i + 1; j < all.length; j++) {
      const y = all[j];
      if (y.e.hall !== x.e.hall || y.e.day !== x.e.day) continue;
      if (!(x.f < y.t && y.f < x.t)) continue;
      const hy = halvesOf(y.hall, y.e.half);
      if (!hx.some((h) => hy.includes(h))) continue;
      const other = y.booking ? `${y.e.label ?? 'låst bokning'} ${y.e.from}–${y.e.to}` : entryText(state, y.e, meta);
      add('error', 'overlap', `Krock i ${x.hall.name}: ${entryText(state, x.e, meta)} (${halfText(x.e)}) och ${other}`, {
        entryId: x.e.id,
        teamId: x.e.teamId ?? undefined,
      });
    }
  }

    // --- per team
  const byTeam = new Map();
  for (const e of schedule) {
    if (!e.teamId || !meta.has(e.teamId)) continue;
    if (!byTeam.has(e.teamId)) byTeam.set(e.teamId, []);
    byTeam.get(e.teamId).push(e);
  }

  for (const m of meta.values()) {
    const entries = byTeam.get(m.id) ?? [];
    const name = m.team.name ?? m.id;
    if (!m.group) {
      add('warning', 'no-group', `${name}: ${m.error}`, { teamId: m.id });
      continue;
    }
    const g = m.group;
    const trainings = m.required;

        // max trainings per day (sessions back to back are one training)
    const own = trainingsByTeam.get(m.id) ?? [];
    const perDay = new Map();
    for (const tr of own) perDay.set(tr.day, (perDay.get(tr.day) ?? 0) + 1);
    for (const [day, n] of perDay) {
      if (n > policy.maxSessionsPerDay) {
        add('error', 'max-per-day', `${name} har ${n} pass på ${DAY_NAMES[day].toLowerCase()} (högst ${policy.maxSessionsPerDay} per dag)`, { teamId: m.id });
      }
    }

    for (const e of entries) {
      let f, t;
      try {
        f = parseTime(e.from);
        t = parseTime(e.to);
      } catch {
        continue;
      }
      const hall = halls.get(e.hall);
      const text = entryText(state, e, meta);

      if (breaksWeekendRule(policy, trainings, e.day, f)) {
        const wr = policy.weekendRule;
        add('warning', 'weekend', wr.noTrainingBefore
          ? `${text}: lag med ${trainings} träningar ska inte ha helgtid före ${wr.noTrainingBefore}`
          : `${text}: lag med ${trainings} träningar ska inte ha helgtider`, { entryId: e.id, teamId: m.id });
      }

      if (e.hall !== g.hall) {
        if (!isPolicy(e)) continue;
        const lg = policy.largeGroups;
        const lgHall = Boolean(lg) && e.hall === lg.hall && lg.groups.includes(g.id);
        if (lgHall && mayMoveAsLargeGroup(policy, m.team, g)) {
          // A very large group moved by hand to the main hall: its own time windows, half court.
          if (!fitsAny(e.day, f, t, lg.windows)) {
            add('warning', 'outside-window', `${text} ligger utanför tiderna för mycket stora grupper i ${hall.name}`, { entryId: e.id, teamId: m.id });
          }
          if (e.half === 'full' && hall.halves === 2) {
            add('warning', 'full-court', `${text}: mycket stora grupper får halvplan i ${hall.name}, inte helplan`, { entryId: e.id, teamId: m.id });
          }
          continue;
        }
        const why = lgHall
          ? `bara lag med fler än ${lg.moreThanPlayers} spelare i truppen får flytta dit`
          : 'tider där är extratider';
        add('warning', 'wrong-hall', `${text}: policytiden ska ligga i ${halls.get(g.hall)?.name ?? g.hall}, inte ${hall?.name ?? e.hall} (${why})`, { entryId: e.id, teamId: m.id });
        continue;
      }

      const isFull = e.half === 'full' && hall?.halves === 2;
      let windows = [...primaryWindows(g), ...(g.fallbackWindows ?? [])];
      if (isFull && g.fullCourtWindows) windows = [...windows, ...g.fullCourtWindows];
      if (!fitsAny(e.day, f, t, windows)) {
        add('warning', 'outside-window', `${text} ligger utanför tidsfönstren för ${g.name}`, { entryId: e.id, teamId: m.id });
      }

      // Sessions back to back may have any length; together they must be at least a full session.
      const tr = combined.has(e) ? own.find((x) => x.parts.includes(e)) : null;
      const len = t - f;
      const maxLen = Math.max(g.minutes, g.longSessions?.minutes ?? 0);
      if (!tr ? len > maxLen || (len < g.minutes && isPolicy(e)) : tr.t - tr.f < g.minutes && tr.parts[0] === e) {
        add('warning', 'duration', `${text}: passet är ${len} min (${g.name} har ${g.minutes} min${g.longSessions ? ` eller ${g.longSessions.minutes} min` : ''})`, { entryId: e.id, teamId: m.id });
      }

      if (isFull) {
        const squadOk = typeof m.team.squadSize === 'number' && m.team.squadSize >= policy.fullCourtMinSquad;
        if (!squadOk) {
          add('warning', 'full-court', `${text}: helplan kräver minst ${policy.fullCourtMinSquad} spelare i truppen`, { entryId: e.id, teamId: m.id });
        } else if (!g.fullCourtSessions && !g.extraFullCourt) {
          add('warning', 'full-court', `${text}: ${g.name} har inte rätt till helplan`, { entryId: e.id, teamId: m.id });
        }
      }
    }

        // e.g. grades 4–6: at most one session in the early window
    if (g.earlyLimit) {
      const n = earlyCount(g, entries.flatMap((e) => {
        try {
          return [{ ...e, f: parseTime(e.from), t: parseTime(e.to) }];
        } catch {
          return [];
        }
      }));
      if (n > g.earlyLimit.maxSessions) {
        const hour = (x) => Number(x.slice(0, 2));
        const span = g.earlyLimit.from ? `${hour(g.earlyLimit.from)}–${hour(g.earlyLimit.to)}` : `före ${hour(g.earlyLimit.to)}`;
        add('warning', 'early-limit', `${name} har ${n} pass ${span} (högst ${g.earlyLimit.maxSessions})`, { teamId: m.id });
      }
    }

        // middle school etc.: one session per sessionWindow
    if (g.sessionWindows) {
      const pol = own
        .filter((tr) => tr.hall === g.hall && tr.parts.some(isPolicy))
        .map((tr) => ({ day: tr.day, from: formatTime(tr.f), to: formatTime(tr.t) }));
      if (!matchesSessionWindows(pol, g.sessionWindows)) {
        add('warning', 'session-windows', `${name}: passen följer inte policyns fördelning för ${g.name}`, { teamId: m.id });
      }
    }

        // consecutive days
    const days = new Set(entries.map((e) => e.day));
    const run = longestRun(days);
    const maxRun = maxDaysInRow(policy, trainings);
    if (run > maxRun) {
      add('warning', 'consecutive-days', maxRun === 1
        ? `${name} tränar dagar i rad (lag med ${trainings} träningar ska inte det)`
        : `${name} tränar ${run} dagar i rad (högst ${maxRun})`, { teamId: m.id });
    }

        // number of policy sessions
    const policyCount = own.filter((tr) => tr.parts.some(isPolicy)).length;
    if (policyCount < m.required) {
      add('warning', 'too-few-sessions', `${name} har ${policyCount} av ${m.required} policypass`, { teamId: m.id });
    }
  }
  return out;
}

// ---------- teamReport ----------

export function teamReport(state, schedule = state.schedule) {
  const meta = teamMeta(state);
  const halls = new Map(state.halls.map((h) => [h.id, h]));
  return state.teams.map((team) => {
    const m = meta.get(team.id);
    const entries = schedule.filter((e) => e.teamId === team.id);
    if (!m.group) {
      return {
        teamId: team.id, groupId: null, required: 0, policySessions: 0, extraSessions: entries.length,
        longSessions: 0, fullCourt: false, status: 'missing', message: m.error,
      };
    }
    const g = m.group;
    const trainings = trainingsOf(entries);
    const policySessions = trainings.filter((tr) => tr.parts.some(isPolicy)).length;
    const extraSessions = entries.filter((e) => e.kind === 'extra').length;
    const longSessions = trainings.filter((tr) => tr.t - tr.f > g.minutes).length;
    const fullCourt = trainings.some((tr) => usesFullCourt(halls.get(tr.hall), tr));
    let status = 'ok';
    if (policySessions < m.required) status = 'missing';
    else if (extraSessions > 0 || longSessions > 0 || policySessions > m.required) status = 'extra';

    const parts = [];
    if (status === 'missing') parts.push(`Saknar ${m.required - policySessions} av ${m.required} policypass`);
    else parts.push(`${policySessions} av ${m.required} policypass`);
    if (fullCourt) parts.push('helplan');
    if (longSessions) parts.push(`${longSessions} × ${g.longSessions?.minutes ?? '>' + g.minutes} min`);
    if (extraSessions) parts.push(`${extraSessions} ${extraSessions === 1 ? 'extratid' : 'extratider'}`);
    if (team.declinedSessions) parts.push(`avstår ${team.declinedSessions}`);
    return {
      teamId: team.id,
      groupId: g.id,
      required: m.required,
      policySessions,
      extraSessions,
      longSessions,
      fullCourt,
      status,
      message: parts.join(', '),
    };
  });
}
