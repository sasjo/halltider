import { describe, test, expect, beforeAll } from 'vitest';
import policy from '../policy/policy.json';
import seedData from '../data/sasong-2026-2027.json';
import { normalizeState, createEmptyState, parseTime, formatTime } from '../src/core/model.js';
import { blockReport, improveSchedule, isMainDayViolation, mainDayInfo } from '../src/core/blocks.js';
import { generate, generateVariants, scoreSchedule } from '../src/core/generator.js';
import { validate } from '../src/core/validate.js';
import { mulberry32 } from '../src/core/rng.js';

// State before the improvement (best variant of generateVariants(seedData, { count: 10 })):
// seed 113, score 7.175, 11 sessions on the wrong main day (3 of them middle school), 12 broken blocks,
// 1 warning (P11/12 trains 3 days in a row).
const BASELINE = { mainDayViolations: 11, ak46MainDayViolations: 3, genderSwitches: 12, warnings: 1 };

const ALL_DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const every = (days, from, to) => days.map((day) => ({ day, from, to }));
const sundis = (avail) => ({ id: 'sundis', name: 'Sundis', halves: 2, slotMinutes: 30, availability: avail });
const team = (id, grade, gender, extra = {}) => ({ id, name: id, gender, birthYears: [2020 - grade], squadSize: null, ...extra });

function mkState(o) {
  const s = createEmptyState(policy);
  s.season = '2026/2027';
  s.seasonStartYear = 2026;
  Object.assign(s, o);
  return normalizeState(s);
}
let n = 0;
const e = (teamId, day, from, to, half = 'A', extra = {}) => ({
  id: `e${++n}`, hall: 'sundis', day, from, to, half, teamId, kind: 'policy', locked: false, ...extra,
});

describe('main day per gender', () => {
  test('policy.genderMainDays: girls Monday, boys Tuesday', () => {
    expect(policy.genderMainDays).toEqual({ F: ['mon'], P: ['tue'] });
    const info = mainDayInfo(policy);
    expect(isMainDayViolation(info, 'F', 'mon')).toBe(false);
    expect(isMainDayViolation(info, 'F', 'tue')).toBe(true);
    expect(isMainDayViolation(info, 'P', 'mon')).toBe(true);
    expect(isMainDayViolation(info, 'P', 'tue')).toBe(false);
    expect(isMainDayViolation(info, 'P', 'thu')).toBe(false); // other days are shared
    expect(isMainDayViolation(info, 'X', 'mon')).toBe(false); // neutral team
  });

  test('blockReport counts sessions on the wrong main day, per group', () => {
    const s = mkState({
      halls: [sundis(every(ALL_DAYS, '16:00', '22:00'))],
      teams: [team('F5', 5, 'F'), team('P5', 5, 'P'), team('X5', 5, 'X'), team('P9', 9, 'P')],
    });
    const sch = [
      e('F5', 'tue', '16:00', '17:00'), // wrong
      e('F5', 'fri', '16:00', '17:00'),
      e('P5', 'tue', '17:00', '18:00'),
      e('P5', 'fri', '17:00', '18:00'),
      e('X5', 'mon', '16:00', '17:00'),
      e('P9', 'mon', '19:00', '20:00', 'A', { kind: 'extra' }), // wrong (extra time)
      e('P9', 'thu', '19:00', '20:00'),
    ];
    const r = blockReport(s, sch);
    expect(r.mainDayViolations).toBe(2);
    expect(r.policyMainDayViolations).toBe(1);
    expect(r.mainDayViolationsByGroup).toEqual({ 'ak4-6': 1, ak9: 1 });
    expect(r.violations.map((v) => v.teamId).sort()).toEqual(['F5', 'P9']);
    expect(r.perDay.sundis.tue.mainDayViolations).toBe(1);
  });
});

test('an extension on the wrong main day is not counted as another session there', () => {
  const s = mkState({ halls: [sundis(every(['tue'], '19:00', '22:00'))], teams: [team('F9', 9, 'F')] });
  const at = (id, from, to, kind) => ({ id, hall: 'sundis', day: 'tue', from, to, half: 'A', teamId: 'F9', kind, locked: false });
  const sch = [at('1', '19:00', '20:00', 'policy'), at('2', '20:00', '20:30', 'extra')];
  expect(blockReport(s, sch).mainDayViolations).toBe(1);
  expect(scoreSchedule(s, sch)).toBeGreaterThan(scoreSchedule(s, sch.slice(0, 1)));
});

