import { describe, test, expect, beforeAll } from 'vitest';
import policy from '../policy/policy.json';
import seedData from '../data/sasong-2026-2027.json';
import { normalizeState, createEmptyState, parseTime, groupOf } from '../src/core/model.js';
import { generate, generateVariants, suggestExtras, suggestExtraVariants, scoreSchedule } from '../src/core/generator.js';
import { SW } from '../src/core/blocks.js';
import { validate, teamReport, trainingsOf } from '../src/core/validate.js';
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
const extraEntries = (schedule, id) => schedule.filter((e) => e.kind === 'extra' && (!id || e.teamId === id));
/** Both steps: the base schedule, then extra time on top of it. */
function withExtras(s, opts) {
  return suggestExtras({ ...s, schedule: generate(s, opts).schedule }, opts);
}
/** The team's trainings that last `minutes` (an extension is a session of its own next to the policy session). */
const longTrainings = (schedule, id, minutes = 90) => trainingsOf(teamEntries(schedule, id)).filter((tr) => tr.t - tr.f === minutes);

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
  test('two locked sessions back to back count as one policy session', () => {
    const part = (id, from, to, half) => ({ id, hall: 'sundis', day: 'mon', from, to, half, teamId: 'A7', kind: 'policy', locked: true, manual: true });
    const s = mkState({
      halls: [sundis(every(['mon', 'tue', 'thu', 'fri'], '19:00', '22:00'))],
      teams: [team('A7', 7, { declinesExtras: true })],
      schedule: [part('p1', '19:00', '19:30', 'A'), part('p2', '19:30', '20:30', 'full')],
    });
    const r = generate(s, { seed: 1 });
    const days = policyEntries(r.schedule, 'A7').map((e) => e.day);
    expect(days.filter((d) => d === 'mon')).toHaveLength(2);
    expect(new Set(days).size).toBe(3);
    expect(r.report.find((x) => x.teamId === 'A7')).toMatchObject({ policySessions: 3, required: 3 });
  });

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
    const r = withExtras(s, { seed: 1 });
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
      const extra = withExtras(s, { seed }).schedule.filter((e) => e.hall === 'sunderbyskolan');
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

// ---------- two steps ----------

describe('the base schedule has policy sessions and open activities only', () => {
  test('no extra time in any variant, also when there is plenty of room', () => {
    for (const v of generateVariants(loadSeedState(), { count: 10 })) {
      expect(extraEntries(v.schedule)).toEqual([]);
      expect(v.report.every((r) => r.status === 'ok')).toBe(true);
      expect(v.schedule.filter((e) => e.teamId).every((e) => mins(e) === 60)).toBe(true);
    }
  });

  test('every session says that it comes from the base draw', () => {
    expect(generate(loadSeedState(), { seed: 1 }).schedule.every((e) => e.source === 'base')).toBe(true);
  });
});

