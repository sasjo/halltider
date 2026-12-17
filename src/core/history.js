// When each session was handed out: the base draw, extra time or by hand. No DOM. Texts are in Swedish for the UI and PDF.

import { DAY_NAMES, parseTime } from './model.js';

const teamName = (state, e) => state.teams.find((t) => t.id === e.teamId)?.name ?? e.label ?? e.teamId ?? 'Pass';

function placeText(state, e) {
  const hall = state.halls.find((h) => h.id === e.hall);
  const half = hall?.halves === 2 ? (e.half === 'full' ? ' helplan' : ` halva ${e.half}`) : '';
  return `${DAY_NAMES[e.day] ?? e.day} ${e.from}–${e.to}, ${hall?.name ?? e.hall}${half}`;
}

/** 'Grundlottning', 'Extratid nr 3' or 'Tillagt för hand', and whether it was changed by hand. Empty if unknown. */
export function sourceText(e) {
  if (e.source === 'manual') return 'Tillagt för hand';
  const what = { base: 'Grundlottning', extra: `Extratid nr ${e.turn ?? '?'}` }[e.source];
  if (!what) return '';
  return e.manual ? `${what}, ändrat för hand` : what;
}

/** Extension of another session of the team, the other half of it, or a session of its own. */
function extraType(schedule, e) {
  const near = schedule.filter((x) => x !== e && x.teamId === e.teamId && x.hall === e.hall && x.day === e.day && x.kind !== 'extra');
  if (near.some((x) => parseTime(x.from) < parseTime(e.to) && parseTime(e.from) < parseTime(x.to))) return 'helplan';
  if (near.some((x) => x.to === e.from || x.from === e.to)) return 'förlängning';
  return 'extra pass';
}

/** Extra time in the order it was handed out; sessions added by hand come last. Returns [{ id, turn, text }]. */
export function listExtras(state) {
  return state.schedule
    .filter((e) => e.kind === 'extra' && e.teamId)
    .map((e) => ({
      id: e.id,
      turn: e.turn ?? null,
      text: `${teamName(state, e)}: ${extraType(state.schedule, e)}, ${placeText(state, e)}${e.source === 'manual' ? ' (tillagt för hand)' : ''}`,
    }))
    .sort((a, b) => (a.turn ?? Infinity) - (b.turn ?? Infinity) );
}

/** What has changed in the base schedule since it was locked (extra time does not count). Returns texts. */
export function changesSinceBase(state) {
  if (!state.base) return [];
  const now = new Map(state.schedule.map((e) => [e.id, e]));
  const before = new Set(state.base.schedule.map((e) => e.id));
  const changed = [];
  const removed = [];
  for (const b of state.base.schedule) {
    const e = now.get(b.id);
    if (!e) removed.push(`${teamName(state, b)}: ${placeText(state, b)} togs bort`);
    else if (placeText(state, b) !== placeText(state, e)) changed.push(`${teamName(state, e)}: ${placeText(state, b)} → ${placeText(state, e)}`);
  }
  const added = state.schedule
    .filter((e) => e.kind !== 'extra' && !before.has(e.id))
    .map((e) => `${teamName(state, e)}: ${placeText(state, e)} lades till`);
  return [...changed, ...removed, ...added];
}