describe('broken blocks (girls and boys teams directly after each other)', () => {
  const s = () =>
    mkState({
      halls: [sundis(every(ALL_DAYS, '16:00', '22:00'))],
      teams: [team('F7', 7, 'F'), team('F8', 8, 'F'), team('P7', 7, 'P'), team('P8', 8, 'P'), team('X8', 8, 'X')],
    });

  test('swaps are counted per half between adjacent sessions, full court in both halves', () => {
    const sch = [
      e('F7', 'thu', '19:00', '20:00', 'A'),
      e('P7', 'thu', '20:00', '21:00', 'A'), // swap in A
      e('F8', 'thu', '19:00', '20:00', 'B'),
      e('X8', 'thu', '20:00', '21:00', 'B'), // X is skipped
      e('P8', 'thu', '21:00', '22:00', 'full'), // A: P7→P8 no swap; B: F8→P8 swap
    ];
    const r = blockReport(s(), sch);
    expect(r.genderSwitches).toBe(2);
    expect(r.perDay.sundis.thu.genderSwitches).toBe(2);
    expect(r.perDay.sundis.thu.lanes.A).toEqual(['19:00–20:00 F7', '20:00–21:00 P7', '21:00–22:00 P8']);
  });

  test('blocks of the same gender give no swaps', () => {
    const sch = [
      e('F7', 'thu', '19:00', '20:00', 'A'),
      e('F8', 'thu', '20:00', '21:00', 'A'),
      e('P7', 'thu', '19:00', '20:00', 'B'),
      e('P8', 'thu', '20:00', '21:00', 'B'),
    ];
    expect(blockReport(s(), sch).genderSwitches).toBe(0);
  });
});

describe('improveSchedule (local search)', () => {
  // Middle school: one session Mon/Tue before 18 and one on Friday before 19. Start: girls and boys all mixed up.
  function setup() {
    const s = mkState({
      halls: [sundis(every(['mon', 'tue', 'fri'], '16:00', '19:00'))],
      teams: [team('F4', 4, 'F'), team('F5', 5, 'F'), team('F6', 6, 'F'), team('P4', 4, 'P'), team('P5', 5, 'P'), team('P6', 6, 'P')],
    });
    const mt = [{ days: ['mon', 'tue'], to: '18:00' }];
    const fr = [{ days: ['fri'], to: '19:00' }];
    const mk = (teamId, day, f, half, tiers) => ({ id: `${teamId}-${day}`, hall: 'sundis', day, f: parseTime(f), t: parseTime(f) + 60, half, teamId, kind: 'policy', locked: false, tiers: [tiers] });
    const entries = [
      mk('P4', 'mon', '16:00', 'A', mt),
      mk('F4', 'mon', '17:00', 'A', mt),
      mk('P5', 'mon', '17:00', 'B', mt),
      mk('F5', 'tue', '16:00', 'B', mt),
      mk('P6', 'tue', '17:00', 'A', mt),
      mk('F6', 'tue', '16:00', 'A', mt),
      mk('F4', 'fri', '16:00', 'A', fr),
      mk('P4', 'fri', '17:00', 'A', fr),
      mk('F5', 'fri', '18:00', 'A', fr),
      mk('P5', 'fri', '16:00', 'B', fr),
      mk('F6', 'fri', '17:00', 'B', fr),
      mk('P6', 'fri', '18:00', 'B', fr),
    ];
    return { s, entries };
  }
  const toSchedule = (entries) =>
    entries.map((x) => ({ id: x.id, hall: x.hall, day: x.day, from: formatTime(x.f), to: formatTime(x.t), half: x.half, teamId: x.teamId, kind: x.kind, locked: false }));

  test('girls are moved to Monday, boys to Tuesday, in blocks - without leaving the time windows', () => {
    const { s, entries } = setup();
    const before = blockReport(s, toSchedule(entries));
    expect(before.mainDayViolations).toBe(4);
    improveSchedule({ state: s, entries, rng: mulberry32(1) });
    const sch = toSchedule(entries);
    const after = blockReport(s, sch);
    expect(after.mainDayViolations).toBe(0);
    expect(after.genderSwitches).toBe(0);
    expect(after.genderSwitches).toBeLessThan(before.genderSwitches);
    expect(validate(s, sch)).toEqual([]);
    for (const x of sch) {
      if (x.day !== 'fri') expect(x.day).toBe(x.teamId.startsWith('F') ? 'mon' : 'tue');
    }
  });

  test('locked sessions and sessions without windows are not touched; deterministic per seed', () => {
    const run = (seed) => {
      const { s, entries } = setup();
      entries[0].locked = true; // P4 Monday locked
      improveSchedule({ state: s, entries, rng: mulberry32(seed) });
      return entries;
    };
    const a = run(7);
    expect(a[0]).toMatchObject({ teamId: 'P4', day: 'mon', f: parseTime('16:00'), half: 'A' });
    expect(run(7)).toEqual(a);
  });
});

