// Data model for the hall-time app. Pure logic, no DOM.
//
// State (what is saved in the JSON file and in localStorage):
// {
//   app: 'halltider', version: 1,
//   season: '2026/2027', seasonStartYear: 2026,
//   policy: { ...policy/policy.json },            // copy of the app's policy; replaced by the current one on load
//   halls: [{ id, name, halves: 1|2, slotMinutes, availability: [{ day, from, to }] }],
//   lockedBookings: [{ id, hall, day, from, to, half, label, kind: 'match'|'open'|'other' }],
//   openActivities: [{ id, label, hall, day, from, to, half }],   // open activities, step 5
//   teams: [{ id, name, gender: 'F'|'P'|'X', birthYears: [], group?, squadSize: number|null,
//             sessions?, declinedSessions?, declinesExtras?, wantsSunderbyskolanExtra?, note? }],
//   schedule: [Entry], swaps: [{ id, a, b, note, at }], meta: {}
// }
//
// Entry (one session in the schedule):
// { id, hall, day, from, to, half: 'A'|'B'|'full', teamId: string|null, label?,
//   kind: 'policy'|'extra'|'open', locked: boolean, manual?: boolean,
//   source?: 'base'|'extra'|'manual' (when it was handed out: base draw, extra time or added by hand),
//   turn?: number (extra time: its place in the order it was handed out) }
// state.base: { lockedAt, schedule } | null: copy of the base schedule when it was locked, before extra time
//
// half: 'A' and 'B' are the two half courts in a hall with halves: 2. 'full' is the whole hall.
// In a hall with halves: 1 all sessions are 'full'.

import defaultPolicy from '../../policy/policy.json';

export const STATE_VERSION = 1;
export const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
export const DAY_NAMES = {
  mon: 'Måndag', tue: 'Tisdag', wed: 'Onsdag', thu: 'Torsdag', fri: 'Fredag', sat: 'Lördag', sun: 'Söndag',
};
export const HALVES = ['A', 'B', 'full'];

export function parseTime(s) {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(s);
  if (!m) throw new Error(`Ogiltig tid: ${s}`);
  return Number(m[1]) * 60 + Number(m[2]);
}

