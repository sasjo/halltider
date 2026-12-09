import { describe, test, expect, beforeAll } from 'vitest';
import policy from '../policy/policy.json';
import seedData from '../data/sasong-2026-2027.json';
import { normalizeState, createEmptyState, parseTime, groupOf } from '../src/core/model.js';
import { generate, generateVariants, scoreSchedule } from '../src/core/generator.js';
import { SW } from '../src/core/blocks.js';
import { validate, teamReport } from '../src/core/validate.js';
import { mulberry32 } from '../src/core/rng.js';

// ---------- helpers ----------

const ALL_DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

function sundis(avail) {
  return { id: 'sundis', name: 'Sundis', halves: 2, slotMinutes: 30, availability: avail };
}
function schoolHall(avail) {
  return { id: 'sunderbyskolan', name: 'Sunderbyskolan', halves: 1, slotMinutes: 30, availability: avail };
}
const every = (days, from, to) => days.map((day) => ({ day, from, to }));

/** Team in the given grade for the season 2026/27. */
function team(id, grade, extra = {}) {
  return { id, name: id, gender: 'F', birthYears: [2020 - grade], squadSize: null, ...extra };
}
function senior(id, extra = {}) {
  return { id, name: id, gender: 'F', birthYears: [], group: 'senior', squadSize: null, ...extra };
}

function mkState(o) {
  const s = createEmptyState(policy);
  s.season = '2026/2027';
  s.seasonStartYear = 2026;
  Object.assign(s, o);
  return normalizeState(s);
}

const teamEntries = (schedule, id) => schedule.filter((e) => e.teamId === id);
const policyEntries = (schedule, id) => teamEntries(schedule, id).filter((e) => e.kind === 'policy');
const mins = (e) => parseTime(e.to) - parseTime(e.from);

function loadSeedState() {
  return normalizeState(structuredClone(seedData));
}

// ---------- randomness ----------

describe('rng', () => {
  test('mulberry32 is deterministic and gives numbers in [0, 1)', () => {
    const a = mulberry32(7);
    const b = mulberry32(7);
    for (let i = 0; i < 100; i++) {
      const x = a();
      expect(x).toBe(b());
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
    }
  });
});

// ---------- same grade: girls and boys take turns picking first ----------

describe('same-grade girls and boys teams take turns picking first', () => {
  // One free grade-3 slot (Friday 17-18, one court) and two grade-3 teams: only one gets it.
  function contest(seasonStartYear) {
    return mkState({
      seasonStartYear,
      season: `${seasonStartYear}/${seasonStartYear + 1}`,
      halls: [{ id: 'sundis', name: 'Sundis', halves: 1, slotMinutes: 30, availability: every(['fri'], '17:00', '18:00') }],
      teams: [
        { id: 'F', name: 'F', gender: 'F', birthYears: [seasonStartYear - 9], squadSize: null },
        { id: 'P', name: 'P', gender: 'P', birthYears: [seasonStartYear - 9], squadSize: null },
      ],
      lockedBookings: [],
      openActivities: [],
      schedule: [],
    });
  }
  const winner = (state, seed) => generate(state, { seed }).schedule.find((e) => e.kind === 'policy')?.teamId;

  test('odd start year (2027): the girls team gets the slot for every seed', () => {
    const s = contest(2027);
    for (let seed = 1; seed <= 20; seed++) expect(winner(s, seed)).toBe('F');
  });
  test('even start year (2028): the boys team gets the slot for every seed', () => {
    const s = contest(2028);
    for (let seed = 1; seed <= 20; seed++) expect(winner(s, seed)).toBe('P');
  });
});

// ---------- seed data 2026/27 ----------

