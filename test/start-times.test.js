import { test, expect } from 'vitest';
import seed from '../data/sasong-2026-2027.json';
import { normalizeState, startStep, parseTime } from '../src/core/model.js';
import { generate } from '../src/core/generator.js';
import { validate } from '../src/core/validate.js';

const state = normalizeState(seed);

test('startStep: hallens starttidssteg, annars rutstorleken', () => {
  expect(startStep({ slotMinutes: 30 })).toBe(30);
  expect(startStep({ slotMinutes: 30, startMinutes: 60 })).toBe(60);
  expect(startStep({})).toBe(30);
});

test('grunddata: Sunderbyskolan har pass på hela timmar', () => {
  expect(state.halls.find((h) => h.id === 'sunderbyskolan').startMinutes).toBe(60);
});

test('generatorn lägger bara pass på hela timmar i Sunderbyskolan', () => {
  for (const seedNo of [1, 2, 3, 11, 42]) {
    const { schedule } = generate(state, { seed: seedNo });
    const skolan = schedule.filter((e) => e.hall === 'sunderbyskolan');
    expect(skolan.length).toBeGreaterThanOrEqual(6);
    for (const e of skolan) expect(parseTime(e.from) % 60).toBe(0);
  }
});

test('validate varnar för manuellt pass som inte börjar på hel timme', () => {
  const team = state.teams.find((t) => t.id === 'F18');
  const schedule = [{ id: 'x', hall: 'sunderbyskolan', day: 'tue', from: '16:30', to: '17:30', half: 'full', teamId: team.id, kind: 'policy' }];
  const v = validate(state, schedule).filter((x) => x.code === 'start-time');
  expect(v).toHaveLength(1);
  expect(v[0].severity).toBe('warning');
  expect(v[0].message).toMatch(/hel timme/);
});