const policyDays = (schedule, id) => schedule.filter((e) => e.teamId === id && e.kind === 'policy').map((e) => e.day);

describe('seed data 2026/27: main day and blocks', () => {
  let state;
  let variants;
  let best;
  let ms;
  beforeAll(() => {
    state = normalizeState(structuredClone(seedData));
    const t0 = performance.now();
    variants = generateVariants(state, { count: 10 });
    ms = performance.now() - t0;
    best = variants[0];
  });

  test('policy fulfilment is unchanged: all 20 teams ok, no errors, nothing unplaced', () => {
    expect(best.report).toHaveLength(20);
    expect(best.report.filter((r) => r.status === 'missing')).toEqual([]);
    expect(best.unplaced).toEqual([]);
    const v = validate(state, best.schedule);
    expect(v.filter((x) => x.severity === 'error')).toEqual([]);
    expect(v.filter((x) => x.severity === 'warning').length).toBeLessThanOrEqual(BASELINE.warnings);
  });

  test('grades 3–6: at most one session on the wrong main day, and boys in grade 3 get Tuesday', () => {
    // Mon/Tue 16–18 is full this season (grades 4–6 must be there before 18, and grade 7 falls back there),
    // so F17 (grade 3) or one middle-school girls' team has to train on Tuesday.
    const r = blockReport(state, best.schedule);
    expect((r.mainDayViolationsByGroup.ak3 ?? 0) + (r.mainDayViolationsByGroup['ak4-6'] ?? 0)).toBeLessThanOrEqual(1);
    expect(policyDays(best.schedule, 'P17')).toEqual(['tue']);
    for (const id of ['P15/16', 'P14']) {
      expect(best.schedule.filter((e) => e.teamId === id && (e.day === 'mon' || e.day === 'tue')).map((e) => e.day)).toEqual(['tue']);
    }
  });

  test('few sessions on the wrong main day, also counting the older teams', () => {
    expect(blockReport(state, best.schedule).mainDayViolations).toBeLessThanOrEqual(4);
  });

  test('clearly fewer sessions on the wrong main day and broken blocks than before the improvement', () => {
    // The baseline was measured with every team taking all its sessions, so compare with the same demand.
    const full = normalizeState(structuredClone(seedData));
    for (const t of full.teams) delete t.declinedSessions;
    const r = blockReport(full, generateVariants(full, { count: 10 })[0].schedule);
    // 11 → 7 and 12 → 9. Fewer than 7 on the wrong main day is only possible if open activities on Sunday evening
    // are pushed out (tier 1); Mon/Tue 16–18 is full, so one girls' team in grades 3–6 must train on Tuesday.
    // The draw takes the latest time on the chosen day, which leaves fewer ways to avoid gender switches.
    expect(r.mainDayViolations).toBeLessThanOrEqual(BASELINE.mainDayViolations - 4);
    expect(r.genderSwitches).toBeLessThanOrEqual(BASELINE.genderSwitches - 3);
  });

  test('all variants: no errors, all policy sessions, and still under ~2 s', () => {
    // Shared CI runners are 2-3x slower than a laptop, so allow more time there.
    expect(ms).toBeLessThan(process.env.CI ? 6000 : 2000);
    for (const v of variants) {
      expect(validate(state, v.schedule).filter((x) => x.severity === 'error')).toEqual([]);
      expect(v.report.filter((r) => r.status === 'missing')).toEqual([]);
    }
  });

  test('generate is deterministic per seed also with local search', () => {
    expect(generate(state, { seed: 42 })).toEqual(generate(state, { seed: 42 }));
  });
});