describe('extra time never changes the base schedule', () => {
  // Two teams are left out to make plenty of room for extra time.
  const roomySeed = () => {
    const s = loadSeedState();
    s.teams = s.teams.filter((t) => !['P09/10', 'F10'].includes(t.id));
    return s;
  };

  test('seed data: the waived sessions leave room for extra time, but not for the teams that declined it', () => {
    const s = loadSeedState();
    s.schedule = generateVariants(s, { count: 10 })[0].schedule;
    const extra = extraEntries(suggestExtraVariants(s, { count: 10 })[0].schedule);
    expect(extra.length).toBeGreaterThan(0);
    expect(extra.filter((e) => ['Damlaget', 'P09/10'].includes(e.teamId))).toEqual([]);
  });

  test('no extra time is suggested when the policy sessions fill Sundis (seed data without waived sessions)', () => {
    const s = loadSeedState();
    for (const t of s.teams) { delete t.declinedSessions; delete t.declinesExtras; }
    s.schedule = generateVariants(s, { count: 1 })[0].schedule;
    for (const v of suggestExtraVariants(s, { count: 10 })) expect(extraEntries(v.schedule)).toEqual([]);
  });

  test('every base session is untouched in every variant, and there are no errors', () => {
    const s = roomySeed();
    s.schedule = generateVariants(s, { count: 1 })[0].schedule;
    const variants = suggestExtraVariants(s, { count: 10 });
    expect(variants.length).toBeGreaterThan(0);
    for (const v of variants) {
      expect(v.schedule.filter((e) => e.kind !== 'extra')).toEqual(s.schedule);
      expect(extraEntries(v.schedule).length).toBeGreaterThan(0);
      expect(validate(s, v.schedule).filter((x) => x.severity === 'error')).toEqual([]);
    }
  });

  test('extra sessions are numbered in the order they were handed out', () => {
    const r = withExtras(roomySeed(), { seed: 1 });
    const extra = extraEntries(r.schedule);
    expect(extra.map((e) => e.turn).sort((a, b) => a - b)).toEqual(extra.map((_, i) => i + 1));
    expect(extra.every((e) => e.source === 'extra' && e.locked === false)).toBe(true);
  });

  test('a new suggestion replaces the old one, but keeps locked extra sessions', () => {
    const s = roomySeed();
    s.schedule = withExtras(s, { seed: 1 }).schedule;
    const kept = extraEntries(s.schedule)[0];
    kept.locked = true;
    const r = suggestExtras(s, { seed: 2 });
    expect(r.schedule).toContainEqual(kept);
    expect(new Set(r.schedule.map((e) => e.id)).size).toBe(r.schedule.length);
    const turns = extraEntries(r.schedule).map((e) => e.turn);
    expect(new Set(turns).size).toBe(turns.length);
    expect(validate(s, r.schedule).filter((x) => x.severity === 'error')).toEqual([]);
  });

  test('sessions moved by hand, also unlocked ones, stay where they are', () => {
    const s = mkState({ halls: [sundis(every(['mon', 'tue', 'wed', 'thu', 'fri'], '16:00', '22:00'))], teams: [team('A9', 9)] });
    s.schedule = generate(s, { seed: 1 }).schedule;
    Object.assign(s.schedule[0], { manual: true, locked: false });
    expect(suggestExtras(s, { seed: 1 }).schedule.filter((e) => e.kind === 'policy')).toEqual(s.schedule);
  });
});

// ---------- extra time ----------

