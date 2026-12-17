import { describe, test, expect } from 'vitest';
import policy from '../policy/policy.json';
import seed from '../data/sasong-2026-2027.json';
import {
  DAYS,
  parseTime,
  formatTime,
  gradeOf,
  groupOf,
  requiredSessions,
  fullCourtEligible,
  normalizeState,
  serializeState,
  createEmptyState,
  STATE_VERSION,
} from '../src/core/model.js';

const team = (o) => ({ id: 'X', name: 'X', gender: 'F', birthYears: [], ...o });

describe('time', () => {
  test('parseTime and formatTime are each other inverse', () => {
    expect(parseTime('16:30')).toBe(990);
    expect(parseTime('09:00')).toBe(540);
    expect(formatTime(990)).toBe('16:30');
    expect(formatTime(540)).toBe('09:00');
  });

  test('parseTime rejects invalid time', () => {
    expect(() => parseTime('25:00')).toThrow();
    expect(() => parseTime('16.30')).toThrow();
  });

  test('DAYS starts on Monday', () => {
    expect(DAYS).toEqual(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']);
  });
});

describe('grade and age group', () => {
  test('grade is counted from the season start year', () => {
    expect(gradeOf(team({ birthYears: [2017] }), 2026)).toBe(3);
    expect(gradeOf(team({ birthYears: [2020] }), 2026)).toBe(0);
  });

  test('merged team counts as the oldest birth cohort', () => {
    expect(gradeOf(team({ birthYears: [2016, 2015] }), 2026)).toBe(5);
    expect(gradeOf(team({ birthYears: [2011, 2012] }), 2026)).toBe(9);
  });

  test('team without birth year has no grade', () => {
    expect(gradeOf(team({ birthYears: [] }), 2026)).toBeNull();
  });

  test('groupOf picks group by grade', () => {
    expect(groupOf(team({ birthYears: [2018] }), policy, 2026).id).toBe('fsk-ak2');
    expect(groupOf(team({ birthYears: [2017] }), policy, 2026).id).toBe('ak3');
    expect(groupOf(team({ birthYears: [2015, 2016] }), policy, 2026).id).toBe('ak4-6');
    expect(groupOf(team({ birthYears: [2013] }), policy, 2026).id).toBe('ak7');
    expect(groupOf(team({ birthYears: [2011, 2012] }), policy, 2026).id).toBe('ak9');
    expect(groupOf(team({ birthYears: [2009, 2010] }), policy, 2026).id).toBe('senior');
  });

  test('team moves up a group next season', () => {
    const t = team({ birthYears: [2014] });
    expect(groupOf(t, policy, 2026).id).toBe('ak4-6');
    expect(groupOf(t, policy, 2027).id).toBe('ak7');
  });

  test('explicit group takes precedence over grade', () => {
    expect(groupOf(team({ group: 'senior' }), policy, 2026).id).toBe('senior');
  });

  test('team without grade and without group throws', () => {
    expect(() => groupOf(team({}), policy, 2026)).toThrow(/X/);
  });
});

describe('number of trainings', () => {
  const ak9 = policy.groups.find((g) => g.id === 'ak9');
  const senior = policy.groups.find((g) => g.id === 'senior');

  test('default from the policy', () => {
    expect(requiredSessions(team({}), ak9)).toBe(3);
    expect(requiredSessions(team({}), senior)).toBe(2);
  });

  test('the board decision per team takes precedence over the default', () => {
    expect(requiredSessions(team({ sessions: 3 }), senior)).toBe(3);
  });

  test('waived sessions are deducted', () => {
    expect(requiredSessions(team({ declinedSessions: 1 }), senior)).toBe(1);
    expect(requiredSessions(team({ declinedSessions: 5 }), senior)).toBe(0);
  });
});

describe('full court', () => {
  const ak9 = policy.groups.find((g) => g.id === 'ak9');
  const ak7 = policy.groups.find((g) => g.id === 'ak7');

  test('requires at least 12 players', () => {
    expect(fullCourtEligible(team({ squadSize: 12 }), ak9, policy)).toBe(true);
    expect(fullCourtEligible(team({ squadSize: 11 }), ak9, policy)).toBe(false);
  });

  test('unknown squad size gives no full court', () => {
    expect(fullCourtEligible(team({}), ak9, policy)).toBe(false);
  });

  test('group without full court by default', () => {
    expect(fullCourtEligible(team({ squadSize: 20 }), ak7, policy)).toBe(false);
  });
});

describe('state (JSON file)', () => {
  test('empty state has policy and halls', () => {
    const s = createEmptyState(policy);
    expect(s.version).toBe(STATE_VERSION);
    expect(s.policy).toEqual(policy);
    expect(s.teams).toEqual([]);
    expect(s.schedule).toEqual([]);
    expect(s.swaps).toEqual([]);
  });

  test('seed data: F20 has 25 players', () => {
    expect(normalizeState(seed).teams.find((t) => t.id === 'F20').squadSize).toBe(25);
  });

  test('seed data: Damlaget waives one session and P09/10 two, and neither wants extra time', () => {
    const s = normalizeState(seed);
    for (const [id, sessions, declinedSessions] of [['Damlaget', 2, 1], ['P09/10', 3, 2]]) {
      const t = s.teams.find((x) => x.id === id);
      expect(t).toMatchObject({ sessions, declinedSessions, declinesExtras: true });
      expect(requiredSessions(t, groupOf(t, s.policy, s.seasonStartYear))).toBe(1);
    }
  });

  test('serializing and reading back gives the same state', () => {
    const s = normalizeState(seed);
    expect(normalizeState(JSON.parse(serializeState(s)))).toEqual(s);
  });

  test('missing lists are filled in', () => {
    const s = normalizeState({ version: 1, season: '2027/2028', seasonStartYear: 2027, policy, halls: [], teams: [] });
    expect(s.schedule).toEqual([]);
    expect(s.lockedBookings).toEqual([]);
    expect(s.openActivities).toEqual([]);
    expect(s.swaps).toEqual([]);
  });

  test('a saved or imported state always gets the current policy, not its stored copy', () => {
    const old = structuredClone(policy);
    old.weekendRule.noTrainingBefore = '19:00';
    old.groups.find((g) => g.id === 'ak3').windows = [{ days: ['tue'], from: '16:00', to: '17:00' }];
    const s = normalizeState({ ...structuredClone(seed), policy: old });
    expect(s.policy).toEqual(policy);
  });

  test('wrong version is rejected', () => {
    expect(() => normalizeState({ version: 99 })).toThrow(/version/i);
  });

  test('teams with the same id are rejected', () => {
    expect(() =>
      normalizeState({ ...seed, teams: [team({ id: 'A' }), team({ id: 'A' })] }),
    ).toThrow(/A/);
  });

  test('unknown hall in booking is rejected', () => {
    expect(() =>
      normalizeState({
        ...seed,
        lockedBookings: [{ id: 'b', hall: 'nope', day: 'mon', from: '16:00', to: '17:00', half: 'full', label: 'x' }],
      }),
    ).toThrow(/nope/);
  });
});

describe('seed data 2026/27', () => {
  const s = normalizeState(seed);

  test('all teams get an age group', () => {
    for (const t of s.teams) expect(() => groupOf(t, s.policy, s.seasonStartYear)).not.toThrow();
  });

  test('six teams in Sunderbyskolan', () => {
    const n = s.teams.filter((t) => groupOf(t, s.policy, s.seasonStartYear).hall === 'sunderbyskolan');
    expect(n.map((t) => t.id).sort()).toEqual(['F18', 'F19', 'F20', 'P18', 'P19', 'P20']);
  });

  test('Sundis has 2 half courts and Sunderbyskolan 1', () => {
    expect(s.halls.find((h) => h.id === 'sundis').halves).toBe(2);
    expect(s.halls.find((h) => h.id === 'sunderbyskolan').halves).toBe(1);
  });
});
