import { test, expect } from 'vitest';
import { unusedTime } from '../src/core/unused.js';

const hall = (o) => ({ id: 'h', name: 'Hall', halves: 2, slotMinutes: 30, availability: [], ...o });

test('free half is shown when the other half is booked by another club', () => {
  const state = {
    halls: [hall({ availability: [{ day: 'sun', from: '09:00', to: '10:00' }] })],
    lockedBookings: [{ id: 'x', hall: 'h', day: 'sun', from: '09:00', to: '10:00', half: 'B', label: 'Annan förening' }],
    openActivities: [],
  };
  expect(unusedTime(state, [])).toEqual([{ hall: 'h', day: 'sun', from: '09:00', to: '10:00', half: 'A' }]);
});

test('fully free time is merged into full court and contiguous intervals', () => {
  const state = {
    halls: [hall({ availability: [{ day: 'mon', from: '16:00', to: '18:00' }] })],
    lockedBookings: [],
    openActivities: [],
  };
  const schedule = [{ id: 'e', hall: 'h', day: 'mon', from: '16:00', to: '17:00', half: 'A', teamId: 't' }];
  expect(unusedTime(state, schedule)).toEqual([
    { hall: 'h', day: 'mon', from: '16:00', to: '17:00', half: 'B' },
    { hall: 'h', day: 'mon', from: '17:00', to: '18:00', half: 'full' },
  ]);
});

test('full-court sessions and open activities take the whole hall', () => {
  const state = {
    halls: [hall({ availability: [{ day: 'sun', from: '19:00', to: '21:00' }] })],
    lockedBookings: [],
    openActivities: [{ id: 'o', hall: 'h', day: 'sun', from: '20:00', to: '21:00', half: 'full', label: 'Motion' }],
  };
  const schedule = [{ id: 'e', hall: 'h', day: 'sun', from: '19:00', to: '20:00', half: 'full', teamId: 't' }];
  expect(unusedTime(state, schedule)).toEqual([]);
});

test('hall with one half', () => {
  const state = {
    halls: [hall({ halves: 1, availability: [{ day: 'tue', from: '16:00', to: '17:00' }] })],
    lockedBookings: [],
    openActivities: [],
  };
  expect(unusedTime(state, [])).toEqual([{ hall: 'h', day: 'tue', from: '16:00', to: '17:00', half: 'full' }]);
});