describe('seed data 2026/27', () => {
  let state;
  let variants;
  let best;
  let ms;
  beforeAll(() => {
    state = loadSeedState();
    const t0 = performance.now();
    variants = generateVariants(state, { count: 10 });
    ms = performance.now() - t0;
    best = variants[0];
  });

  test('the same seed gives an identical result', () => {
    const a = generate(state, { seed: 123 });
    const b = generate(state, { seed: 123 });
    expect(a).toEqual(b);
  });

  test('different seeds can give different schedules', () => {
    const sigs = new Set();
    for (let seed = 1; seed <= 10; seed++) {
      sigs.add(JSON.stringify(generate(state, { seed }).schedule.map((e) => [e.teamId, e.day, e.from, e.half])));
    }
    expect(sigs.size).toBeGreaterThan(1);
  });

  test('generateVariants: 10 variants under ~2 s, sorted by score', () => {
    expect(variants).toHaveLength(10);
    // Shared CI runners are 2-3x slower than a laptop, so allow more time there.
    expect(ms).toBeLessThan(process.env.CI ? 6000 : 2000);
    for (let i = 1; i < variants.length; i++) {
      expect(variants[i - 1].score).toBeGreaterThanOrEqual(variants[i].score);
    }
    // the variant can be recreated from its seed
    expect(generate(state, { seed: best.seed })).toEqual(best);
  });

  test('validate gives no errors (clashes, hall hours, max 1 session/day) for any variant', () => {
    for (const v of variants) {
      const errors = validate(state, v.schedule).filter((x) => x.severity === 'error');
      expect(errors).toEqual([]);
    }
    for (let seed = 1; seed <= 30; seed++) {
      const r = generate(state, { seed });
      expect(validate(state, r.schedule).filter((x) => x.severity === 'error')).toEqual([]);
    }
  });

  test('every team gets its policy sessions in the best variant', () => {
    const missing = best.report.filter((r) => r.status === 'missing');
    expect(missing).toEqual([]);
    expect(best.unplaced).toEqual([]);
  });

  test('most seeds give all policy sessions (repair works)', () => {
    let ok = 0;
    for (let seed = 1; seed <= 20; seed++) {
      if (generate(state, { seed }).report.every((r) => r.status !== 'missing')) ok++;
    }
    expect(ok).toBeGreaterThanOrEqual(18);
  });

  test('locked bookings are respected (Friday 19–22 match time)', () => {
    for (const e of best.schedule) {
      if (e.hall === 'sundis' && e.day === 'fri') expect(parseTime(e.to)).toBeLessThanOrEqual(parseTime('19:00'));
      if (e.hall === 'sundis') expect(e.day).not.toBe('sat');
    }
  });

  test('preschool class to grade 2 trains once in Sunderbyskolan on a weekday', () => {
    for (const id of ['F20', 'P20', 'F19', 'P19', 'F18', 'P18']) {
      const es = teamEntries(best.schedule, id);
      expect(es).toHaveLength(1);
      expect(es[0].hall).toBe('sunderbyskolan');
      expect(es[0].half).toBe('full');
      expect(['mon', 'tue', 'wed', 'thu', 'fri']).toContain(es[0].day);
      expect(mins(es[0])).toBe(60);
    }
  });

  test('grade 3 only Monday, Tuesday or Friday 17–18, half court', () => {
    for (const id of ['F17', 'P17']) {
      const es = policyEntries(best.schedule, id);
      expect(es).toHaveLength(1);
      const e = es[0];
      expect(['A', 'B']).toContain(e.half);
      expect([`mon 17:00 18:00`, `tue 17:00 18:00`, `fri 17:00 18:00`]).toContain(`${e.day} ${e.from} ${e.to}`);
    }
  });

  test('middle school: one slot Mon/Tue and one Friday, both before 19', () => {
    for (const id of ['F16', 'F15', 'F14', 'P15/16', 'P14']) {
      const es = policyEntries(best.schedule, id);
      expect(es).toHaveLength(2);
      const days = es.map((e) => e.day).sort();
      expect(days.filter((d) => d === 'fri')).toHaveLength(1);
      expect(days.filter((d) => d === 'mon' || d === 'tue')).toHaveLength(1);
      for (const e of es) {
        expect(parseTime(e.to)).toBeLessThanOrEqual(parseTime('19:00'));
        expect(['A', 'B']).toContain(e.half);
      }
    }
  });

  test('all teams entitled to full court get a full-court session 20–22 on a weekday/Sunday evening', () => {
    for (const id of ['F11/12', 'P11/12', 'F10', 'P09/10', 'Damlaget']) {
      const full = teamEntries(best.schedule, id).filter((e) => e.half === 'full' && e.hall === 'sundis');
      expect(full.length).toBeGreaterThanOrEqual(1);
      expect(parseTime(full[0].from)).toBeGreaterThanOrEqual(parseTime('20:00'));
    }
  });

  test('open activities on Sunday evening stay at their time', () => {
    const open = best.schedule.filter((e) => e.kind === 'open');
    expect(open.map((e) => `${e.day} ${e.from}-${e.to} ${e.half}`).sort()).toEqual([
      'sun 19:00-20:30 B',
      'sun 20:30-22:00 full',
    ]);
  });

  test('upper level: the youngest (grade 7) are moved to before 19 first', () => {
    const before19 = (id) =>
      policyEntries(best.schedule, id).filter((e) => parseTime(e.from) < parseTime('19:00')).length;
    const ak7 = before19('F13') + before19('P13');
    const older = ['F11/12', 'P11/12', 'F10', 'P09/10', 'Damlaget'].reduce((n, id) => n + before19(id), 0);
    expect(ak7).toBeGreaterThan(older);
  });

  test('teamReport covers all teams', () => {
    expect(best.report.map((r) => r.teamId).sort()).toEqual(state.teams.map((t) => t.id).sort());
  });
});

// ---------- locked sessions ----------

describe('locked sessions', () => {
  test('a locked team session is kept untouched and counts towards the policy', () => {
    const locked = {
      id: 'lock1', hall: 'sundis', day: 'thu', from: '16:00', to: '17:00', half: 'B',
      teamId: 'A7', kind: 'policy', locked: true, manual: true, label: 'Låst',
    };
    const s = mkState({
      halls: [sundis(every(['mon', 'tue', 'thu'], '16:00', '22:00'))],
      teams: [team('A7', 7)],
      schedule: [locked, { id: 'unlocked', hall: 'sundis', day: 'mon', from: '19:00', to: '20:00', half: 'A', teamId: 'A7', kind: 'policy', locked: false }],
    });
    const r = generate(s, { seed: 1 });
    expect(r.schedule).toContainEqual(locked);
    expect(r.schedule.find((e) => e.id === 'unlocked')).toBeUndefined();
    expect(policyEntries(r.schedule, 'A7')).toHaveLength(3);
    expect(teamEntries(r.schedule, 'A7').filter((e) => e.day === 'thu')).toHaveLength(1);
  });

  test('locked bookings block both halves at half full', () => {
    const s = mkState({
      halls: [sundis(every(['mon', 'tue'], '19:00', '21:00'))],
      lockedBookings: [{ id: 'm', hall: 'sundis', day: 'mon', from: '19:00', to: '21:00', half: 'full', label: 'Match', kind: 'match' }],
      teams: [team('A7', 7), team('B7', 7, { gender: 'P' })],
    });
    const r = generate(s, { seed: 3 });
    expect(r.schedule.filter((e) => e.day === 'mon')).toEqual([]);
    expect(validate(s, r.schedule).filter((v) => v.severity === 'error')).toEqual([]);
  });
});

// ---------- time windows and rules ----------

