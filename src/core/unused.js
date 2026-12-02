// Oanvänd halltid: tillgänglig tid som varken är bokad, öppen verksamhet eller lagpass.
import { DAYS, parseTime, formatTime } from './model.js';

/**
 * Returnerar lediga intervall per hall, dag och planhalva, sammanslagna.
 * Tid där båda halvorna är lediga redovisas som half 'full'.
 * @returns {{ hall, day, from, to, half: 'A'|'B'|'full' }[]}
 */
export function unusedTime(state, schedule = state.schedule ?? []) {
  const out = [];
  const busy = [...(state.lockedBookings ?? []), ...(state.openActivities ?? []), ...schedule];

  for (const hall of state.halls ?? []) {
    const step = hall.slotMinutes ?? 30;
    const halves = hall.halves === 2 ? ['A', 'B'] : ['full'];
    for (const day of DAYS) {
      const avail = (hall.availability ?? []).filter((a) => a.day === day);
      if (avail.length === 0) continue;
      const items = busy.filter((b) => b.hall === hall.id && b.day === day);

      // Lediga halvor per tidslucka.
      const slots = new Map();
      for (const a of avail) {
        for (let t = parseTime(a.from); t < parseTime(a.to); t += step) {
          const free = halves.filter((h) => !items.some((b) => occupies(b, h, t)));
          if (free.length) slots.set(t, free);
        }
      }

      // Sammanfoga angränsande luckor med samma lediga halvor.
      let run = null;
      const flush = () => { if (run) out.push({ hall: hall.id, day, from: formatTime(run.from), to: formatTime(run.to), half: run.half }); run = null; };
      for (const t of [...slots.keys()].sort((x, y) => x - y)) {
        const free = slots.get(t);
        const kinds = free.length === halves.length && halves.length === 2 ? ['full'] : free;
        for (const half of kinds) {
          if (run && run.half === half && run.to === t) { run.to = t + step; continue; }
          flush();
          run = { half, from: t, to: t + step };
        }
        if (kinds.length > 1) flush();
      }
      flush();
    }
  }
  return out;
}

function occupies(b, half, t) {
  if (parseTime(b.from) > t || parseTime(b.to) <= t) return false;
  const bh = b.half ?? 'full';
  return bh === 'full' || half === 'full' || bh === half;
}
