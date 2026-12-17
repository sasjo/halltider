import { describe, test, expect } from 'vitest';
import policy from '../policy/policy.json';
import { normalizeState, createEmptyState } from '../src/core/model.js';
import { validate, teamReport } from '../src/core/validate.js';

const every = (days, from, to) => days.map((day) => ({ day, from, to }));
const ALL = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

function mkState(o) {
  const s = createEmptyState(policy);
  s.seasonStartYear = 2026;
  s.halls = [
    { id: 'sundis', name: 'Sundis', halves: 2, slotMinutes: 30, availability: every(ALL, '09:00', '22:00') },
    { id: 'sunderbyskolan', name: 'Sunderbyskolan', halves: 1, slotMinutes: 30, availability: every(['mon', 'tue', 'thu'], '16:00', '20:00') },
  ];
  s.teams = [
    { id: 'A9', name: 'F11', gender: 'F', birthYears: [2011], squadSize: 14 },
    { id: 'A7', name: 'P13', gender: 'P', birthYears: [2013], squadSize: 8 },
    { id: 'T3', name: 'F17', gender: 'F', birthYears: [2017], squadSize: null },
    { id: 'M5', name: 'F15', gender: 'F', birthYears: [2015], squadSize: null },
    { id: 'SEN', name: 'Dam', gender: 'F', birthYears: [], group: 'senior', sessions: 2, squadSize: 14 },
  ];
  Object.assign(s, o);
  return normalizeState(s);
}

let n = 0;
const e = (teamId, day, from, to, half = 'A', extra = {}) => ({
  id: `e${++n}`, hall: 'sundis', day, from, to, half, teamId, kind: 'policy', locked: false, ...extra,
});
const codes = (vs) => vs.map((v) => v.code);
const errors = (vs) => vs.filter((v) => v.severity === 'error');

// A valid schedule for A9 (3 sessions, 1 full court), A7 (3), T3 (1), M5 (2), SEN (2).
function goodSchedule() {
  return [
    e('A9', 'mon', '21:00', '22:00', 'full'),
    e('A9', 'wed', '19:00', '20:00', 'A'),
    e('A9', 'fri', '19:00', '20:00', 'A'),
    e('A7', 'mon', '19:00', '20:00', 'A'),
    e('A7', 'tue', '19:00', '20:00', 'A'),
    e('A7', 'thu', '19:00', '20:00', 'A'),
    e('T3', 'tue', '17:00', '18:00', 'B'),
    e('M5', 'mon', '16:00', '17:00', 'A'),
    e('M5', 'fri', '17:00', '18:00', 'A'),
    e('SEN', 'tue', '21:00', '22:00', 'full'),
    e('SEN', 'thu', '20:00', '21:00', 'B'),
  ];
}