describe('time windows and hard rules', () => {
  test('weekend rule: team with <= 2 trainings gets nothing Sat/Sun, not even Sunday evening', () => {
    const s = mkState({
      halls: [sundis(every(ALL_DAYS, '09:00', '22:00'))],
      teams: [senior('S2', { sessions: 2 }), senior('S2b', { sessions: 2, gender: 'P' })],
    });
    for (let seed = 1; seed <= 20; seed++) {
      const r = generate(s, { seed });
      expect(r.schedule.filter((x) => x.teamId && ['sat', 'sun'].includes(x.day))).toEqual([]);
    }
  });

  test('weekend rule: a senior team with 2 trainings does not get Sunday evening even when it is the only time left', () => {
    const s = mkState({
      halls: [sundis([{ day: 'thu', from: '19:00', to: '20:00' }, { day: 'sun', from: '19:00', to: '22:00' }])],
      teams: [senior('S2', { sessions: 2 })],
    });
    const r = generate(s, { seed: 1 });
    expect(policyEntries(r.schedule, 'S2').map((e) => e.day)).toEqual(['thu']);
    expect(r.unplaced.map((u) => u.teamId)).toEqual(['S2']);
  });

  test('a team with 3 trainings may have Sunday evening', () => {
    const s = mkState({
      halls: [sundis([{ day: 'thu', from: '19:00', to: '20:00' }, { day: 'tue', from: '19:00', to: '20:00' }, { day: 'sun', from: '19:00', to: '20:00' }])],
      teams: [senior('S3', { sessions: 3 })],
    });
    const r = generate(s, { seed: 1 });
    expect(policyEntries(r.schedule, 'S3').map((e) => e.day).sort()).toEqual(['sun', 'thu', 'tue']);
  });

  test('grades 4–6: at most one session 16–17', () => {
    // Friday only has 16–17 free, so Monday/Tuesday must be 17–19.
    const s = mkState({
      halls: [sundis(every(['mon', 'tue', 'fri'], '16:00', '19:00'))],
      lockedBookings: ['A', 'B'].map((half) => ({ id: `fri${half}`, hall: 'sundis', day: 'fri', from: '17:00', to: '19:00', half, label: 'Annan förening', kind: 'other' })),
      teams: [team('M5', 5), team('M6', 6, { gender: 'P' })],
    });
    for (let seed = 1; seed <= 20; seed++) {
      const r = generate(s, { seed });
      for (const id of ['M5', 'M6']) {
        const early = teamEntries(r.schedule, id).filter((e) => parseTime(e.from) < parseTime('17:00'));
        expect(early.length, `${id} seed ${seed}`).toBeLessThanOrEqual(1);
        expect(policyEntries(r.schedule, id)).toHaveLength(2);
      }
      expect(validate(s, r.schedule).map((v) => v.code)).not.toContain('early-limit');
    }
  });

  test('grade 8: one full court 21–22 for a squad of 12, and no 90-minute sessions', () => {
    const s = mkState({ halls: [sundis(every(['mon', 'tue', 'wed', 'thu', 'fri'], '16:00', '22:00'))], teams: [team('A8', 8, { squadSize: 12 })] });
    const r = generate(s, { seed: 1 });
    const es = policyEntries(r.schedule, 'A8');
    expect(es).toHaveLength(3);
    expect(es.filter((e) => e.half === 'full').map((e) => `${e.from}-${e.to}`)).toEqual(['21:00-22:00']);
    expect(teamEntries(r.schedule, 'A8').filter((e) => mins(e) > 60)).toEqual([]);
  });

  test('weekend rule: team with 2 trainings ends up with fewer rather than training on a weekend before 19', () => {
    const s = mkState({
      halls: [sundis([{ day: 'mon', from: '19:00', to: '20:00' }, { day: 'sun', from: '10:00', to: '18:00' }])],
      teams: [senior('S2', { sessions: 2 })],
    });
    const r = generate(s, { seed: 1 });
    expect(policyEntries(r.schedule, 'S2')).toHaveLength(1);
    expect(r.unplaced.map((u) => u.teamId)).toEqual(['S2']);
    expect(r.unplaced[0].reason).toMatch(/S2/);
  });

  test('max one session per team and day', () => {
    const s = mkState({
      halls: [sundis(every(['mon'], '16:00', '22:00'))],
      teams: [team('A9', 9)],
    });
    const r = generate(s, { seed: 1 });
    expect(teamEntries(r.schedule, 'A9')).toHaveLength(1);
    expect(r.report.find((x) => x.teamId === 'A9').status).toBe('missing');
  });

  test('grade 3 never ends up outside Mon/Tue/Fri 17–18 even if the hall is empty', () => {
    const s = mkState({
      halls: [sundis(every(ALL_DAYS, '08:00', '22:00'))],
      teams: [team('T3', 3, { declinesExtras: true })],
    });
    for (let seed = 1; seed <= 20; seed++) {
      const [e] = generate(s, { seed }).schedule;
      expect([`mon 17:00 18:00`, `tue 17:00 18:00`, `fri 17:00 18:00`]).toContain(`${e.day} ${e.from} ${e.to}`);
    }
  });

  test('start times are on the hall 30-minute grid', () => {
    const r = generate(loadSeedState(), { seed: 5 });
    for (const e of r.schedule) expect(parseTime(e.from) % 30).toBe(0);
  });

  test('grades 7–9: 18–19 is fine, but the generator fills after 19 first', () => {
    const s = mkState({ halls: [sundis(every(['mon', 'tue', 'thu'], '18:00', '20:00'))], teams: [team('A7', 7, { declinesExtras: true })] });
    for (let seed = 1; seed <= 10; seed++) {
      const r = generate(s, { seed });
      expect(policyEntries(r.schedule, 'A7').map((e) => e.from)).toEqual(['19:00', '19:00', '19:00']);
    }
    const tight = mkState({ ...s, halls: [sundis([...every(['mon', 'tue'], '18:00', '19:00'), { day: 'thu', from: '19:00', to: '20:00' }])] });
    const r = generate(tight, { seed: 1 });
    expect(policyEntries(r.schedule, 'A7')).toHaveLength(3);
    expect(validate(tight, r.schedule).map((v) => v.code)).not.toContain('outside-window');
  });

  test('grade 7: at most one session before 18, so an older team takes the other early time', () => {
    // Three evening sessions (Mon A/B, Tue A) for six sessions: three must be before 18.
    const s = mkState({
      halls: [sundis([...every(['mon', 'tue', 'thu', 'fri'], '16:00', '18:00'), ...every(['mon', 'tue'], '19:00', '20:00')])],
      lockedBookings: [{ id: 'tueB', hall: 'sundis', day: 'tue', from: '19:00', to: '20:00', half: 'B', label: 'X', kind: 'other' }],
      teams: [team('A9', 9, { declinesExtras: true }), team('A7', 7, { gender: 'P', declinesExtras: true })],
    });
    for (let seed = 1; seed <= 10; seed++) {
      const r = generate(s, { seed });
      for (const id of ['A9', 'A7']) expect(policyEntries(r.schedule, id), `${id} seed ${seed}`).toHaveLength(3);
      expect(policyEntries(r.schedule, 'A7').filter((e) => parseTime(e.from) < parseTime('18:00')).length, `seed ${seed}`).toBe(1);
      expect(validate(s, r.schedule).map((v) => v.code)).not.toContain('early-limit');
    }
  });

  test('the draw in Sundis picks late times before early ones within the allowed windows', () => {
    const s = mkState({
      halls: [sundis(every(['mon', 'tue', 'fri'], '16:00', '19:00'))],
      teams: [team('M5', 5, { declinesExtras: true }), team('T3', 3, { gender: 'P', declinesExtras: true })],
    });
    for (let seed = 1; seed <= 10; seed++) {
      const r = generate(s, { seed, improve: false });
      // Monday or Tuesday before 18, Friday before 19.
      expect(policyEntries(r.schedule, 'M5').map((e) => e.from).sort(), `seed ${seed}`).toEqual(['17:00', '18:00']);
      expect(policyEntries(r.schedule, 'T3').map((e) => e.from)).toEqual(['17:00']);
    }
  });

  test('upper level gets a time before 19 (Friday first) when the evening is full', () => {
    const s = mkState({
      halls: [sundis([...every(['mon', 'tue', 'fri'], '16:00', '19:00'), { day: 'thu', from: '19:00', to: '20:00' }])],
      teams: [team('A9', 9, { declinesExtras: true })],
    });
    const r = generate(s, { seed: 2 });
    const es = policyEntries(r.schedule, 'A9');
    expect(es).toHaveLength(3);
    const days = es.map((e) => e.day);
    expect(days).toContain('thu'); // after 19 first
    expect(days).toContain('fri'); // then Friday 16–19
    expect(days.filter((d) => d === 'mon' || d === 'tue')).toHaveLength(1);
  });
});

