import { describe, test, expect } from 'vitest';
import policy from '../policy/policy.json';
import { createEmptyState, normalizeState } from '../src/core/model.js';
import { moveEntry, swapEntries, removeEntry, addEntry, toggleLock } from '../src/core/edit.js';

function mkState() {
  const s = createEmptyState(policy);
  s.seasonStartYear = 2026;
  s.halls = [
    { id: 'sundis', name: 'Sundis', halves: 2, slotMinutes: 30, availability: [{ day: 'mon', from: '16:00', to: '22:00' }] },
    { id: 'sunderbyskolan', name: 'Sunderbyskolan', halves: 1, slotMinutes: 30, availability: [] },
  ];
  s.teams = [
    { id: 'A', name: 'F13', gender: 'F', birthYears: [2013], squadSize: null },
    { id: 'B', name: 'P13', gender: 'P', birthYears: [2013], squadSize: null },
  ];
  s.schedule = [
    { id: 'e1', hall: 'sundis', day: 'mon', from: '19:00', to: '20:30', half: 'A', teamId: 'A', kind: 'policy', locked: false },
    { id: 'e2', hall: 'sundis', day: 'tue', from: '17:00', to: '18:00', half: 'B', teamId: 'B', kind: 'policy', locked: false },
  ];
  return normalizeState(s);
}

const find = (s, id) => s.schedule.find((e) => e.id === id);

describe('moveEntry', () => {
  test('moves the session, keeps the length and locks it', () => {
    const s = mkState();
    const before = structuredClone(s);
    const t = moveEntry(s, 'e1', { hall: 'sundis', day: 'thu', from: '20:00', half: 'B' });
    expect(find(t, 'e1')).toMatchObject({ day: 'thu', from: '20:00', to: '21:30', half: 'B', locked: true, manual: true, teamId: 'A' });
    expect(s).toEqual(before); // pure function
    expect(t).not.toBe(s);
  });

  test('moving to a hall without halves gives half full', () => {
    const t = moveEntry(mkState(), 'e2', { hall: 'sunderbyskolan', day: 'mon', from: '16:00', half: 'A' });
    expect(find(t, 'e2')).toMatchObject({ hall: 'sunderbyskolan', half: 'full', from: '16:00', to: '17:00' });
  });

  test('unknown session throws', () => {
    expect(() => moveEntry(mkState(), 'nope', { day: 'mon' })).toThrow(/nope/);
  });
});

describe('swapEntries', () => {
  test('swaps hall/day/time/half, locks both and logs the swap', () => {
    const s = mkState();
    const before = structuredClone(s);
    const now = new Date('2026-12-02T10:00:00Z');
    const t = swapEntries(s, 'e1', 'e2', 'Överenskommet', now);
    expect(find(t, 'e1')).toMatchObject({ teamId: 'A', day: 'tue', from: '17:00', to: '18:00', half: 'B', locked: true, manual: true });
    expect(find(t, 'e2')).toMatchObject({ teamId: 'B', day: 'mon', from: '19:00', to: '20:30', half: 'A', locked: true, manual: true });
    expect(t.swaps).toHaveLength(1);
    expect(t.swaps[0]).toMatchObject({ a: 'e1', b: 'e2', note: 'Överenskommet', at: '2026-12-02T10:00:00.000Z' });
    expect(typeof t.swaps[0].id).toBe('string');
    expect(s).toEqual(before);
  });

  test('several swaps get unique ids', () => {
    let t = swapEntries(mkState(), 'e1', 'e2', '', new Date(0));
    t = swapEntries(t, 'e1', 'e2', 'tillbaka', new Date(1000));
    expect(new Set(t.swaps.map((x) => x.id)).size).toBe(2);
    expect(find(t, 'e1').day).toBe('mon');
  });

  test('without now the current time is used', () => {
    const t = swapEntries(mkState(), 'e1', 'e2');
    expect(Number.isNaN(Date.parse(t.swaps[0].at))).toBe(false);
    expect(t.swaps[0].note).toBe('');
  });
});

describe('removeEntry, addEntry, toggleLock', () => {
  test('removeEntry removes the session', () => {
    const s = mkState();
    const t = removeEntry(s, 'e1');
    expect(t.schedule.map((e) => e.id)).toEqual(['e2']);
    expect(s.schedule).toHaveLength(2);
  });

  test('addEntry adds a manual, locked session with a unique id', () => {
    const s = mkState();
    const t = addEntry(s, { hall: 'sundis', day: 'mon', from: '16:00', to: '17:00', half: 'A', teamId: 'B' });
    const added = t.schedule[2];
    expect(added).toMatchObject({ hall: 'sundis', day: 'mon', from: '16:00', to: '17:00', half: 'A', teamId: 'B', kind: 'policy', locked: true, manual: true });
    expect(['e1', 'e2']).not.toContain(added.id);
    expect(s.schedule).toHaveLength(2);
    const t2 = addEntry(t, { hall: 'sundis', day: 'mon', from: '17:00', to: '18:00', half: 'B', teamId: null, label: 'Öppen hall', kind: 'open' });
    expect(new Set(t2.schedule.map((e) => e.id)).size).toBe(4);
  });

  test('addEntry keeps the given id and fields', () => {
    const t = addEntry(mkState(), { id: 'x', hall: 'sundis', day: 'mon', from: '16:00', to: '17:00', half: 'A', teamId: 'A', kind: 'extra', locked: false });
    expect(t.schedule.find((e) => e.id === 'x')).toMatchObject({ kind: 'extra', locked: false, manual: true });
  });

  test('toggleLock toggles the lock', () => {
    const s = mkState();
    const t = toggleLock(s, 'e1');
    expect(find(t, 'e1').locked).toBe(true);
    expect(find(s, 'e1').locked).toBe(false);
    expect(find(toggleLock(t, 'e1'), 'e1').locked).toBe(false);
  });
});
