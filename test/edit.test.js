import { describe, test, expect } from 'vitest';
import policy from '../policy/policy.json';
import { createEmptyState, normalizeState } from '../src/core/model.js';
import { moveEntry, swapEntries, removeEntry, addEntry, toggleLock, resizeEntry, setEntryHalf, lockBase, unlockBase, clearExtraSuggestions } from '../src/core/edit.js';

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

describe('resizeEntry', () => {
  test('changes the end time, keeps the start, locks and marks manual', () => {
    const s = mkState();
    const before = structuredClone(s);
    const t = resizeEntry(s, 'e1', '21:00');
    expect(find(t, 'e1')).toMatchObject({ from: '19:00', to: '21:00', locked: true, manual: true });
    expect(s).toEqual(before);
  });
  test('throws if the end is not after the start', () => {
    const s = mkState();
    expect(() => resizeEntry(s, 'e1', '19:00')).toThrow();
    expect(() => resizeEntry(s, 'e1', '18:30')).toThrow();
    expect(() => resizeEntry(s, 'nope', '21:00')).toThrow();
  });
});

describe('setEntryHalf', () => {
  test('switches half, locks and marks manual', () => {
    const s = mkState();
    const t = setEntryHalf(s, 'e1', 'full');
    expect(find(t, 'e1')).toMatchObject({ half: 'full', locked: true, manual: true });
    expect(find(s, 'e1').half).toBe('A');
    expect(find(setEntryHalf(t, 'e1', 'B'), 'e1').half).toBe('B');
  });
  test('stays full in a one-half hall and rejects invalid halves', () => {
    let s = mkState();
    s = moveEntry(s, 'e1', { hall: 'sunderbyskolan' });
    expect(find(setEntryHalf(s, 'e1', 'A'), 'e1').half).toBe('full');
    expect(() => setEntryHalf(s, 'e1', 'C')).toThrow();
  });
});

describe('the base schedule is locked before extra time is handed out', () => {
  const now = new Date('2026-12-17T10:00:00Z');
  const withExtra = () => {
    const s = mkState();
    s.schedule.push({ id: 'x1', hall: 'sundis', day: 'mon', from: '20:30', to: '21:00', half: 'A', teamId: 'A', kind: 'extra', locked: false });
    return s;
  };

  test('lockBase locks all but the extra sessions and keeps a copy with the time', () => {
    const s = withExtra();
    const before = structuredClone(s);
    const t = lockBase(s, now);
    expect(t.base.lockedAt).toBe('2026-12-17T10:00:00.000Z');
    expect(t.base.schedule.map((e) => [e.id, e.locked])).toEqual([['e1', false], ['e2', false]]);
    expect(t.schedule.map((e) => [e.id, e.locked])).toEqual([['e1', true], ['e2', true], ['x1', false]]);
    expect(s).toEqual(before);
  });

  test('an empty schedule cannot be locked', () => {
    const s = mkState();
    s.schedule = [];
    expect(() => lockBase(s, now)).toThrow(/grundschema/i);
  });

  test('unlockBase unlocks what lockBase locked, but not sessions locked or changed by hand', () => {
    const s = mkState();
    s.schedule[0].locked = true;
    s.schedule.push({ id: 'e3', hall: 'sundis', day: 'mon', from: '17:00', to: '18:00', half: 'A', teamId: 'B', kind: 'policy', locked: false });
    const t = unlockBase(moveEntry(lockBase(s, now), 'e3', { from: '18:00' }));
    expect(t.base).toBeNull();
    expect(t.schedule.map((e) => [e.id, e.locked])).toEqual([['e1', true], ['e2', false], ['e3', true]]);
  });

  test('clearExtraSuggestions removes unlocked extra sessions only', () => {
    const s = withExtra();
    s.schedule.push({ ...s.schedule[2], id: 'x2', day: 'tue', locked: true });
    expect(clearExtraSuggestions(s).schedule.map((e) => e.id)).toEqual(['e1', 'e2', 'x2']);
  });

  test('a session added by hand says so', () => {
    const t = addEntry(mkState(), { hall: 'sundis', day: 'mon', from: '16:00', teamId: 'A', half: 'A' });
    expect(t.schedule.at(-1).source).toBe('manual');
  });

  test('the base is saved with the state', () => {
    const t = lockBase(mkState(), now);
    expect(normalizeState(JSON.parse(JSON.stringify(t))).base).toEqual(t.base);
    expect(normalizeState({ ...t, base: 'x' }).base).toBeNull();
  });
});