// ---------- full court ----------

describe('full court', () => {
  const halls = [sundis(every(['mon', 'tue', 'thu'], '16:00', '22:00'))];

  test('requires squadSize >= 12', () => {
    for (const [size, expected] of [[11, 0], [null, 0], [12, 1]]) {
      const s = mkState({ halls, teams: [team('A9', 9, { squadSize: size, declinesExtras: true })] });
      const r = generate(s, { seed: 1 });
      expect(teamEntries(r.schedule, 'A9').filter((e) => e.half === 'full')).toHaveLength(expected);
      expect(policyEntries(r.schedule, 'A9')).toHaveLength(3);
    }
  });

  test('21–22 is filled before 20–21, oldest team first', () => {
    const s = mkState({
      halls: [sundis(every(['mon', 'tue'], '19:00', '22:00'))],
      teams: [
        team('A9', 9, { squadSize: 14, declinesExtras: true }),
        senior('SEN', { squadSize: 14, declinesExtras: true }),
        team('B9', 9, { squadSize: 14, gender: 'P', declinesExtras: true }),
      ],
    });
    for (let seed = 1; seed <= 10; seed++) {
      const r = generate(s, { seed });
      const full = r.schedule.filter((e) => e.half === 'full');
      expect(full).toHaveLength(3);
      expect(full.filter((e) => e.from === '21:00')).toHaveLength(2);
      expect(full.filter((e) => e.from === '20:00')).toHaveLength(1);
      expect(full.find((e) => e.teamId === 'SEN').from).toBe('21:00');
    }
  });

  test('the full-court session counts as one of the policy sessions', () => {
    const s = mkState({ halls, teams: [team('A9', 9, { squadSize: 12, declinesExtras: true })] });
    const r = generate(s, { seed: 4 });
    const rep = r.report.find((x) => x.teamId === 'A9');
    expect(rep.policySessions).toBe(3);
    expect(rep.fullCourt).toBe(true);
    expect(rep.status).toBe('ok');
  });
});

// ---------- rounds ----------

describe('base allocation in rounds', () => {
  test('everyone gets their first slot before anyone gets a second, oldest first within the round', () => {
    // 4 half-court sessions in total (Mon and Tue 19–20, A/B)
    const s = mkState({
      halls: [sundis(every(['mon', 'tue'], '19:00', '20:00'))],
      teams: [team('A7', 7), team('A9', 9, { gender: 'P' }), senior('SEN', { sessions: 2 })],
    });
    for (let seed = 1; seed <= 10; seed++) {
      const r = generate(s, { seed });
      expect(policyEntries(r.schedule, 'SEN')).toHaveLength(2);
      expect(policyEntries(r.schedule, 'A9')).toHaveLength(1);
      expect(policyEntries(r.schedule, 'A7')).toHaveLength(1);
    }
  });

  test('when there are only two sessions they go to the two oldest', () => {
    const s = mkState({
      halls: [sundis(every(['mon'], '19:00', '20:00'))],
      teams: [team('A7', 7), team('A9', 9, { gender: 'P' }), senior('SEN', { sessions: 2 })],
    });
    const r = generate(s, { seed: 1 });
    expect(r.schedule.map((e) => e.teamId).sort()).toEqual(['A9', 'SEN']);
    const u = r.unplaced.map((x) => x.teamId);
    expect(u).toContain('A7');
    expect(r.report.find((x) => x.teamId === 'A7').status).toBe('missing');
  });
});

