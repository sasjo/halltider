import { test, expect } from 'vitest';
import seed from '../data/sasong-2026-2027.json';
import { normalizeState, startStep, parseTime } from '../src/core/model.js';
import { generate } from '../src/core/generator.js';
import { validate } from '../src/core/validate.js';

const state = normalizeState(seed);

test('startStep: the hall start-time step, otherwise the grid size', () => {
  expect(startStep({ slotMinutes: 30 })).toBe(30);
  expect(startStep({ slotMinutes: 30, startMinutes: 60 })).toBe(60);
  expect(startStep({})).toBe(30);
});

test('seed data: Sunderbyskolan has sessions on whole hours', () => {
  expect(state.halls.find((h) => h.id === 'sunderbyskolan').startMinutes).toBe(60);
});

test('the generator only places sessions on whole hours in Sunderbyskolan', () => {
  for (const seedNo of [1, 2, 3, 11, 42]) {
    const { schedule } = generate(state, { seed: seedNo });
    const schoolSessions = schedule.filter((e) => e.hall === 'sunderbyskolan');
    expect(schoolSessions.length).toBeGreaterThanOrEqual(6);
    for (const e of schoolSessions) expect(parseTime(e.from) % 60).toBe(0);
  }
});

test('validate warns about a manual session that does not start on a whole hour', () => {
  const team = state.teams.find((t) => t.id === 'F18');
  const schedule = [{ id: 'x', hall: 'sunderbyskolan', day: 'tue', from: '16:30', to: '17:30', half: 'full', teamId: team.id, kind: 'policy' }];
  const v = validate(state, schedule).filter((x) => x.code === 'start-time');
  expect(v).toHaveLength(1);
  expect(v[0].severity).toBe('warning');
  expect(v[0].message).toMatch(/hel timme/);
});
