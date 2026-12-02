// Manuella ändringar i schemat. Alla funktioner är rena: de muterar inte
// indata utan returnerar ett nytt state-objekt.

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

/** Flyttar ett pass till ny hall/dag/starttid/halva. Längden behålls. Passet låses. */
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

function describe(state, e) {
  const team = state.teams.find((t) => t.id === e.teamId);
  const who = team?.name ?? e.label ?? e.teamId ?? '–';
  const hall = state.halls.find((h) => h.id === e.hall)?.name ?? e.hall;
  const half = e.half === 'full' ? 'helplan' : `halva ${e.half}`;
  return `${who} ${DAY_NAMES[e.day] ?? e.day} ${e.from}–${e.to} ${hall} ${half}`;
}

/**
 * Byter hall, dag, tid och halva mellan två pass. Båda låses och bytet loggas i state.swaps.
 * `now` (Date eller ISO-sträng) kan anges för testbarhet.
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

/** Lägger till ett pass. Standard: manuellt och låst, kind 'policy' för lag och 'open' annars. */
export function addEntry(state, entry) {
  const s = copy(state);
  const e = {
    teamId: null,
    kind: entry.teamId ? 'policy' : 'open',
    locked: true,
    ...structuredClone(entry),
    manual: true,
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
