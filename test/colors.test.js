import { test, expect } from 'vitest';
import { teamColor, textColorOn } from '../src/core/colors.js';

const state = { teams: [{ id: 'A' }, { id: 'B' }] };

test('teams get distinct, stable colors', () => {
  expect(teamColor(state, 'A')).not.toBe(teamColor(state, 'B'));
  expect(teamColor(state, 'A')).toBe(teamColor(state, 'A'));
  expect(teamColor(state, 'A')).toMatch(/^#[0-9a-f]{6}$/);
});

test('unknown team gets grey', () => {
  expect(teamColor(state, 'Z')).toBe('#9ca3af');
});

test('text color contrasts with the background', () => {
  expect(textColorOn('#ffffff')).toBe('#111111');
  expect(textColorOn('#000000')).toBe('#ffffff');
});
