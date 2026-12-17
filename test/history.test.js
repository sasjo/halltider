import { describe, test, expect } from 'vitest';
import policy from '../policy/policy.json';
import { createEmptyState } from '../src/core/model.js';
import { listExtras, changesSinceBase, sourceText } from '../src/core/history.js';

const e = (id, teamId, day, from, to, half = 'A', extra = {}) => ({ id, hall: 'sundis', day, from, to, half, teamId, kind: 'policy', locked: true, ...extra });

function mkState(schedule, base = null) {
  const s = createEmptyState(policy);
  s.halls = [{ id: 'sundis', name: 'Sundis', halves: 2, slotMinutes: 30, availability: [] }];
  s.teams = [{ id: 'A', name: 'F11', gender: 'F', birthYears: [2011] }, { id: 'B', name: 'P13', gender: 'P', birthYears: [2013] }];
  return { ...s, schedule, base: base && { lockedAt: '2026-12-17T10:00:00.000Z', schedule: base } };
}

describe('listExtras', () => {
  test('in the order they were handed out, with the type; sessions added by hand last', () => {
    const s = mkState([
      e('x3', 'A', 'fri', '19:00', '20:00', 'A', { kind: 'extra', source: 'manual' }),
      e('x2', 'B', 'tue', '19:00', '20:00', 'B', { kind: 'extra', source: 'extra', turn: 2 }),
      e('p1', 'A', 'mon', '19:00', '20:00'),
      e('p2', 'B', 'tue', '19:00', '20:00'),
      e('x1', 'A', 'mon', '20:00', '20:30', 'A', { kind: 'extra', source: 'extra', turn: 1 }),
    ]);
    expect(listExtras(s)).toEqual([
      { id: 'x1', turn: 1, text: 'F11: förlängning, Måndag 20:00–20:30, Sundis halva A' },
      { id: 'x2', turn: 2, text: 'P13: helplan, Tisdag 19:00–20:00, Sundis halva B' },
      { id: 'x3', turn: null, text: 'F11: extra pass, Fredag 19:00–20:00, Sundis halva A (tillagt för hand)' },
    ]);
  });
});

describe('changesSinceBase', () => {
  test('moved, removed and added sessions; extra sessions are not changes', () => {
    const base = [e('p1', 'A', 'mon', '19:00', '20:00'), e('p2', 'B', 'tue', '19:00', '20:00'), e('p3', 'B', 'thu', '19:00', '20:00')];
    const s = mkState([
      base[0],
      { ...base[1], day: 'wed', manual: true },
      e('m1', 'B', 'fri', '17:00', '18:00', 'B', { source: 'manual' }),
      e('x1', 'A', 'mon', '20:00', '20:30', 'A', { kind: 'extra' }),
    ], base);
    expect(changesSinceBase(s)).toEqual([
      'P13: Tisdag 19:00–20:00, Sundis halva A → Onsdag 19:00–20:00, Sundis halva A',
      'P13: Torsdag 19:00–20:00, Sundis halva A togs bort',
      'P13: Fredag 17:00–18:00, Sundis halva B lades till',
    ]);
    expect(changesSinceBase(mkState(base))).toEqual([]);
  });
});

test('sourceText says when a session was handed out', () => {
  expect(sourceText(e('1', 'A', 'mon', '19:00', '20:00', 'A', { source: 'base' }))).toBe('Grundlottning');
  expect(sourceText(e('1', 'A', 'mon', '19:00', '20:00', 'A', { source: 'base', manual: true }))).toBe('Grundlottning, ändrat för hand');
  expect(sourceText(e('1', 'A', 'mon', '19:00', '20:00', 'A', { source: 'extra', turn: 3, kind: 'extra' }))).toBe('Extratid nr 3');
  expect(sourceText(e('1', 'A', 'mon', '19:00', '20:00', 'A', { source: 'manual', manual: true }))).toBe('Tillagt för hand');
  expect(sourceText(e('1', 'A', 'mon', '19:00', '20:00'))).toBe('');
});
