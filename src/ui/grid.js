// Grid logic for the weekly schedule. Pure logic without DOM, so that drag-and-drop can be added later.
import { DAYS, parseTime, formatTime } from '../core/model.js';

const slotOf = (hall) => hall.slotMinutes || 30;

/** Earliest start and latest end (minutes) across the hall's availability, or null. */
export function hallBounds(hall) {
  const av = hall.availability ?? [];
  if (av.length === 0) return null;
  return {
    start: Math.min(...av.map((a) => parseTime(a.from))),
    end: Math.max(...av.map((a) => parseTime(a.to))),
  };
}

/** Start times (minutes) for all rows in the grid. */
export function slotStarts(hall) {
  const b = hallBounds(hall);
  if (!b) return [];
  const out = [];
  for (let m = b.start; m < b.end; m += slotOf(hall)) out.push(m);
  return out;
}

/** All days of the week. Days without availability are shown grey in the grid. */
export function hallDays() {
  return [...DAYS];
}

/** Subcolumns: one per day, or two (A, B) per day in a hall with two halves. */
export function subColumns(hall) {
  const halves = hall.halves === 2 ? ['A', 'B'] : ['full'];
  return hallDays(hall).flatMap((day) => halves.map((half) => ({ day, half })));
}

export function headerRows(hall) {
  return hall.halves === 2 ? 2 : 1;
}

export function isAvailable(hall, day, minute) {
  return (hall.availability ?? []).some(
    (a) => a.day === day && minute >= parseTime(a.from) && minute < parseTime(a.to),
  );
}

/** Normalizes court half: in a one-half hall everything is 'full'. */
export function effectiveHalf(hall, half) {
  if (hall.halves !== 2) return 'full';
  return half === 'A' || half === 'B' ? half : 'full';
}

export function halvesOverlap(hall, a, b) {
  const x = effectiveHalf(hall, a);
  const y = effectiveHalf(hall, b);
  return x === 'full' || y === 'full' || x === y;
}

/**
 * Places a block (session, locked booking, open activity) in the grid.
 * Returns 1-based grid coordinates (column 1 is the time column), or null if the block lies outside the grid.
 */
export function layoutBlock(hall, block) {
  const b = hallBounds(hall);
  if (!b) return null;
  const cols = subColumns(hall);
  const half = effectiveHalf(hall, block.half);
  const wanted = half === 'full' ? cols.filter((c) => c.day === block.day) : cols.filter((c) => c.day === block.day && c.half === half);
  if (wanted.length === 0) return null;
  const from = parseTime(block.from);
  const to = parseTime(block.to);
  const slot = slotOf(hall);
  const startMin = Math.max(from, b.start);
  const endMin = Math.min(to, b.end);
  if (endMin <= startMin) return null;
  const firstIdx = cols.indexOf(wanted[0]);
  return {
    col: 2 + firstIdx,
    colSpan: wanted.length,
    row: headerRows(hall) + 1 + Math.floor((startMin - b.start) / slot),
    rowSpan: Math.max(1, Math.ceil((endMin - startMin) / slot)),
  };
}

/** All blocks in a hall that occupy time: locked bookings, open activities and sessions. */
export function blocksInHall(state, hallId, { excludeEntryId } = {}) {
  return [
    ...state.lockedBookings.filter((x) => x.hall === hallId),
    ...state.openActivities.filter((x) => x.hall === hallId),
    ...state.schedule.filter((x) => x.hall === hallId && x.id !== excludeEntryId),
  ];
}

export function isOccupied(hall, blocks, day, half, minute) {
  return blocks.some(
    (b) => b.day === day && minute >= parseTime(b.from) && minute < parseTime(b.to) && halvesOverlap(hall, b.half, half),
  );
}

/**
 * Which time/half a clicked cell corresponds to, for a session being moved there. A full-court session stays full
 * court within its hall; from another hall (Sunderbyskolan has no halves) it takes the clicked half.
 */
export function targetFor(hall, entry, day, half, minute) {
  const sameHall = !entry.hall || entry.hall === hall.id;
  const h = entry.half === 'full' && sameHall ? 'full' : effectiveHalf(hall, half);
  return { hall: hall.id, day, from: formatTime(minute), half: hall.halves === 2 ? h : 'full' };
}

/** Can the session be placed on the target? All time must be available and free (the session itself does not count). */
export function canPlace(state, entry, target) {
  const hall = state.halls.find((h) => h.id === target.hall);
  if (!hall) return false;
  const dur = parseTime(entry.to) - parseTime(entry.from);
  const start = parseTime(target.from);
  const blocks = blocksInHall(state, hall.id, { excludeEntryId: entry.id });
  for (let m = start; m < start + dur; m += slotOf(hall)) {
    if (!isAvailable(hall, target.day, m)) return false;
    if (isOccupied(hall, blocks, target.day, target.half, m)) return false;
  }
  return true;
}

/** Can the session get the new end time `to` (same start, day, half)? */
export function canResize(state, entry, to) {
  if (parseTime(to) <= parseTime(entry.from)) return false;
  return canPlace(state, { ...entry, to }, { hall: entry.hall, day: entry.day, from: entry.from, half: entry.half });
}

/** End time for a resize drag with the pointer over the cell starting at `minute`: that cell becomes the last row (at least one slot long). */
export function resizeEndFor(hall, entry, minute) {
  const slot = slotOf(hall);
  return formatTime(Math.max(parseTime(entry.from) + slot, minute + slot));
}

/** Can a session in a two-half hall switch to `half`? Needs the whole time to be free on that half. */
export function canSetHalf(state, entry, half) {
  const hall = state.halls.find((x) => x.id === entry.hall);
  if (!hall || hall.halves !== 2 || !['A', 'B', 'full'].includes(half) || entry.half === half) return false;
  return canPlace(state, entry, { hall: entry.hall, day: entry.day, from: entry.from, half });
}

/** Minutes between the session start and the slot that was grabbed (snapped to slots and kept inside the session). */
export function grabOffset(hall, entry, minute) {
  const slot = slotOf(hall);
  const dur = parseTime(entry.to) - parseTime(entry.from);
  const raw = Math.floor((minute - parseTime(entry.from)) / slot) * slot;
  return Math.max(0, Math.min(raw, Math.max(0, dur - slot)));
}

/** Target for dropping a dragged session on a cell, taking into account where the session was grabbed. */
export function dropTarget(hall, entry, day, half, minute, offset = 0) {
  return targetFor(hall, entry, day, half, minute - offset);
}

/** The grid's cells (one per subcolumn and row) with classification. */
export function cellsOf(hall) {
  const cols = subColumns(hall);
  const rows = slotStarts(hall);
  const out = [];
  rows.forEach((minute, r) => {
    cols.forEach((c, i) => {
      out.push({
        day: c.day, half: c.half, minute,
        row: headerRows(hall) + 1 + r,
        col: 2 + i,
        available: isAvailable(hall, c.day, minute),
      });
    });
  });
  return out;
}