export function formatTime(min) {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** Grade of the team for the season starting at seasonStartYear. Merged teams count as the oldest birth year. */
export function gradeOf(team, seasonStartYear) {
  if (!team.birthYears || team.birthYears.length === 0) return null;
  return seasonStartYear - Math.min(...team.birthYears) - 6;
}

export function groupOf(team, policy, seasonStartYear) {
  if (team.group) {
    const g = policy.groups.find((x) => x.id === team.group);
    if (!g) throw new Error(`Okänd åldersgrupp "${team.group}" för lag ${team.id}`);
    return g;
  }
  const grade = gradeOf(team, seasonStartYear);
  if (grade === null) throw new Error(`Lag ${team.id} saknar födelseår och åldersgrupp`);
  const g = policy.groups.find((x) => grade >= x.grades[0] && grade <= x.grades[1]);
  if (!g) throw new Error(`Ingen åldersgrupp passar lag ${team.id} (årskurs ${grade})`);
  return g;
}

/** Number of policy sessions the team should have: the board's decision or the policy default, minus waived sessions. */
export function requiredSessions(team, group) {
  const base = team.sessions ?? group.sessions;
  return Math.max(0, base - (team.declinedSessions ?? 0));
}

export function fullCourtEligible(team, group, policy) {
  if (!group.fullCourtSessions) return false;
  return typeof team.squadSize === 'number' && team.squadSize >= policy.fullCourtMinSquad;
}

/** Step for session start times in the hall (e.g. 60 = whole hours only). Default: the hall's grid size. */
export function startStep(hall) {
  return hall.startMinutes ?? hall.slotMinutes ?? 30;
}

export function createEmptyState(policy = defaultPolicy) {
  return {
    app: 'halltider',
    version: STATE_VERSION,
    season: '',
    seasonStartYear: new Date().getFullYear(),
    policy: structuredClone(policy),
    halls: [],
    lockedBookings: [],
    openActivities: [],
    teams: [],
    schedule: [],
    base: null,
    swaps: [],
    meta: {},
  };
}

/** Loads a state (e.g. from imported JSON), fills in defaults and validates it. */
export function normalizeState(raw) {
  if (!raw || raw.version !== STATE_VERSION) {
    throw new Error(`Filen har version ${raw?.version}, appen kan läsa version ${STATE_VERSION}`);
  }
  const s = { ...createEmptyState(defaultPolicy), ...structuredClone(raw) };
  // The policy is not edited in the app, so saved and imported states always follow the current policy
  // (policy/policy.json, the same as docs/halltidspolicy.md), not the copy stored with them.
  s.policy = structuredClone(defaultPolicy);
  for (const key of ['halls', 'lockedBookings', 'openActivities', 'teams', 'schedule', 'swaps']) {
    if (!Array.isArray(s[key])) s[key] = [];
  }
  if (!Array.isArray(s.base?.schedule)) s.base = null;
  if (!s.meta || typeof s.meta !== 'object') s.meta = {};

  assertUniqueIds(s.teams, 'lag');
  assertUniqueIds(s.halls, 'hall');
  const hallIds = new Set(s.halls.map((h) => h.id));
  const teamIds = new Set(s.teams.map((t) => t.id));

  for (const h of s.halls) {
    for (const a of h.availability ?? []) checkInterval(a, `hall ${h.id}`);
  }
  for (const list of ['lockedBookings', 'openActivities', 'schedule']) {
    for (const b of s[list]) {
      if (!hallIds.has(b.hall)) throw new Error(`Okänd hall "${b.hall}" i ${list}`);
      checkInterval(b, `${list} ${b.id ?? ''}`);
      if (b.half && !HALVES.includes(b.half)) throw new Error(`Ogiltig planhalva "${b.half}" i ${list}`);
      if (list === 'schedule' && b.teamId && !teamIds.has(b.teamId)) {
        throw new Error(`Okänt lag "${b.teamId}" i schemat`);
      }
    }
  }
  return s;
}

export function serializeState(state) {
  return JSON.stringify(state, null, 2) + '\n';
}

function assertUniqueIds(list, what) {
  const seen = new Set();
  for (const x of list) {
    if (seen.has(x.id)) throw new Error(`Dubblett: ${what} med id ${x.id}`);
    seen.add(x.id);
  }
}

function checkInterval(x, where) {
  if (!DAYS.includes(x.day)) throw new Error(`Ogiltig dag "${x.day}" i ${where}`);
  if (parseTime(x.from) >= parseTime(x.to)) throw new Error(`Starttid efter sluttid i ${where}`);
}

/** Sort age of the team: grade, otherwise the group's lowest grade, otherwise Infinity (last). */
function sortGrade(team, state) {
  const grade = gradeOf(team, state.seasonStartYear);
  if (grade !== null) return grade;
  const g = team.group ? state.policy?.groups?.find((x) => x.id === team.group) : null;
  return g ? g.grades[1] : Infinity; // without birth year: last in the group
}

/** Comparator: youngest first, girls before boys (F < P < X), then name. Does not change state.teams. */
/**
 * Gender ('F' or 'P') that picks first when a girls' and a boys' team in the same grade pick in the same round.
 * They take turns: girls in seasons starting an odd year, boys in even years (docs/fordelningsregler.md section 3, step 4).
 * A saved policy without the setting gets the same rule.
 */
export function firstPickGender(policy, seasonStartYear) {
  const rule = policy?.firstPickSameGrade ?? { oddStartYear: 'F', evenStartYear: 'P' };
  return Math.abs(seasonStartYear) % 2 === 1 ? rule.oddStartYear : rule.evenStartYear;
}

/** 0 for the gender that picks first this season, 1 for the other, 2 for mixed or unknown. */
export function pickRank(team, firstGender) {
  if (team.gender === firstGender) return 0;
  return team.gender === 'F' || team.gender === 'P' ? 1 : 2;
}

export function compareTeams(state) {
  const first = firstPickGender(state.policy, state.seasonStartYear);
  return (a, b) => {
    const ga = sortGrade(a, state);
    const gb = sortGrade(b, state);
    if (ga !== gb) return ga < gb ? -1 : 1;
    const ra = pickRank(a, first);
    const rb = pickRank(b, first);
    if (ra !== rb) return ra - rb;
    return String(a.name ?? '').localeCompare(String(b.name ?? ''), 'sv');
  };
}

/** Id from name: 'F11/12' -> 'f11-12'; duplicates get -2, -3 ... */
export function teamIdFromName(name, existingIds = []) {
  const base = String(name ?? '')
    .toLowerCase()
    .replace(/[åä]/g, 'a')
    .replace(/ö/g, 'o')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'lag';
  const used = new Set(existingIds);
  if (!used.has(base)) return base;
  let n = 2;
  while (used.has(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}
