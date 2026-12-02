import { describe, test, expect, beforeAll } from 'vitest';
import policy from '../policy/policy.json';
import seedData from '../data/sasong-2026-2027.json';
import { normalizeState, createEmptyState, parseTime, formatTime } from '../src/core/model.js';
import { blockReport, improveSchedule, isMainDayViolation, mainDayInfo } from '../src/core/blocks.js';
import { generate, generateVariants } from '../src/core/generator.js';
import { validate } from '../src/core/validate.js';
import { mulberry32 } from '../src/core/rng.js';

// Nuläget före förbättringen (bästa varianten av generateVariants(grunddata, { count: 10 })):
// seed 113, score 7.175, 11 pass på fel huvuddag (varav 3 mellanstadiet), 12 brutna block,
// 1 varning (P11/12 tränar 3 dagar i rad).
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

describe('huvuddag per kön', () => {
  test('policy.genderMainDays: flickor måndag, pojkar tisdag', () => {
    expect(policy.genderMainDays).toEqual({ F: ['mon'], P: ['tue'] });
    const info = mainDayInfo(policy);
    expect(isMainDayViolation(info, 'F', 'mon')).toBe(false);
    expect(isMainDayViolation(info, 'F', 'tue')).toBe(true);
    expect(isMainDayViolation(info, 'P', 'mon')).toBe(true);
    expect(isMainDayViolation(info, 'P', 'tue')).toBe(false);
    expect(isMainDayViolation(info, 'P', 'thu')).toBe(false); // övriga dagar delas
    expect(isMainDayViolation(info, 'X', 'mon')).toBe(false); // neutralt lag
  });

  test('blockReport räknar pass på fel huvuddag, per grupp', () => {
    const s = mkState({
      halls: [sundis(every(ALL_DAYS, '16:00', '22:00'))],
      teams: [team('F5', 5, 'F'), team('P5', 5, 'P'), team('X5', 5, 'X'), team('P9', 9, 'P')],
    });
    const sch = [
      e('F5', 'tue', '16:00', '17:00'), // fel
      e('F5', 'fri', '16:00', '17:00'),
      e('P5', 'tue', '17:00', '18:00'),
      e('P5', 'fri', '17:00', '18:00'),
      e('X5', 'mon', '16:00', '17:00'),
      e('P9', 'mon', '19:00', '20:00', 'A', { kind: 'extra' }), // fel (extratid)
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

describe('brutna block (flick- och pojklag direkt efter varandra)', () => {
  const s = () =>
    mkState({
      halls: [sundis(every(ALL_DAYS, '16:00', '22:00'))],
      teams: [team('F7', 7, 'F'), team('F8', 8, 'F'), team('P7', 7, 'P'), team('P8', 8, 'P'), team('X8', 8, 'X')],
    });

  test('byten räknas per halva mellan angränsande pass, helplan i båda halvorna', () => {
    const sch = [
      e('F7', 'thu', '19:00', '20:00', 'A'),
      e('P7', 'thu', '20:00', '21:00', 'A'), // byte i A
      e('F8', 'thu', '19:00', '20:00', 'B'),
      e('X8', 'thu', '20:00', '21:00', 'B'), // X hoppas över
      e('P8', 'thu', '21:00', '22:00', 'full'), // A: P7→P8 inget byte; B: F8→P8 byte
    ];
    const r = blockReport(s(), sch);
    expect(r.genderSwitches).toBe(2);
    expect(r.perDay.sundis.thu.genderSwitches).toBe(2);
    expect(r.perDay.sundis.thu.lanes.A).toEqual(['19:00–20:00 F7', '20:00–21:00 P7', '21:00–22:00 P8']);
  });

  test('block av samma kön ger inga byten', () => {
    const sch = [
      e('F7', 'thu', '19:00', '20:00', 'A'),
      e('F8', 'thu', '20:00', '21:00', 'A'),
      e('P7', 'thu', '19:00', '20:00', 'B'),
      e('P8', 'thu', '20:00', '21:00', 'B'),
    ];
    expect(blockReport(s(), sch).genderSwitches).toBe(0);
  });
});

describe('improveSchedule (lokal sökning)', () => {
  // Mellanstadiet: ett pass mån/tis före 19 och ett på fredag. Start: flickor och pojkar huller om buller.
  function setup() {
    const s = mkState({
      halls: [sundis(every(['mon', 'tue', 'fri'], '16:00', '19:00'))],
      teams: [team('F4', 4, 'F'), team('F5', 5, 'F'), team('F6', 6, 'F'), team('P4', 4, 'P'), team('P5', 5, 'P'), team('P6', 6, 'P')],
    });
    const mt = [{ days: ['mon', 'tue'], to: '19:00' }];
    const fr = [{ days: ['fri'], to: '19:00' }];
    const mk = (teamId, day, f, half, tiers) => ({ id: `${teamId}-${day}`, hall: 'sundis', day, f: parseTime(f), t: parseTime(f) + 60, half, teamId, kind: 'policy', locked: false, tiers: [tiers] });
    const entries = [
      mk('P4', 'mon', '16:00', 'A', mt),
      mk('F4', 'mon', '17:00', 'A', mt),
      mk('P5', 'mon', '18:00', 'B', mt),
      mk('F5', 'tue', '16:00', 'B', mt),
      mk('P6', 'tue', '17:00', 'A', mt),
      mk('F6', 'tue', '18:00', 'A', mt),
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

  test('flickor flyttas till måndag, pojkar till tisdag, i block – utan att lämna tidsfönstren', () => {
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

  test('låsta pass och pass utan fönster rörs inte; deterministiskt per seed', () => {
    const run = (seed) => {
      const { s, entries } = setup();
      entries[0].locked = true; // P4 måndag låst
      improveSchedule({ state: s, entries, rng: mulberry32(seed) });
      return entries;
    };
    const a = run(7);
    expect(a[0]).toMatchObject({ teamId: 'P4', day: 'mon', f: parseTime('16:00'), half: 'A' });
    expect(run(7)).toEqual(a);
  });
});

describe('grunddata 2026/27: huvuddag och block', () => {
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

  test('policyuppfyllelsen är oförändrad: alla 20 lag ok, inga fel, inget oplacerat', () => {
    expect(best.report).toHaveLength(20);
    expect(best.report.filter((r) => r.status === 'missing')).toEqual([]);
    expect(best.unplaced).toEqual([]);
    const v = validate(state, best.schedule);
    expect(v.filter((x) => x.severity === 'error')).toEqual([]);
    expect(v.filter((x) => x.severity === 'warning').length).toBeLessThanOrEqual(BASELINE.warnings);
  });

  test('mellanstadiet: 0 pass på fel huvuddag (flickor måndag, pojkar tisdag)', () => {
    const r = blockReport(state, best.schedule);
    expect(r.mainDayViolationsByGroup['ak4-6'] ?? 0).toBe(0);
    for (const id of ['F16', 'F15', 'F14']) {
      expect(best.schedule.filter((e) => e.teamId === id && (e.day === 'mon' || e.day === 'tue')).map((e) => e.day)).toEqual(['mon']);
    }
    for (const id of ['P15/16', 'P14']) {
      expect(best.schedule.filter((e) => e.teamId === id && (e.day === 'mon' || e.day === 'tue')).map((e) => e.day)).toEqual(['tue']);
    }
  });

  test('klart färre pass på fel huvuddag och brutna block än före förbättringen', () => {
    const r = blockReport(state, best.schedule);
    // 11 → 7 och 12 → 7. Färre än 7 på fel huvuddag går bara om öppen verksamhet på söndag kväll
    // trängs undan (nivå 1); åk 3 F17 måste ligga tisdag eftersom fredag 16–19 är full.
    expect(r.mainDayViolations).toBeLessThanOrEqual(BASELINE.mainDayViolations - 4);
    expect(r.genderSwitches).toBeLessThanOrEqual(BASELINE.genderSwitches - 4);
  });

  test('alla varianter: inga fel, alla policypass, och fortfarande under ~2 s', () => {
    expect(ms).toBeLessThan(2000);
    for (const v of variants) {
      expect(validate(state, v.schedule).filter((x) => x.severity === 'error')).toEqual([]);
      expect(v.report.filter((r) => r.status === 'missing')).toEqual([]);
    }
  });

  test('generate är deterministiskt per seed även med lokal sökning', () => {
    expect(generate(state, { seed: 42 })).toEqual(generate(state, { seed: 42 }));
  });
});
