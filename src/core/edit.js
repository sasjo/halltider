// Manual changes to the schedule. All functions are pure: they do not mutate
// their input but return a new state object.

import { parseTime, formatTime, DAY_NAMES } from './model.js';

function copy(state) {
  return structuredClone(state);
}

function findEntry(state, entryId) {
  const e = state.schedule.find((x) => x.id === entryId);
  if (!e) throw new Error(`Hittar inget pass med id "${entryId}"`);
  return e;
}

function halfFor(state, hallId, half) {
  const hall = state.halls.find((h) => h.id === hallId);
  if (hall && hall.halves === 1) return 'full';
  return half;
}

function nextId(existing, prefix) {
  const ids = new Set(existing);
  let n = existing.length + 1;
  while (ids.has(`${prefix}${n}`)) n++;
  return `${prefix}${n}`;
}

/** Moves a session to a new hall/day/start time/half. The length is kept. The session becomes locked. */
export function moveEntry(state, entryId, { hall, day, from, half } = {}) {
  const s = copy(state);
  const e = findEntry(s, entryId);
  const duration = parseTime(e.to) - parseTime(e.from);
  if (hall !== undefined) e.hall = hall;
  if (day !== undefined) e.day = day;
  if (from !== undefined) {
    e.from = from;
    e.to = formatTime(parseTime(from) + duration);
  }
  e.half = halfFor(s, e.hall, half !== undefined ? half : e.half);
  e.locked = true;
  e.manual = true;
  return s;
}

/** Changes the end time of a session (start is kept). The session becomes locked. */
export function resizeEntry(state, entryId, to) {
  const s = copy(state);
  const e = findEntry(s, entryId);
  if (parseTime(to) <= parseTime(e.from)) throw new Error('Sluttiden måste vara efter starttiden');
  e.to = formatTime(parseTime(to));
  e.locked = true;
  e.manual = true;
  return s;
}

/** Switches a session between half court ('A'/'B') and full court ('full'). The session becomes locked. */
export function setEntryHalf(state, entryId, half) {
  if (!['A', 'B', 'full'].includes(half)) throw new Error(`Ogiltig planhalva "${half}"`);
  const s = copy(state);
  const e = findEntry(s, entryId);
  e.half = halfFor(s, e.hall, half);
  e.locked = true;
  e.manual = true;
  return s;
}

function describe(state, e) {
  const team = state.teams.find((t) => t.id === e.teamId);
  const who = team?.name ?? e.label ?? e.teamId ?? '–';
  const hall = state.halls.find((h) => h.id === e.hall)?.name ?? e.hall;
  const half = e.half === 'full' ? 'helplan' : `halva ${e.half}`;
  return `${who} ${DAY_NAMES[e.day] ?? e.day} ${e.from}–${e.to} ${hall} ${half}`;
}

/**
 * Swaps hall, day, time and half between two sessions. Both become locked and the swap is logged in state.swaps.
 * `now` (Date or ISO string) can be passed for testability.
 */
export function swapEntries(state, entryIdA, entryIdB, note = '', now = new Date()) {
  const s = copy(state);
  const a = findEntry(s, entryIdA);
  const b = findEntry(s, entryIdB);
  const description = `${describe(s, a)} ⇄ ${describe(s, b)}`;
  for (const k of ['hall', 'day', 'from', 'to', 'half']) {
    [a[k], b[k]] = [b[k], a[k]];
  }
  a.half = halfFor(s, a.hall, a.half);
  b.half = halfFor(s, b.hall, b.half);
  a.locked = b.locked = true;
  a.manual = b.manual = true;
  const at = (now instanceof Date ? now : new Date(now)).toISOString();
  s.swaps = [...(s.swaps ?? [])];
  s.swaps.push({
    id: nextId(s.swaps.map((x) => x.id), 'byte-'),
    a: a.id,
    b: b.id,
    teamA: a.teamId ?? null,
    teamB: b.teamId ?? null,
    description,
    note: note ?? '',
    at,
  });
  return s;
}

export function removeEntry(state, entryId) {
  const s = copy(state);
  findEntry(s, entryId);
  s.schedule = s.schedule.filter((e) => e.id !== entryId);
  return s;
}

/** Adds a session. Default: manual and locked, kind 'policy' for a team and 'open' otherwise. */
export function addEntry(state, entry) {
  const s = copy(state);
  const e = {
    teamId: null,
    kind: entry.teamId ? 'policy' : 'open',
    locked: true,
    ...structuredClone(entry),
    manual: true,
    source: 'manual',
  };
  if (!e.id || s.schedule.some((x) => x.id === e.id)) {
    e.id = nextId(s.schedule.map((x) => x.id), 'm');
  }
  e.half = halfFor(s, e.hall, e.half ?? 'A');
  if (!e.to && e.from) e.to = formatTime(parseTime(e.from) + 60);
  s.schedule.push(e);
  return s;
}

export function toggleLock(state, entryId) {
  const s = copy(state);
  const e = findEntry(s, entryId);
  e.locked = !e.locked;
  return s;
}

/**
 * Settles the base schedule before extra time is handed out: every session except extra time is locked, and a copy is
 * kept in state.base so that later changes can be followed.
 */
export function lockBase(state, now = new Date()) {
  const s = copy(state);
  const base = s.schedule.filter((e) => e.kind !== 'extra');
  if (!base.length) throw new Error('Det finns inget grundschema att låsa. Generera och välj ett först.');
  s.base = { lockedAt: now.toISOString(), schedule: structuredClone(base) };
  for (const e of base) e.locked = true;
  return s;
}

/** Opens the base schedule again. Sessions that were locked before, or changed by hand since, stay locked. */
export function unlockBase(state) {
  const s = copy(state);
  const before = new Map((s.base?.schedule ?? []).map((e) => [e.id, e]));
  for (const e of s.schedule) {
    const b = before.get(e.id);
    if (b && !b.locked && !e.manual) e.locked = false;
  }
  s.base = null;
  return s;
}

/** Removes suggested extra sessions that are not locked. */
export function clearExtraSuggestions(state) {
  const s = copy(state);
  s.schedule = s.schedule.filter((e) => e.kind !== 'extra' || e.locked);
  return s;
}
