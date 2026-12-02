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

// Ett giltigt schema för A9 (3 pass, 1 helplan), A7 (3), T3 (1), M5 (2), SEN (2).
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
  test('ett korrekt schema ger inga fel och inga varningar', () => {
    const s = mkState({});
    expect(validate(s, goodSchedule())).toEqual([]);
  });

  test('använder state.schedule om inget schema anges', () => {
    const s = mkState({ schedule: goodSchedule() });
    expect(validate(s)).toEqual([]);
  });

  test('krock på samma halvplan är ett fel', () => {
    const s = mkState({});
    const sch = [...goodSchedule(), e('SEN', 'mon', '19:30', '20:30', 'A')];
    const v = errors(validate(s, sch));
    expect(codes(v)).toContain('overlap');
    expect(v.find((x) => x.code === 'overlap').message).toMatch(/krock/i);
  });

  test('helplan krockar med pass på halvplan', () => {
    const s = mkState({});
    const sch = [...goodSchedule(), e('SEN', 'mon', '21:30', '22:00', 'B')];
    expect(codes(errors(validate(s, sch)))).toContain('overlap');
  });

  test('olika halvor samtidigt är ok', () => {
    const s = mkState({});
    const sch = [...goodSchedule(), e('SEN', 'mon', '19:00', '20:00', 'B')];
    expect(errors(validate(s, sch))).toEqual([]);
  });

  test('krock med låst bokning är ett fel', () => {
    const s = mkState({
      lockedBookings: [{ id: 'match', hall: 'sundis', day: 'wed', from: '19:00', to: '22:00', half: 'full', label: 'Matchtid', kind: 'match' }],
    });
    const v = errors(validate(s, goodSchedule()));
    expect(codes(v)).toEqual(['overlap']);
    expect(v[0].message).toMatch(/Matchtid/);
  });

  test('utanför hallens tider är ett fel', () => {
    const s = mkState({});
    const sch = [...goodSchedule(), e('SEN', 'sun', '21:30', '22:30', 'A')];
    expect(codes(errors(validate(s, sch)))).toContain('outside-hall-hours');
  });

  test('mer än ett pass per dag är ett fel', () => {
    const s = mkState({});
    const sch = [...goodSchedule(), e('A9', 'wed', '20:00', '21:00', 'B')];
    const v = errors(validate(s, sch));
    expect(codes(v)).toContain('max-per-day');
    expect(v.find((x) => x.code === 'max-per-day').teamId).toBe('A9');
  });

  test('okänt lag är ett fel', () => {
    const s = mkState({});
    const sch = [...goodSchedule(), e('X', 'sun', '19:00', '20:00', 'B')];
    expect(codes(errors(validate(s, sch)))).toContain('unknown-team');
  });

  test('pass utan lag (öppen verksamhet) är ok', () => {
    const s = mkState({});
    const sch = [...goodSchedule(), { id: 'o', hall: 'sundis', day: 'sun', from: '19:00', to: '20:00', half: 'B', teamId: null, kind: 'open', label: 'Öppen hall', locked: false }];
    expect(validate(s, sch)).toEqual([]);
  });

  test('helgregeln: lag med ≤ 2 träningar på helg före 19 ger varning', () => {
    const s = mkState({});
    const sch = goodSchedule().map((x) => (x.teamId === 'SEN' && x.day === 'thu' ? { ...x, day: 'sun', from: '17:00', to: '18:00' } : x));
    const v = validate(s, sch);
    expect(errors(v)).toEqual([]);
    expect(codes(v)).toContain('weekend');
    expect(v.find((x) => x.code === 'weekend').severity).toBe('warning');
  });

  test('söndag kväll efter 19 bryter inte helgregeln', () => {
    const s = mkState({});
    const sch = goodSchedule().map((x) => (x.teamId === 'SEN' && x.day === 'thu' ? { ...x, day: 'sun', from: '19:00', to: '20:00' } : x));
    expect(codes(validate(s, sch))).not.toContain('weekend');
  });

  test('utanför gruppens tidsfönster ger varning (åk 3 på onsdag)', () => {
    const s = mkState({});
    const sch = goodSchedule().map((x) => (x.teamId === 'T3' ? { ...x, day: 'wed' } : x));
    const v = validate(s, sch);
    expect(codes(v)).toContain('outside-window');
    expect(v.find((x) => x.code === 'outside-window').teamId).toBe('T3');
  });

  test('mellanstadiet: två pass måndag ger varning om fördelning mån/tis + fredag', () => {
    const s = mkState({});
    const sch = goodSchedule().map((x) => (x.teamId === 'M5' && x.day === 'fri' ? { ...x, day: 'tue' } : x));
    expect(codes(validate(s, sch))).toContain('session-windows');
  });

  test('dagar i rad: lag med 2 träningar', () => {
    const s = mkState({});
    const sch = goodSchedule().map((x) => (x.teamId === 'SEN' && x.day === 'thu' ? { ...x, day: 'wed', half: 'B', from: '20:00', to: '21:00' } : x));
    expect(codes(validate(s, sch))).toContain('consecutive-days');
  });

  test('dagar i rad: lag med 3 träningar får ha två men inte tre i rad (sön→mån räknas)', () => {
    const s = mkState({});
    const two = goodSchedule().map((x) => (x.teamId === 'A7' && x.day === 'thu' ? { ...x, day: 'fri', half: 'B' } : x));
    expect(codes(validate(s, two))).not.toContain('consecutive-days');
    const three = goodSchedule().map((x) => (x.teamId === 'A7' && x.day === 'thu' ? { ...x, day: 'sun', half: 'B' } : x));
    expect(codes(validate(s, three))).toContain('consecutive-days');
  });

  test('för få policypass ger varning', () => {
    const s = mkState({});
    const sch = goodSchedule().filter((x) => !(x.teamId === 'A7' && x.day === 'thu'));
    const v = validate(s, sch);
    const w = v.find((x) => x.code === 'too-few-sessions');
    expect(w).toMatchObject({ teamId: 'A7', severity: 'warning' });
    expect(w.message).toMatch(/2 av 3/);
  });

  test('helplan utan rätt (liten trupp) ger varning', () => {
    const s = mkState({});
    const sch = goodSchedule().map((x) => (x.teamId === 'A7' && x.day === 'thu' ? { ...x, half: 'full' } : x));
    expect(codes(validate(s, sch))).toContain('full-court');
  });

  test('policypass i Sunderbyskolan för åk 3 ger varning, extratid där gör det inte', () => {
    const s = mkState({});
    const t3 = (kind) =>
      goodSchedule().map((x) => (x.teamId === 'T3' ? { ...x, hall: 'sunderbyskolan', half: 'full', day: 'mon', kind } : x));
    expect(codes(validate(s, t3('policy')))).toContain('wrong-hall');
    const withExtra = [...goodSchedule(), { ...e('T3', 'thu', '16:00', '17:00', 'full'), hall: 'sunderbyskolan', kind: 'extra' }];
    expect(validate(s, withExtra)).toEqual([]);
  });

  test('halva A/B i hall utan halvor är ett fel', () => {
    const s = mkState({});
    const sch = [...goodSchedule(), { ...e('T3', 'mon', '16:00', '17:00', 'A'), hall: 'sunderbyskolan', kind: 'extra' }];
    expect(codes(errors(validate(s, sch)))).toContain('invalid-half');
  });

  test('alla meddelanden är på svenska och har severity', () => {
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
  test('status ok, missing och extra', () => {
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

  test('avstådda tider räknas av', () => {
    const s = mkState({});
    s.teams.find((t) => t.id === 'A7').declinedSessions = 1;
    const sch = goodSchedule().filter((x) => !(x.teamId === 'A7' && x.day === 'thu'));
    expect(teamReport(s, sch).find((x) => x.teamId === 'A7')).toMatchObject({ required: 2, status: 'ok' });
  });

  test('lag utan grupp rapporteras utan att kasta', () => {
    const s = mkState({});
    s.teams.push({ id: 'Q', name: 'Q', gender: 'X', birthYears: [], squadSize: null });
    const r = teamReport(s, []).find((x) => x.teamId === 'Q');
    expect(r.groupId).toBeNull();
    expect(r.status).toBe('missing');
  });
});