// ---------- Sunderbyskolan ----------

describe('Sunderbyskolan', () => {
  const halls = [
    sundis(every(['mon', 'tue', 'fri'], '16:00', '19:00')),
    schoolHall(every(['mon', 'tue', 'wed', 'thu', 'sun'], '16:00', '20:00')),
  ];

  test('preschool class–grade 2 gets one session on a weekday', () => {
    const s = mkState({ halls, teams: [team('K1', 1), team('K2', 2)] });
    const r = generate(s, { seed: 1 });
    for (const id of ['K1', 'K2']) {
      const es = teamEntries(r.schedule, id);
      expect(es).toHaveLength(1);
      expect(es[0].hall).toBe('sunderbyskolan');
      expect(es[0].kind).toBe('policy');
      expect(es[0].day).not.toBe('sun');
    }
  });

  test('the draw there fills the earliest times first, and the youngest get the earliest', () => {
    const s = mkState({
      halls: [sundis(every(['mon', 'tue', 'fri'], '16:00', '19:00')), schoolHall(every(['mon', 'tue'], '16:00', '19:00'))],
      teams: [team('K2', 2), team('K0', 0, { gender: 'P' }), team('K1', 1), team('K2b', 2, { gender: 'P' })],
    });
    for (let seed = 1; seed <= 10; seed++) {
      const r = generate(s, { seed });
      const at = (id) => teamEntries(r.schedule, id)[0].from;
      expect([at('K0'), at('K1')], `seed ${seed}`).toEqual(['16:00', '16:00']);
      expect([at('K2'), at('K2b')], `seed ${seed}`).toEqual(['17:00', '17:00']);
    }
  });

  test('extra time there only to teams that confirmed, does not count as a policy session', () => {
    const s = mkState({
      halls,
      teams: [team('T3', 3, { wantsSunderbyskolanExtra: true }), team('M5', 5), team('M4', 4, { wantsSunderbyskolanExtra: true, gender: 'P' })],
    });
    const r = generate(s, { seed: 1 });
    const extraIn = (id) => teamEntries(r.schedule, id).filter((e) => e.hall === 'sunderbyskolan');
    expect(extraIn('T3')).toHaveLength(1);
    expect(extraIn('T3')[0].kind).toBe('extra');
    expect(extraIn('M4')).toHaveLength(1);
    expect(extraIn('M5')).toHaveLength(0);
    const rep = r.report.find((x) => x.teamId === 'T3');
    expect(rep.policySessions).toBe(1);
    expect(rep.extraSessions).toBeGreaterThanOrEqual(1);
  });

  test('oldest first, as in Sundis, when Sunderbyskolan has only one extra slot left', () => {
    const s = mkState({
      halls: [sundis(every(['mon', 'tue', 'fri'], '16:00', '19:00')), schoolHall([{ day: 'thu', from: '16:00', to: '17:00' }])],
      teams: [team('T3', 3, { wantsSunderbyskolanExtra: true, gender: 'P' }), team('M4', 4, { wantsSunderbyskolanExtra: true }), team('M6', 6, { wantsSunderbyskolanExtra: true, gender: 'P' })],
    });
    for (let seed = 1; seed <= 10; seed++) {
      const extra = generate(s, { seed }).schedule.filter((e) => e.hall === 'sunderbyskolan');
      expect(extra.map((e) => e.teamId)).toEqual(['M6']);
    }
  });
});

// ---------- open activities ----------

describe('open activities', () => {
  test('placed at its time if it is free, otherwise unplaced', () => {
    const s = mkState({
      halls: [sundis(every(['sun'], '19:00', '22:00'))],
      lockedBookings: [{ id: 'm', hall: 'sundis', day: 'sun', from: '21:00', to: '22:00', half: 'full', label: 'Match', kind: 'match' }],
      openActivities: [
        { id: 'o1', label: 'Öppen hall', hall: 'sundis', day: 'sun', from: '19:00', to: '20:00', half: 'B' },
        { id: 'o2', label: 'Motion', hall: 'sundis', day: 'sun', from: '20:30', to: '21:30', half: 'full' },
      ],
    });
    const r = generate(s, { seed: 1 });
    const open = r.schedule.filter((e) => e.kind === 'open');
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ day: 'sun', from: '19:00', to: '20:00', half: 'B', teamId: null, label: 'Öppen hall' });
    expect(r.unplaced).toHaveLength(1);
    expect(r.unplaced[0]).toMatchObject({ teamId: null, activityId: 'o2' });
    expect(r.unplaced[0].reason).toMatch(/Motion/);
  });

  test('team policy sessions take precedence over open activities, but teams avoid its time if they can', () => {
    // Sunday is only for teams with 3 trainings.
    const open = [{ id: 'o1', label: 'Öppen hall', hall: 'sundis', day: 'sun', from: '19:00', to: '20:00', half: 'full' }];
    const s = mkState({
      halls: [sundis(every(['mon', 'wed', 'thu', 'sun'], '19:00', '20:00'))],
      openActivities: open,
      teams: [senior('SEN', { sessions: 3, declinesExtras: true })],
    });
    const r = generate(s, { seed: 1 });
    expect(policyEntries(r.schedule, 'SEN').map((e) => e.day).sort()).toEqual(['mon', 'thu', 'wed']);
    expect(r.schedule.filter((e) => e.kind === 'open')).toHaveLength(1);

    const s2 = mkState({ ...s, halls: [sundis(every(['mon', 'wed', 'sun'], '19:00', '20:00'))] });
    const r2 = generate(s2, { seed: 1 });
    expect(policyEntries(r2.schedule, 'SEN')).toHaveLength(3);
    expect(r2.unplaced.map((u) => u.activityId)).toEqual(['o1']);
  });
});

