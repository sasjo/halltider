import { describe, test, expect } from 'vitest';
import policy from '../policy/policy.json';
import { compareTeams, teamIdFromName, firstPickGender } from '../src/core/model.js';

const state = (teams, seasonStartYear = 2026) => ({ policy, seasonStartYear, teams });
const sorted = (teams, year) => [...teams].sort(compareTeams(state(teams, year))).map((t) => t.id);

describe('compareTeams', () => {
  const mixed = [
    { id: 'p9', name: 'P9', gender: 'P', birthYears: [2017] },
    { id: 'senior', name: 'Damlaget', gender: 'F', birthYears: [2000] },
    { id: 'f9b', name: 'F9 B', gender: 'F', birthYears: [2017] },
    { id: 'f9a', name: 'F9 A', gender: 'F', birthYears: [2017] },
    { id: 'x9', name: 'Mix', gender: 'X', birthYears: [2017] },
  ];
  test('youngest first, then the gender that picks first this season, then mix, then name', () => {
    // 2027 is odd: girls pick first. 2026 is even: boys pick first.
    expect(sorted(mixed, 2027)).toEqual(['f9a', 'f9b', 'p9', 'x9', 'senior']);
    expect(sorted(mixed, 2026)).toEqual(['p9', 'f9a', 'f9b', 'x9', 'senior']);
  });
  test('team without grade uses the group first grade, without group last', () => {
    const teams = [
      { id: 'none', name: 'A', gender: 'F' },
      { id: 'grp', name: 'B', gender: 'F', group: 'ak7' },
      { id: 'young', name: 'C', gender: 'F', birthYears: [2016] },
    ];
    expect(sorted(teams)).toEqual(['young', 'grp', 'none']);
  });
  test('does not change input', () => {
    const teams = [{ id: 'b', name: 'B', gender: 'P', birthYears: [2010] }, { id: 'a', name: 'A', gender: 'F', birthYears: [2018] }];
    sorted(teams);
    expect(teams.map((t) => t.id)).toEqual(['b', 'a']);
  });
});

describe('firstPickGender', () => {
  test('girls pick first in seasons starting an odd year, boys in even years', () => {
    expect(policy.firstPickSameGrade).toEqual({ oddStartYear: 'F', evenStartYear: 'P' });
    expect(firstPickGender(policy, 2027)).toBe('F');
    expect(firstPickGender(policy, 2026)).toBe('P');
  });
  test('falls back to the same rule for a saved policy without the setting', () => {
    const old = { ...policy };
    delete old.firstPickSameGrade;
    expect(firstPickGender(old, 2027)).toBe('F');
    expect(firstPickGender(old, 2028)).toBe('P');
  });
});

describe('teamIdFromName', () => {
  test('characters', () => {
    expect(teamIdFromName('F11/12', [])).toBe('f11-12');
    expect(teamIdFromName('Damlaget Div 2', [])).toBe('damlaget-div-2');
    expect(teamIdFromName('Åsa Ängö Öst', [])).toBe('asa-ango-ost');
    expect(teamIdFromName('  --X!!  ', [])).toBe('x');
  });
  test('duplicates', () => {
    expect(teamIdFromName('F11', ['f11'])).toBe('f11-2');
    expect(teamIdFromName('F11', ['f11', 'f11-2'])).toBe('f11-3');
  });
});

test('team without birth year (e.g. women team) is sorted last in its group', async () => {
  const { compareTeams } = await import('../src/core/model.js');
  const policy = (await import('../policy/policy.json')).default;
  const state = { seasonStartYear: 2026, policy, teams: [] };
  const teams = [
    { id: 'dam', name: 'Damlaget', gender: 'F', birthYears: [], group: 'senior' },
    { id: 'f10', name: 'F10', gender: 'F', birthYears: [2010] },
  ];
  expect(teams.sort(compareTeams(state)).map((t) => t.id)).toEqual(['f10', 'dam']);
});