describe('validate', () => {
  test('a correct schedule gives no errors and no warnings', () => {
    const s = mkState({});
    expect(validate(s, goodSchedule())).toEqual([]);
  });

  test('uses state.schedule if no schedule is given', () => {
    const s = mkState({ schedule: goodSchedule() });
    expect(validate(s)).toEqual([]);
  });

  test('clash on the same half court is an error', () => {
    const s = mkState({});
    const sch = [...goodSchedule(), e('SEN', 'mon', '19:30', '20:30', 'A')];
    const v = errors(validate(s, sch));
    expect(codes(v)).toContain('overlap');
    expect(v.find((x) => x.code === 'overlap').message).toMatch(/krock/i);
  });

  test('full court clashes with a session on a half court', () => {
    const s = mkState({});
    const sch = [...goodSchedule(), e('SEN', 'mon', '21:30', '22:00', 'B')];
    expect(codes(errors(validate(s, sch)))).toContain('overlap');
  });

  test('different halves at the same time is ok', () => {
    const s = mkState({});
    const sch = [...goodSchedule(), e('SEN', 'mon', '19:00', '20:00', 'B')];
    expect(errors(validate(s, sch))).toEqual([]);
  });

  test('clash with a locked booking is an error', () => {
    const s = mkState({
      lockedBookings: [{ id: 'match', hall: 'sundis', day: 'wed', from: '19:00', to: '22:00', half: 'full', label: 'Matchtid', kind: 'match' }],
    });
    const v = errors(validate(s, goodSchedule()));
    expect(codes(v)).toEqual(['overlap']);
    expect(v[0].message).toMatch(/Matchtid/);
  });

  test('outside hall hours is an error', () => {
    const s = mkState({});
    const sch = [...goodSchedule(), e('SEN', 'sun', '21:30', '22:30', 'A')];
    expect(codes(errors(validate(s, sch)))).toContain('outside-hall-hours');
  });

  test('more than one session per day is an error', () => {
    const s = mkState({});
    const sch = [...goodSchedule(), e('A9', 'wed', '21:00', '22:00', 'B')];
    const v = errors(validate(s, sch));
    expect(codes(v)).toContain('max-per-day');
    expect(v.find((x) => x.code === 'max-per-day').teamId).toBe('A9');
  });

  test('unknown team is an error', () => {
    const s = mkState({});
    const sch = [...goodSchedule(), e('X', 'sun', '19:00', '20:00', 'B')];
    expect(codes(errors(validate(s, sch)))).toContain('unknown-team');
  });

  test('session without team (open activity) is ok', () => {
    const s = mkState({});
    const sch = [...goodSchedule(), { id: 'o', hall: 'sundis', day: 'sun', from: '19:00', to: '20:00', half: 'B', teamId: null, kind: 'open', label: 'Öppen hall', locked: false }];
    expect(validate(s, sch)).toEqual([]);
  });

  test('weekend rule: team with <= 2 trainings on a weekend before 19 gives a warning', () => {
    const s = mkState({});
    const sch = goodSchedule().map((x) => (x.teamId === 'SEN' && x.day === 'thu' ? { ...x, day: 'sun', from: '17:00', to: '18:00' } : x));
    const v = validate(s, sch);
    expect(errors(v)).toEqual([]);
    expect(codes(v)).toContain('weekend');
    expect(v.find((x) => x.code === 'weekend').severity).toBe('warning');
  });

  test('Sunday evening also breaks the weekend rule for a team with 2 trainings', () => {
    const s = mkState({});
    const sch = goodSchedule().map((x) => (x.teamId === 'SEN' && x.day === 'thu' ? { ...x, day: 'sun', from: '19:00', to: '20:00' } : x));
    const v = validate(s, sch).find((x) => x.code === 'weekend');
    expect(v.message).toContain('ska inte ha helgtider');
  });

  test('Sunday evening is fine for a team with 3 trainings', () => {
    const s = mkState({});
    const sch = goodSchedule().map((x) => (x.teamId === 'A9' && x.day === 'wed' ? { ...x, day: 'sun' } : x));
    expect(codes(validate(s, sch))).not.toContain('weekend');
  });

  test('grades 4–6: two sessions 16–17 give a warning, one is fine', () => {
    const s = mkState({});
    const two = goodSchedule().map((x) => (x.teamId === 'M5' && x.day === 'fri' ? { ...x, from: '16:00', to: '17:00' } : x));
    const v = validate(s, two).filter((x) => x.code === 'early-limit');
    expect(v).toHaveLength(1);
    expect(v[0]).toMatchObject({ severity: 'warning', teamId: 'M5' });
    expect(v[0].message).toContain('16–17');
    const partly = goodSchedule().map((x) => (x.teamId === 'M5' && x.day === 'fri' ? { ...x, from: '16:30', to: '17:30' } : x));
    expect(codes(validate(s, partly))).toContain('early-limit');
    expect(codes(validate(s, goodSchedule()))).not.toContain('early-limit');
  });

  test('grade 7: two sessions before 18 give a warning, one is fine', () => {
    const s = mkState({});
    const one = goodSchedule().map((x) => (x.teamId === 'A7' && x.day === 'thu' ? { ...x, from: '17:00', to: '18:00' } : x));
    expect(codes(validate(s, one))).not.toContain('early-limit');
    const two = one.map((x) => (x.teamId === 'A7' && x.day === 'tue' ? { ...x, from: '16:00', to: '17:00' } : x));
    const v = validate(s, two).filter((x) => x.code === 'early-limit');
    expect(v).toHaveLength(1);
    expect(v[0].message).toBe('P13 har 2 pass före 18 (högst 1)');
  });

  describe('very large groups (preschool class–grade 2) moved by hand to Sundis', () => {
    const big = (squadSize) => {
      const s = mkState({});
      s.teams.push({ id: 'F1', name: 'F19', gender: 'F', birthYears: [2019], squadSize });
      return s;
    };
    const check = (squadSize, ...args) => validate(big(squadSize), [...goodSchedule(), e('F1', ...args)]);

    test('more than 20 players: a half court on a weekday before 19 gives no warning', () => {
      expect(check(21, 'tue', '18:00', '19:00', 'A')).toEqual([]);
    });

    test('20 players or an unknown squad: warning that says what is needed', () => {
      for (const n of [20, null]) {
        const v = check(n, 'tue', '18:00', '19:00', 'A');
        expect(codes(v)).toEqual(['wrong-hall']);
        expect(v[0].message).toContain('fler än 20 spelare');
      }
    });

    test('after 19, weekends and full court give a warning', () => {
      expect(codes(check(30, 'wed', '20:00', '21:00', 'A'))).toEqual(['outside-window']);
      expect(codes(check(30, 'sat', '10:00', '11:00', 'A'))).toContain('weekend');
      expect(codes(check(30, 'wed', '17:00', '18:00', 'full'))).toEqual(['full-court']);
    });
  });

  describe('two sessions back to back on the same day count as one training', () => {
    const without = (id, day) => goodSchedule().filter((x) => !(x.teamId === id && x.day === day));

    test('30 min half court followed by 60 min full court gives no warnings', () => {
      const s = mkState({});
      const sch = [...without('A9', 'mon'), e('A9', 'mon', '20:30', '21:00', 'A'), e('A9', 'mon', '21:00', '22:00', 'full')];
      expect(validate(s, sch)).toEqual([]);
    });

    test('also when the second part starts on a half hour, or one part is extra time', () => {
      const s = mkState({});
      const sch = [...without('A9', 'mon'), e('A9', 'mon', '20:00', '20:30', 'A'), e('A9', 'mon', '20:30', '21:30', 'full', { kind: 'extra' })];
      expect(validate(s, sch)).toEqual([]);
    });

    test('also when the group has no 90-minute sessions', () => {
      const s = mkState({});
      const sch = [...goodSchedule(), e('A7', 'thu', '18:30', '19:00', 'A')];
      expect(validate(s, sch)).toEqual([]);
    });

    test('both halves at the same time are one training on the full court', () => {
      const s = mkState({});
      s.teams.find((t) => t.id === 'A7').squadSize = 14;
      const sch = goodSchedule().filter((x) => !(x.teamId === 'M5' && x.day === 'mon'));
      sch.push(e('M5', 'mon', '17:00', '18:00', 'A'), e('A7', 'thu', '19:00', '20:00', 'B', { kind: 'extra' }));
      expect(validate(s, sch)).toEqual([]);
      expect(teamReport(s, sch).find((r) => r.teamId === 'A7')).toMatchObject({ policySessions: 3, extraSessions: 1, fullCourt: true });
    });

    test('a gap between the sessions, or different halls, is still an error', () => {
      const s = mkState({});
      expect(codes(validate(s, [...goodSchedule(), e('A9', 'wed', '20:30', '21:30', 'A')]))).toContain('max-per-day');
      expect(codes(validate(s, [...goodSchedule(), e('A7', 'thu', '18:00', '19:00', 'full', { hall: 'sunderbyskolan', kind: 'extra' })]))).toContain('max-per-day');
    });

    test('two policy parts are one policy session, so a missing session still shows', () => {
      const s = mkState({});
      const sch = [...without('A7', 'tue'), e('A7', 'thu', '20:00', '20:30', 'A')];
      expect(codes(validate(s, sch))).toContain('too-few-sessions');
      expect(teamReport(s, sch).find((r) => r.teamId === 'A7')).toMatchObject({ policySessions: 2, status: 'missing' });
    });

    test('two parts 16–17 count once towards the early limit', () => {
      const s = mkState({});
      const sch = [...without('M5', 'mon'), e('M5', 'mon', '16:00', '16:30', 'A'), e('M5', 'mon', '16:30', '17:30', 'A')];
      expect(codes(validate(s, sch))).not.toContain('early-limit');
      expect(validate(s, sch)).toEqual([]);
    });
  });

  test('outside the group time windows gives a warning (grade 3 on Wednesday)', () => {
    const s = mkState({});
    const sch = goodSchedule().map((x) => (x.teamId === 'T3' ? { ...x, day: 'wed' } : x));
    const v = validate(s, sch);
    expect(codes(v)).toContain('outside-window');
    expect(v.find((x) => x.code === 'outside-window').teamId).toBe('T3');
  });

  test('middle school: two sessions on Monday give a warning about the Mon/Tue + Friday distribution', () => {
    const s = mkState({});
    const sch = goodSchedule().map((x) => (x.teamId === 'M5' && x.day === 'fri' ? { ...x, day: 'tue' } : x));
    expect(codes(validate(s, sch))).toContain('session-windows');
  });

  test('consecutive days: team with 2 trainings', () => {
    const s = mkState({});
    const sch = goodSchedule().map((x) => (x.teamId === 'SEN' && x.day === 'thu' ? { ...x, day: 'wed', half: 'B', from: '20:00', to: '21:00' } : x));
    expect(codes(validate(s, sch))).toContain('consecutive-days');
  });

  test('consecutive days: team with 3 trainings may have two but not three in a row (Sun to Mon counts)', () => {
    const s = mkState({});
    const two = goodSchedule().map((x) => (x.teamId === 'A7' && x.day === 'thu' ? { ...x, day: 'fri', half: 'B' } : x));
    expect(codes(validate(s, two))).not.toContain('consecutive-days');
    const three = goodSchedule().map((x) => (x.teamId === 'A7' && x.day === 'thu' ? { ...x, day: 'sun', half: 'B' } : x));
    expect(codes(validate(s, three))).toContain('consecutive-days');
  });

  test('too few policy sessions gives a warning', () => {
    const s = mkState({});
    const sch = goodSchedule().filter((x) => !(x.teamId === 'A7' && x.day === 'thu'));
    const v = validate(s, sch);
    const w = v.find((x) => x.code === 'too-few-sessions');
    expect(w).toMatchObject({ teamId: 'A7', severity: 'warning' });
    expect(w.message).toMatch(/2 av 3/);
  });

  test('full court without entitlement (small squad) gives a warning', () => {
    const s = mkState({});
    const sch = goodSchedule().map((x) => (x.teamId === 'A7' && x.day === 'thu' ? { ...x, half: 'full' } : x));
    expect(codes(validate(s, sch))).toContain('full-court');
  });

  test('policy session in Sunderbyskolan for grade 3 gives a warning, extra time there does not', () => {
    const s = mkState({});
    const t3 = (kind) =>
      goodSchedule().map((x) => (x.teamId === 'T3' ? { ...x, hall: 'sunderbyskolan', half: 'full', day: 'mon', kind } : x));
    expect(codes(validate(s, t3('policy')))).toContain('wrong-hall');
    const withExtra = [...goodSchedule(), { ...e('T3', 'thu', '16:00', '17:00', 'full'), hall: 'sunderbyskolan', kind: 'extra' }];
    expect(validate(s, withExtra)).toEqual([]);
  });

  test('half A/B in a hall without halves is an error', () => {
    const s = mkState({});
    const sch = [...goodSchedule(), { ...e('T3', 'mon', '16:00', '17:00', 'A'), hall: 'sunderbyskolan', kind: 'extra' }];
    expect(codes(errors(validate(s, sch)))).toContain('invalid-half');
  });

  test('all messages are in Swedish and have severity', () => {
    const s = mkState({});
    const sch = [...goodSchedule(), e('A9', 'wed', '19:30', '20:30', 'A'), e('X', 'sun', '23:00', '23:30')];
    for (const v of validate(s, sch)) {
      expect(['error', 'warning']).toContain(v.severity);
      expect(typeof v.message).toBe('string');
      expect(v.message.length).toBeGreaterThan(5);
    }
  });
});