// ---------- extra time ----------

describe('extra time', () => {
  const roomy = [sundis(every(['mon', 'tue', 'wed', 'thu', 'fri'], '16:00', '22:00'))];

  test('grade 9 first gets two 90-minute sessions', () => {
    const s = mkState({ halls: roomy, teams: [team('A9', 9)] });
    const r = generate(s, { seed: 1 });
    const es = policyEntries(r.schedule, 'A9');
    expect(es).toHaveLength(3);
    expect(es.filter((e) => mins(e) === 90)).toHaveLength(2);
    expect(r.report.find((x) => x.teamId === 'A9').status).toBe('extra');
  });

  test('a session moves to a free spot to become 90 minutes when it cannot grow where it is', () => {
    // Mon/Wed/Fri only have room for 60 minutes per half; Tue and Thu are free 19–21.
    // A boys' team, so that Tuesday is its main day and the move costs no preference.
    const box = (day) => [
      { id: `${day}-a`, hall: 'sundis', day, from: '20:00', to: '21:00', half: 'A', label: 'Annan förening', kind: 'other' },
      { id: `${day}-b`, hall: 'sundis', day, from: '19:00', to: '20:00', half: 'B', label: 'Annan förening', kind: 'other' },
    ];
    const s = mkState({
      halls: [sundis(every(['mon', 'tue', 'wed', 'thu', 'fri'], '19:00', '21:00'))],
      lockedBookings: ['mon', 'wed', 'fri'].flatMap(box),
      teams: [team('A9', 9, { gender: 'P' })],
    });
    for (let seed = 1; seed <= 10; seed++) {
      const r = generate(s, { seed });
      const es = policyEntries(r.schedule, 'A9');
      expect(es).toHaveLength(3);
      expect(es.filter((e) => mins(e) === 90).map((e) => e.day).sort()).toEqual(['thu', 'tue']);
      expect(validate(s, r.schedule).filter((v) => v.severity === 'error')).toEqual([]);
    }
  });

  test('seed data without the two oldest senior teams: 90-minute sessions only after 18, and none missing', () => {
    // The evening then has about two hours of free half court, but split into 30- and 60-minute gaps.
    // Moving sessions to fit 90 minutes there would break blocks, and blocks go first.
    const s = loadSeedState();
    s.teams = s.teams.filter((t) => !['P09/10', 'F10'].includes(t.id));
    const best = generateVariants(s, { count: 3 })[0];
    for (const id of ['F11/12', 'P11/12']) {
      for (const e of policyEntries(best.schedule, id).filter((x) => mins(x) === 90)) {
        expect(e.from >= '18:00', `${id} ${e.day} ${e.from}`).toBe(true);
      }
    }
    expect(best.report.filter((r) => r.status === 'missing')).toEqual([]);
  });

  test('all 90-minute extensions are handed out before any team gets another extra session', () => {
    // Little free time: grade 7 would otherwise take, in round 1, the hour grade 9 needs for its second 90.
    const lock = (day, half, from, to) => ({ id: `${day}${half}`, hall: 'sundis', day, from, to, half, label: 'Annan förening', kind: 'other' });
    const s = mkState({
      halls: [sundis(every(['tue', 'thu', 'fri', 'sun'], '19:00', '21:00'))],
      lockedBookings: [
        lock('tue', 'A', '19:00', '19:30'), lock('tue', 'B', '19:00', '21:00'),
        lock('fri', 'A', '19:00', '21:00'), lock('sun', 'B', '19:00', '21:00'),
      ],
      teams: [team('A9', 9), team('A7', 7, { gender: 'P' })],
    });
    for (let seed = 1; seed <= 12; seed++) {
      const r = generate(s, { seed });
      expect(policyEntries(r.schedule, 'A9').filter((e) => mins(e) === 90), `seed ${seed}`).toHaveLength(2);
      expect(r.report.filter((x) => x.status === 'missing')).toEqual([]);
    }
  });

  test('ranking: a 90-minute extension weighs more than an extra session, but less than the preferences', () => {
    const s = mkState({
      halls: [sundis(every(['mon', 'tue', 'thu', 'fri'], '19:00', '21:00'))],
      teams: [team('A9', 9), team('A7', 7)],
    });
    const at = (teamId, day, from, to, half, kind = 'policy') => ({ id: `${teamId}${day}${kind}`, hall: 'sundis', day, from, to, half, teamId, kind, locked: false });
    const base = ['mon', 'tue', 'thu'].flatMap((d) => [at('A9', d, '19:00', '20:00', 'A'), at('A7', d, '19:00', '20:00', 'B')]);
    const extended = base.map((x) => (x.id === 'A9monpolicy' ? { ...x, to: '20:30' } : x));
    const extraSession = [...base, at('A7', 'fri', '19:00', '20:00', 'B', 'extra')];
    expect(scoreSchedule(s, extended)).toBeGreaterThan(scoreSchedule(s, extraSession));
    for (const w of ['fallback', 'sunday', 'consecutive']) expect(SW.extend, w).toBeLessThan(SW[w]);
  });

  test('ranking: a block of nearby grades, even with a gap, beats a 90-minute extension that breaks it', () => {
    // Weakest block that counts: two grades apart and 30 minutes between the sessions.
    const s = mkState({ halls: [sundis(every(['mon'], '19:00', '22:00'))], teams: [team('A9', 9), team('A7', 7)] });
    const at = (teamId, from, to, half) => ({ id: teamId, hall: 'sundis', day: 'mon', from, to, half, teamId, kind: 'policy', locked: false });
    const block = [at('A7', '19:00', '20:00', 'A'), at('A9', '20:30', '21:30', 'A')];
    const extendedApart = [at('A7', '19:00', '20:00', 'A'), at('A9', '20:30', '22:00', 'B')];
    expect(scoreSchedule(s, block)).toBeGreaterThan(scoreSchedule(s, extendedApart));
  });

  test('ranking: an extra full court counts as extra time, also when an existing session was upgraded', () => {
    const s = mkState({ halls: [sundis(every(['mon', 'tue', 'thu'], '19:00', '22:00'))], teams: [team('A8', 8)] });
    const at = (day, half, extra = {}) => ({ id: day, hall: 'sundis', day, from: '19:00', to: '20:00', half, teamId: 'A8', kind: 'policy', locked: false, ...extra });
    const half = [at('mon', 'A'), at('tue', 'A'), at('thu', 'A')];
    const upgraded = [at('mon', 'full', { extraFullCourt: true }), at('tue', 'A'), at('thu', 'A')];
    expect(scoreSchedule(s, upgraded) - scoreSchedule(s, half)).toBeCloseTo(SW.extra);
  });

  test('a session is not moved to the wrong main day to become 90 minutes', () => {
    // Girls have Monday as main day. Mon and Thu only have room for 60 minutes per half; Tue and Fri are free.
    const box = (day) => [
      { id: `${day}-a`, hall: 'sundis', day, from: '20:00', to: '21:00', half: 'A', label: 'Annan förening', kind: 'other' },
      { id: `${day}-b`, hall: 'sundis', day, from: '19:00', to: '20:00', half: 'B', label: 'Annan förening', kind: 'other' },
    ];
    const s = mkState({
      halls: [sundis(every(['mon', 'tue', 'thu', 'fri'], '19:00', '21:00'))],
      lockedBookings: ['mon', 'thu'].flatMap(box),
      teams: [team('F9', 9, { gender: 'F' })],
    });
    // Without local search: Tuesday later gets an extra session anyway, and the local search may swap lengths with it.
    for (let seed = 1; seed <= 10; seed++) {
      const r = generate(s, { seed, improve: false });
      expect(policyEntries(r.schedule, 'F9')).toHaveLength(3);
      // Only Friday can grow in place; moving the Monday or Thursday session to Tuesday would give a 90 there.
      expect(teamEntries(r.schedule, 'F9').filter((e) => mins(e) === 90).map((e) => e.day), `seed ${seed}`).toEqual(['fri']);
    }
  });

  test('no cap: teams get further sessions but the loop terminates and max 1/day applies', () => {
    const s = mkState({ halls: roomy, teams: [senior('S', { sessions: 1 }), team('A7', 7, { gender: 'P', sessions: 1 })] });
    const r = generate(s, { seed: 1 });
    const extra = r.schedule.filter((e) => e.kind === 'extra');
    expect(extra.length).toBeGreaterThan(0);
    // teams with 1–2 trainings get no extra sessions that cause consecutive days
    for (const id of ['S', 'A7']) {
      const idx = teamEntries(r.schedule, id).map((e) => ALL_DAYS.indexOf(e.day)).sort();
      for (let i = 1; i < idx.length; i++) expect(idx[i] - idx[i - 1]).toBeGreaterThan(1);
    }
    expect(validate(s, r.schedule).filter((v) => v.severity === 'error')).toEqual([]);
  });

  test('declinesExtras is respected', () => {
    const s = mkState({ halls: roomy, teams: [team('A9', 9, { declinesExtras: true }), team('B9', 9, { gender: 'P' })] });
    const r = generate(s, { seed: 1 });
    expect(teamEntries(r.schedule, 'A9').every((e) => e.kind === 'policy' && mins(e) === 60)).toBe(true);
    expect(teamEntries(r.schedule, 'A9')).toHaveLength(3);
    expect(teamEntries(r.schedule, 'B9').some((e) => e.kind === 'extra' || mins(e) === 90)).toBe(true);
  });

  test('teams that waived sessions get fewer policy sessions and no extra time', () => {
    const s = mkState({ halls: roomy, teams: [team('A9', 9, { declinedSessions: 1 })] });
    const r = generate(s, { seed: 1 });
    const es = teamEntries(r.schedule, 'A9');
    expect(es).toHaveLength(2);
    expect(es.every((e) => e.kind === 'policy' && mins(e) === 60)).toBe(true);
    expect(r.report[0]).toMatchObject({ required: 2, policySessions: 2, status: 'ok' });
  });

  test('grade 8 gets full court as extra time (large squad), grade 7 with a small squad does not', () => {
    const s = mkState({
      halls: [sundis(every(['mon', 'tue', 'wed', 'thu'], '19:00', '22:00'))],
      teams: [team('A8', 8, { squadSize: 14 }), team('A7', 7, { squadSize: 8, gender: 'P' })],
    });
    const r = generate(s, { seed: 1 });
    expect(teamEntries(r.schedule, 'A8').filter((e) => e.half === 'full')).toHaveLength(1);
    expect(teamEntries(r.schedule, 'A7').filter((e) => e.half === 'full')).toHaveLength(0);
  });

  test('extra time follows the order: grade 9 before grade 7 when only one slot exists', () => {
    // Both teams have their only policy session locked on Thursday. Only Monday 19–20 half A remains.
    const locked = (id, teamId, half) => ({ id, hall: 'sundis', day: 'thu', from: '19:00', to: '20:00', half, teamId, kind: 'policy', locked: true });
    const s = mkState({
      halls: [sundis(every(['mon', 'thu'], '19:00', '20:00'))],
      lockedBookings: [{ id: 'm', hall: 'sundis', day: 'mon', from: '19:00', to: '20:00', half: 'B', label: 'Match', kind: 'match' }],
      teams: [team('A7', 7, { sessions: 1 }), team('A9', 9, { sessions: 1, gender: 'P' })],
      schedule: [locked('l1', 'A7', 'A'), locked('l2', 'A9', 'B')],
    });
    for (let seed = 1; seed <= 5; seed++) {
      const r = generate(s, { seed });
      const extra = r.schedule.filter((e) => e.kind === 'extra');
      expect(extra.map((e) => `${e.teamId} ${e.day} ${e.half}`)).toEqual(['A9 mon A']);
    }
  });
});

