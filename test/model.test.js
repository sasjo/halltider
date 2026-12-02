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

describe('tid', () => {
  test('parseTime och formatTime är varandras invers', () => {
    expect(parseTime('16:30')).toBe(990);
    expect(parseTime('09:00')).toBe(540);
    expect(formatTime(990)).toBe('16:30');
    expect(formatTime(540)).toBe('09:00');
  });

  test('parseTime avvisar ogiltig tid', () => {
    expect(() => parseTime('25:00')).toThrow();
    expect(() => parseTime('16.30')).toThrow();
  });

  test('DAYS börjar på måndag', () => {
    expect(DAYS).toEqual(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']);
  });
});

describe('årskurs och åldersgrupp', () => {
  test('årskurs räknas från säsongens startår', () => {
    expect(gradeOf(team({ birthYears: [2017] }), 2026)).toBe(3);
    expect(gradeOf(team({ birthYears: [2020] }), 2026)).toBe(0);
  });

  test('sammanslaget lag räknas till äldsta årskullen', () => {
    expect(gradeOf(team({ birthYears: [2016, 2015] }), 2026)).toBe(5);
    expect(gradeOf(team({ birthYears: [2011, 2012] }), 2026)).toBe(9);
  });

  test('lag utan födelseår har ingen årskurs', () => {
    expect(gradeOf(team({ birthYears: [] }), 2026)).toBeNull();
  });

  test('groupOf väljer grupp efter årskurs', () => {
    expect(groupOf(team({ birthYears: [2018] }), policy, 2026).id).toBe('fsk-ak2');
    expect(groupOf(team({ birthYears: [2017] }), policy, 2026).id).toBe('ak3');
    expect(groupOf(team({ birthYears: [2015, 2016] }), policy, 2026).id).toBe('ak4-6');
    expect(groupOf(team({ birthYears: [2013] }), policy, 2026).id).toBe('ak7');
    expect(groupOf(team({ birthYears: [2011, 2012] }), policy, 2026).id).toBe('ak9');
    expect(groupOf(team({ birthYears: [2009, 2010] }), policy, 2026).id).toBe('senior');
  });

  test('laget flyttas upp en grupp nästa säsong', () => {
    const t = team({ birthYears: [2014] });
    expect(groupOf(t, policy, 2026).id).toBe('ak4-6');
    expect(groupOf(t, policy, 2027).id).toBe('ak7');
  });

  test('uttrycklig grupp går före årskurs', () => {
    expect(groupOf(team({ group: 'senior' }), policy, 2026).id).toBe('senior');
  });

  test('lag utan årskurs och utan grupp ger fel', () => {
    expect(() => groupOf(team({}), policy, 2026)).toThrow(/X/);
  });
});

describe('antal träningar', () => {
  const ak9 = policy.groups.find((g) => g.id === 'ak9');
  const senior = policy.groups.find((g) => g.id === 'senior');

  test('standard från policyn', () => {
    expect(requiredSessions(team({}), ak9)).toBe(3);
    expect(requiredSessions(team({}), senior)).toBe(2);
  });

  test('styrelsens beslut per lag går före standard', () => {
    expect(requiredSessions(team({ sessions: 3 }), senior)).toBe(3);
  });

  test('avstådda tider dras av', () => {
    expect(requiredSessions(team({ declinedSessions: 1 }), senior)).toBe(1);
    expect(requiredSessions(team({ declinedSessions: 5 }), senior)).toBe(0);
  });
});

describe('helplan', () => {
  const ak9 = policy.groups.find((g) => g.id === 'ak9');
  const ak7 = policy.groups.find((g) => g.id === 'ak7');

  test('kräver minst 12 spelare', () => {
    expect(fullCourtEligible(team({ squadSize: 12 }), ak9, policy)).toBe(true);
    expect(fullCourtEligible(team({ squadSize: 11 }), ak9, policy)).toBe(false);
  });

  test('okänd truppstorlek ger inte helplan', () => {
    expect(fullCourtEligible(team({}), ak9, policy)).toBe(false);
  });

  test('grupp utan helplan i grunden', () => {
    expect(fullCourtEligible(team({ squadSize: 20 }), ak7, policy)).toBe(false);
  });
});

describe('tillstånd (JSON-fil)', () => {
  test('tomt tillstånd har policy och hallar', () => {
    const s = createEmptyState(policy);
    expect(s.version).toBe(STATE_VERSION);
    expect(s.policy).toEqual(policy);
    expect(s.teams).toEqual([]);
    expect(s.schedule).toEqual([]);
    expect(s.swaps).toEqual([]);
  });

  test('serialisera och läsa in igen ger samma tillstånd', () => {
    const s = normalizeState(seed);
    expect(normalizeState(JSON.parse(serializeState(s)))).toEqual(s);
  });

  test('saknade listor fylls i', () => {
    const s = normalizeState({ version: 1, season: '2027/2028', seasonStartYear: 2027, policy, halls: [], teams: [] });
    expect(s.schedule).toEqual([]);
    expect(s.lockedBookings).toEqual([]);
    expect(s.openActivities).toEqual([]);
    expect(s.swaps).toEqual([]);
  });

  test('fel version avvisas', () => {
    expect(() => normalizeState({ version: 99 })).toThrow(/version/i);
  });

  test('lag med samma id avvisas', () => {
    expect(() =>
      normalizeState({ ...seed, teams: [team({ id: 'A' }), team({ id: 'A' })] }),
    ).toThrow(/A/);
  });

  test('okänd hall i bokning avvisas', () => {
    expect(() =>
      normalizeState({
        ...seed,
        lockedBookings: [{ id: 'b', hall: 'nope', day: 'mon', from: '16:00', to: '17:00', half: 'full', label: 'x' }],
      }),
    ).toThrow(/nope/);
  });
});

describe('grunddata 2026/27', () => {
  const s = normalizeState(seed);

  test('alla lag får en åldersgrupp', () => {
    for (const t of s.teams) expect(() => groupOf(t, s.policy, s.seasonStartYear)).not.toThrow();
  });

  test('sex lag i Sunderbyskolan', () => {
    const n = s.teams.filter((t) => groupOf(t, s.policy, s.seasonStartYear).hall === 'sunderbyskolan');
    expect(n.map((t) => t.id).sort()).toEqual(['F18', 'F19', 'F20', 'P18', 'P19', 'P20']);
  });

  test('Sundis har 2 halvplaner och Sunderbyskolan 1', () => {
    expect(s.halls.find((h) => h.id === 'sundis').halves).toBe(2);
    expect(s.halls.find((h) => h.id === 'sunderbyskolan').halves).toBe(1);
  });
});