describe('teamReport', () => {
  test('status ok, missing and extra', () => {
    const s = mkState({});
    const sch = [
      ...goodSchedule().filter((x) => !(x.teamId === 'A7' && x.day === 'thu')),
      e('T3', 'fri', '16:00', '17:00', 'B', { kind: 'extra' }),
    ].map((x) => (x.teamId === 'A9' && x.day === 'wed' ? { ...x, to: '20:30' } : x));
    const rep = teamReport(s, sch);
    const r = (id) => rep.find((x) => x.teamId === id);
    expect(rep).toHaveLength(5);
    expect(r('M5')).toMatchObject({ groupId: 'ak4-6', required: 2, policySessions: 2, extraSessions: 0, fullCourt: false, status: 'ok' });
    expect(r('A7')).toMatchObject({ groupId: 'ak7', required: 3, policySessions: 2, status: 'missing' });
    expect(r('A7').message).toMatch(/[Ss]aknar 1/);
    expect(r('T3')).toMatchObject({ required: 1, policySessions: 1, extraSessions: 1, status: 'extra' });
    expect(r('A9')).toMatchObject({ fullCourt: true, status: 'extra', longSessions: 1 });
    expect(r('SEN')).toMatchObject({ groupId: 'senior', required: 2, fullCourt: true, status: 'ok' });
  });

  test('waived sessions are deducted', () => {
    const s = mkState({});
    s.teams.find((t) => t.id === 'A7').declinedSessions = 1;
    const sch = goodSchedule().filter((x) => !(x.teamId === 'A7' && x.day === 'thu'));
    expect(teamReport(s, sch).find((x) => x.teamId === 'A7')).toMatchObject({ required: 2, status: 'ok' });
  });

  test('team without group is reported without throwing', () => {
    const s = mkState({});
    s.teams.push({ id: 'Q', name: 'Q', gender: 'X', birthYears: [], squadSize: null });
    const r = teamReport(s, []).find((x) => x.teamId === 'Q');
    expect(r.groupId).toBeNull();
    expect(r.status).toBe('missing');
  });
});