// ---------- scoring ----------

describe('scoring', () => {
  test('missing policy sessions give a lower score', () => {
    const s = loadSeedState();
    const r = generate(s, { seed: 1 });
    const fewer = r.schedule.filter((e) => e !== r.schedule.find((x) => x.teamId === 'F13' && x.kind === 'policy'));
    expect(scoreSchedule(s, fewer, [])).toBeLessThan(scoreSchedule(s, r.schedule, []));
  });

  test('generate returns score = scoreSchedule', () => {
    const s = loadSeedState();
    const r = generate(s, { seed: 9 });
    expect(r.score).toBeCloseTo(scoreSchedule(s, r.schedule, r.unplaced));
  });

  test('training blocks: teams of the same gender back to back score higher than spread out', () => {
    const s = mkState({
      halls: [sundis(every(['mon', 'tue'], '19:00', '22:00'))],
      teams: [team('A9', 9, { sessions: 1 }), team('B8', 8, { sessions: 1 })],
    });
    const e = (id, teamId, day, from, to) => ({ id, hall: 'sundis', day, from, to, half: 'A', teamId, kind: 'policy', locked: false });
    const block = [e('1', 'A9', 'mon', '20:00', '21:00'), e('2', 'B8', 'mon', '19:00', '20:00')];
    const spread = [e('1', 'A9', 'mon', '20:00', '21:00'), e('2', 'B8', 'tue', '19:00', '20:00')];
    expect(scoreSchedule(s, block)).toBeGreaterThan(scoreSchedule(s, spread));
  });
});