describe('extra time', () => {
  const roomy = [sundis(every(['mon', 'tue', 'wed', 'thu', 'fri'], '16:00', '22:00'))];

  test('grade 9 first gets two 90-minute trainings: the extension is an extra session of 30 minutes', () => {
    const s = mkState({ halls: roomy, teams: [team('A9', 9)] });
    const r = withExtras(s, { seed: 1 });
    expect(policyEntries(r.schedule, 'A9').map(mins)).toEqual([60, 60, 60]);
    expect(longTrainings(r.schedule, 'A9')).toHaveLength(2);
    expect(extraEntries(r.schedule, 'A9').filter((e) => e.turn <= 2).map(mins)).toEqual([30, 30]);
    expect(r.report.find((x) => x.teamId === 'A9').status).toBe('extra');
    expect(validate(s, r.schedule)).toEqual([]);
  });

  test('all 90-minute extensions are handed out before any team gets another extra session', () => {
    const s = mkState({ halls: [sundis(every(['mon', 'tue', 'thu', 'fri'], '16:00', '22:00'))], teams: [team('A9', 9), team('B9', 9, { gender: 'P' }), team('A7', 7, { gender: 'P' })] });
    for (let seed = 1; seed <= 12; seed++) {
      const extra = extraEntries(withExtras(s, { seed }).schedule).sort((a, b) => a.turn - b.turn);
      const lengths = extra.map(mins);
      expect(lengths.lastIndexOf(30), `seed ${seed}`).toBeLessThan(lengths.indexOf(60));
      for (const id of ['A9', 'B9']) expect(extra.some((e) => e.teamId === id && mins(e) === 30)).toBe(true);
    }
  });

  test('grade 7 gets the other half of one session as extra full court, if the squad is large enough', () => {
    const at = (squadSize) => {
      const s = mkState({ halls: roomy, teams: [team('A7', 7, { squadSize })] });
      const r = withExtras(s, { seed: 1 });
      const first = extraEntries(r.schedule, 'A7').find((e) => e.turn === 1);
      const twin = policyEntries(r.schedule, 'A7').find((e) => e.day === first.day && e.from === first.from);
      return { s, r, first, twin };
    };
    const big = at(14);
    expect(big.twin).toBeTruthy();
    expect([big.first.half, big.twin.half].sort()).toEqual(['A', 'B']);
    expect(big.r.report[0]).toMatchObject({ policySessions: 3, fullCourt: true });
    expect(validate(big.s, big.r.schedule)).toEqual([]);
    const small = at(8);
    expect(small.twin).toBeUndefined();
    expect(small.r.report[0].fullCourt).toBe(false);
  });

  test('scoring: an extension counts more than an extra session', () => {
    const s = mkState({
      halls: [sundis(every(['mon', 'tue', 'thu', 'fri'], '19:00', '21:00'))],
      teams: [team('A9', 9), team('A7', 7)],
    });
    const at = (teamId, day, from, to, half, kind = 'policy') => ({ id: `${teamId}${day}${kind}`, hall: 'sundis', day, from, to, half, teamId, kind, locked: false });
    const base = ['mon', 'tue', 'thu'].flatMap((d) => [at('A9', d, '19:00', '20:00', 'A'), at('A7', d, '19:00', '20:00', 'B')]);
    const score = (...more) => scoreSchedule(s, [...base, ...more]) - scoreSchedule(s, base);
    expect(score(at('A9', 'mon', '20:00', '20:30', 'A', 'extra'))).toBeCloseTo(SW.extend);
    expect(SW.extend).toBeGreaterThan(SW.extra);
  });

  test('no cap: teams get further sessions but the loop terminates and max 1/day applies', () => {
    const s = mkState({ halls: roomy, teams: [senior('S', { sessions: 1 }), team('A7', 7, { gender: 'P', sessions: 1 })] });
    const r = withExtras(s, { seed: 1 });
    const extra = r.schedule.filter((e) => e.kind === 'extra');
    expect(extra.length).toBeGreaterThan(0);
    // teams with 1–2 trainings get no extra sessions that cause consecutive days
    for (const id of ['S', 'A7']) {
      const idx = [...new Set(teamEntries(r.schedule, id).map((e) => ALL_DAYS.indexOf(e.day)))].sort();
      for (let i = 1; i < idx.length; i++) expect(idx[i] - idx[i - 1]).toBeGreaterThan(1);
    }
    expect(validate(s, r.schedule).filter((v) => v.severity === 'error')).toEqual([]);
  });

  test('declinesExtras is respected', () => {
    const s = mkState({ halls: roomy, teams: [team('A9', 9, { declinesExtras: true }), team('B9', 9, { gender: 'P' })] });
    const r = withExtras(s, { seed: 1 });
    expect(teamEntries(r.schedule, 'A9').every((e) => e.kind === 'policy' && mins(e) === 60)).toBe(true);
    expect(teamEntries(r.schedule, 'A9')).toHaveLength(3);
    expect(teamEntries(r.schedule, 'B9').some((e) => e.kind === 'extra')).toBe(true);
  });

  test('teams that waived sessions get fewer policy sessions and no extra time', () => {
    const s = mkState({ halls: roomy, teams: [team('A9', 9, { declinedSessions: 1 })] });
    const r = withExtras(s, { seed: 1 });
    const es = teamEntries(r.schedule, 'A9');
    expect(es).toHaveLength(2);
    expect(es.every((e) => e.kind === 'policy' && mins(e) === 60)).toBe(true);
    expect(r.report[0]).toMatchObject({ required: 2, policySessions: 2, status: 'ok' });
  });

  test('grade 8 has its full court from the base schedule (large squad), grade 7 with a small squad gets none', () => {
    const s = mkState({
      halls: [sundis(every(['mon', 'tue', 'wed', 'thu'], '19:00', '22:00'))],
      teams: [team('A8', 8, { squadSize: 14 }), team('A7', 7, { squadSize: 8, gender: 'P' })],
    });
    const r = withExtras(s, { seed: 1 });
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
      const r = withExtras(s, { seed });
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
  const s = () => mkState({
    halls: [sundis(every(['mon', 'tue', 'fri'], '16:00', '19:00')), schoolHall(every(['mon', 'tue', 'wed'], '16:00', '19:00'))],
    teams: [team('F1', 1, { squadSize: 35 }), team('T3', 3, { squadSize: 45 })],
  });

  test('the generator never moves them to Sundis or adds sessions: that is done by hand', () => {
    const r = generate(s(), { seed: 1 });
    expect(teamEntries(r.schedule, 'F1').map((e) => e.hall)).toEqual(['sunderbyskolan']);
    expect(policyEntries(r.schedule, 'T3')).toHaveLength(1);
  });

  test('a session moved by hand to Sundis is kept and counts as the policy session', () => {
    const st = s();
    const moved = { id: 'm1', hall: 'sundis', day: 'tue', from: '18:00', to: '19:00', half: 'A', teamId: 'F1', kind: 'policy', locked: true, manual: true };
    st.schedule = [moved];
    const r = generate(st, { seed: 1 });
    expect(teamEntries(r.schedule, 'F1')).toEqual([moved]);
    expect(validate(st, r.schedule).filter((v) => v.teamId === 'F1')).toEqual([]);
  });
});
