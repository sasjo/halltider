import { describe, it, expect } from 'vitest';
import {
  hallBounds, slotStarts, subColumns, hallDays, layoutBlock, isAvailable, targetFor, canPlace, headerRows, cellsOf,
} from '../src/ui/grid.js';

const sundis = {
  id: 'sundis', name: 'Sundis', halves: 2, slotMinutes: 30,
  availability: [
    { day: 'mon', from: '16:00', to: '22:00' },
    { day: 'thu', from: '19:00', to: '22:00' },
    { day: 'sun', from: '10:00', to: '16:00' },
  ],
};
const school = { id: 'skolan', name: 'Skolan', halves: 1, slotMinutes: 30, availability: [{ day: 'tue', from: '16:00', to: '17:00' }, { day: 'tue', from: '18:00', to: '20:00' }] };
const mkState = (extra = {}) => ({ halls: [sundis, school], lockedBookings: [], openActivities: [], schedule: [], teams: [], ...extra });

describe('grid', () => {
  it('bounds, rows and days', () => {
    expect(hallBounds(sundis)).toEqual({ start: 600, end: 1320 });
    expect(slotStarts(sundis)).toHaveLength(24);
    // All days of the week are shown, also days without availability (they turn grey).
    expect(hallDays(sundis)).toEqual(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']);
    expect(hallBounds({ availability: [] })).toBeNull();
  });

  it('subcolumns A/B for two halves, one for one half', () => {
    expect(subColumns(sundis)).toHaveLength(14); // 7 days × A/B
    expect(subColumns(sundis)[1]).toEqual({ day: 'mon', half: 'B' });
    expect(subColumns(school)).toHaveLength(7);
    expect(subColumns(school)[1]).toEqual({ day: 'tue', half: 'full' });
    expect(headerRows(sundis)).toBe(2);
    expect(headerRows(school)).toBe(1);
  });

  it('layoutBlock: half, full and height', () => {
    const a = layoutBlock(sundis, { day: 'mon', half: 'A', from: '17:00', to: '18:00' });
    // sundis starts at 10:00; 17:00 = row 14 (0-based) -> 2 header rows + 1 + 14
    expect(a).toEqual({ col: 2, colSpan: 1, row: 17, rowSpan: 2 });
    const b = layoutBlock(sundis, { day: 'mon', half: 'B', from: '16:00', to: '17:30' });
    expect(b).toMatchObject({ col: 3, rowSpan: 3 });
    const full = layoutBlock(sundis, { day: 'thu', half: 'full', from: '19:00', to: '20:00' });
    expect(full).toMatchObject({ col: 8, colSpan: 2 }); // Mon 2–3, Tue 4–5, Wed 6–7, Thu 8–9
    // Wednesday is shown (grey) even without availability.
    expect(layoutBlock(sundis, { day: 'wed', half: 'A', from: '16:00', to: '17:00' })).toMatchObject({ col: 6, colSpan: 1 });
    expect(layoutBlock(school, { day: 'tue', half: 'full', from: '16:00', to: '17:00' })).toMatchObject({ col: 3, colSpan: 1, row: 2, rowSpan: 2 });
  });

  it('isAvailable respects gaps', () => {
    expect(isAvailable(school, 'tue', 17 * 60)).toBe(false);
    expect(isAvailable(school, 'tue', 18 * 60)).toBe(true);
    expect(isAvailable(school, 'tue', 20 * 60)).toBe(false);
  });

  it('cellsOf gives one cell per subcolumn and row', () => {
    expect(cellsOf(sundis)).toHaveLength(24 * 14);
    expect(cellsOf(sundis).filter((c) => c.day === 'wed').every((c) => !c.available)).toBe(true);
    expect(cellsOf(school).filter((c) => c.day === 'tue' && !c.available)).toHaveLength(2);
  });

  it('targetFor: cell -> time/half', () => {
    const half = { half: 'A', from: '16:00', to: '17:00' };
    expect(targetFor(sundis, half, 'mon', 'B', 18 * 60)).toEqual({ hall: 'sundis', day: 'mon', from: '18:00', half: 'B' });
    expect(targetFor(sundis, { half: 'full' }, 'mon', 'B', 1080)).toMatchObject({ half: 'full' });
    expect(targetFor(school, half, 'tue', 'full', 1080)).toEqual({ hall: 'skolan', day: 'tue', from: '18:00', half: 'full' });
  });

  it('canPlace: availability and clashes', () => {
    const entry = { id: 'e1', hall: 'sundis', day: 'mon', half: 'A', from: '16:00', to: '17:00' };
    const other = { id: 'e2', hall: 'sundis', day: 'mon', half: 'B', from: '18:00', to: '19:00' };
    const st = mkState({ schedule: [entry, other], lockedBookings: [{ id: 'l', hall: 'sundis', day: 'mon', half: 'full', from: '20:00', to: '21:00' }] });
    const t = (day, half, from) => ({ hall: 'sundis', day, half, from });
    expect(canPlace(st, entry, t('mon', 'A', '16:30'))).toBe(true); // overlaps itself: ok
    expect(canPlace(st, entry, t('mon', 'A', '18:00'))).toBe(true);
    expect(canPlace(st, entry, t('mon', 'B', '18:00'))).toBe(false); // another session
    expect(canPlace(st, entry, t('mon', 'A', '20:30'))).toBe(false); // locked booking
    expect(canPlace(st, entry, t('mon', 'A', '21:30'))).toBe(false); // runs past the end time
    expect(canPlace(st, entry, t('tue', 'A', '17:00'))).toBe(false); // unavailable day
    const full = { ...entry, half: 'full' };
    expect(canPlace(st, full, t('mon', 'full', '18:00'))).toBe(false); // B occupied
  });
});