test('groupOf for seed data matches expectations (sanity)', () => {
  const s = loadSeedState();
  const g = (id) => groupOf(s.teams.find((t) => t.id === id), s.policy, s.seasonStartYear).id;
  expect(g('P15/16')).toBe('ak4-6');
  expect(g('F11/12')).toBe('ak9');
  expect(g('Damlaget')).toBe('senior');
  expect(teamReport(s, []).every((r) => r.status === 'missing')).toBe(true);
});

// ---------- very large groups ----------

describe('very large groups', () => {
  const fsk = (id, extra = {}) => team(id, 1, { squadSize: 35, ...extra });
  const halls = (sundisAvail) => [
    sundis(sundisAvail),
    schoolHall(every(['mon', 'tue', 'wed', 'thu', 'fri'], '16:00', '19:00')),
  ];

  test('more than 20 players: one extra session in Sundis per training and started 20 over the first 20', () => {
    const s = mkState({
      halls: halls(every(['mon', 'tue', 'wed', 'thu', 'fri'], '16:00', '19:00')),
      teams: [fsk('F1'), team('T3', 3, { squadSize: 45 }), team('M5', 5, { squadSize: 25 }), team('M6', 6, { squadSize: 20, gender: 'P' })],
    });
    const r = generate(s, { seed: 1 });
    const big = (id) => r.schedule.filter((e) => e.teamId === id && e.largeGroup);
    expect(big('F1')).toHaveLength(1);
    expect(big('T3')).toHaveLength(2);
    expect(big('M5')).toHaveLength(2);
    expect(big('M6')).toHaveLength(0);
    for (const e of r.schedule.filter((x) => x.largeGroup)) {
      expect(e).toMatchObject({ hall: 'sundis', kind: 'extra' });
      expect(parseTime(e.to)).toBeLessThanOrEqual(parseTime('19:00'));
    }
    expect(r.report.filter((x) => x.status === 'missing')).toEqual([]);
  });

  test('the extra sessions may be on a weekend morning, as an exception from the weekend rule', () => {
    const s = mkState({
      halls: halls([{ day: 'sun', from: '09:00', to: '10:00' }]),
      teams: [fsk('F1')],
    });
    const r = generate(s, { seed: 1 });
    expect(r.schedule.filter((e) => e.largeGroup).map((e) => `${e.day} ${e.from}`)).toEqual(['sun 09:00']);
    expect(validate(s, r.schedule)).toEqual([]);
  });

  test('they come before the extra time rounds', () => {
    // The only free hour before 19 is Friday 16–17. Grade 7 could take it as extra time (fallback window),
    // but the large group comes first. Grade 7 trains Mon/Tue/Thu 19–20.
    const s = mkState({
      halls: [
        sundis([...every(['mon', 'tue', 'thu'], '19:00', '20:00'), { day: 'fri', from: '16:00', to: '17:00' }]),
        schoolHall(every(['wed'], '16:00', '17:00')),
      ],
      lockedBookings: [{ id: 'friB', hall: 'sundis', day: 'fri', from: '16:00', to: '17:00', half: 'B', label: 'X', kind: 'other' }],
      teams: [fsk('F1'), team('A7', 7)],
    });
    for (let seed = 1; seed <= 10; seed++) {
      const r = generate(s, { seed });
      expect(r.schedule.filter((e) => e.largeGroup).map((e) => `${e.teamId} ${e.day} ${e.from}`), `seed ${seed}`).toEqual(['F1 fri 16:00']);
      expect(teamEntries(r.schedule, 'A7').filter((e) => e.kind === 'extra')).toEqual([]);
    }
  });

  test('a team that declines extra time gets no extra sessions', () => {
    const s = mkState({ halls: halls(every(['mon', 'tue'], '16:00', '19:00')), teams: [fsk('F1', { declinesExtras: true })] });
    expect(generate(s, { seed: 1 }).schedule.filter((e) => e.largeGroup)).toEqual([]);
  });
});
