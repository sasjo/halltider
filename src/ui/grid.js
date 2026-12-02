// Rasterlogik för veckoschemat. Ren logik utan DOM, så att dra-och-släpp kan läggas till senare.
import { DAYS, parseTime, formatTime } from '../core/model.js';

const slotOf = (hall) => hall.slotMinutes || 30;

/** Tidigaste start och senaste slut (minuter) över hallens availability, eller null. */
export function hallBounds(hall) {
  const av = hall.availability ?? [];
  if (av.length === 0) return null;
  return {
    start: Math.min(...av.map((a) => parseTime(a.from))),
    end: Math.max(...av.map((a) => parseTime(a.to))),
  };
}

/** Starttider (minuter) för alla rader i rastret. */
export function slotStarts(hall) {
  const b = hallBounds(hall);
  if (!b) return [];
  const out = [];
  for (let m = b.start; m < b.end; m += slotOf(hall)) out.push(m);
  return out;
}

/** Dagar med någon tillgänglighet, i veckoordning. */
export function hallDays(hall) {
  const set = new Set((hall.availability ?? []).map((a) => a.day));
  return DAYS.filter((d) => set.has(d));
}

/** Delkolumner: en per dag, eller två (A, B) per dag i hall med två halvor. */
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

/** Normaliserar planhalva: i hall med en halva är allt 'full'. */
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
 * Placerar ett block (pass, låst bokning, öppen verksamhet) i rastret.
 * Returnerar 1-baserade grid-koordinater (kolumn 1 är tidskolumnen), eller null om blocket ligger utanför rastret.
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

/** Alla block i en hall som upptar tid: låsta bokningar, öppen verksamhet och pass. */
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

/** Vilken tid/halva en klickad cell motsvarar, för ett pass som ska flyttas dit. */
export function targetFor(hall, entry, day, half, minute) {
  const h = entry.half === 'full' ? 'full' : effectiveHalf(hall, half);
  return { hall: hall.id, day, from: formatTime(minute), half: hall.halves === 2 ? h : 'full' };
}

/** Kan passet ligga på målet? All tid måste vara tillgänglig och ledig (passet själv räknas inte). */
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

/** Rutnätets celler (en per delkolumn och rad) med klassificering. */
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
