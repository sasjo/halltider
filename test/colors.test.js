import { test, expect } from 'vitest';
import { teamColor, textColorOn } from '../src/core/colors.js';

const state = { teams: [{ id: 'A' }, { id: 'B' }] };

test('lag får olika, stabila färger', () => {
  expect(teamColor(state, 'A')).not.toBe(teamColor(state, 'B'));
  expect(teamColor(state, 'A')).toBe(teamColor(state, 'A'));
  expect(teamColor(state, 'A')).toMatch(/^#[0-9a-f]{6}$/);
});

test('okänt lag får grå', () => {
  expect(teamColor(state, 'Z')).toBe('#9ca3af');
});

test('textfärg kontrasterar mot bakgrund', () => {
  expect(textColorOn('#ffffff')).toBe('#111111');
  expect(textColorOn('#000000')).toBe('#ffffff');
});
