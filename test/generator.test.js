import { describe, test, expect, beforeAll } from 'vitest';
import policy from '../policy/policy.json';
import seedData from '../data/sasong-2026-2027.json';
import { normalizeState, createEmptyState, parseTime, groupOf } from '../src/core/model.js';
import { generate, generateVariants, scoreSchedule } from '../src/core/generator.js';
import { validate, teamReport } from '../src/core/validate.js';
import { mulberry32 } from '../src/core/rng.js';

// ---------- hjälpfunktioner ----------

const ALL_DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

function sundis(avail) {
  return { id: 'sundis', name: 'Sundis', halves: 2, slotMinutes: 30, availability: avail };
}
function skolan(avail) {
  return { id: 'sunderbyskolan', name: 'Sunderbyskolan', halves: 1, slotMinutes: 30, availability: avail };
}
const every = (days, from, to) => days.map((day) => ({ day, from, to }));

/** Lag i given årskurs säsongen 2026/27. */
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

function grunddata() {
  return normalizeState(structuredClone(seedData));
}

// ---------- slump ----------

describe('rng', () => {
  test('mulberry32 är deterministisk och ger tal i [0, 1)', () => {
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

// ---------- grunddata 2026/27 ----------

describe('grunddata 2026/27', () => {
  let state;
  let variants;
  let best;
  let ms;
  beforeAll(() => {
    state = grunddata();
    const t0 = performance.now();
    variants = generateVariants(state, { count: 10 });
    ms = performance.now() - t0;
    best = variants[0];
  });

  test('samma seed ger identiskt resultat', () => {
    const a = generate(state, { seed: 123 });
    const b = generate(state, { seed: 123 });
    expect(a).toEqual(b);
  });

  test('olika seeds kan ge olika scheman', () => {
    const sigs = new Set();
    for (let seed = 1; seed <= 10; seed++) {
      sigs.add(JSON.stringify(generate(state, { seed }).schedule.map((e) => [e.teamId, e.day, e.from, e.half])));
    }
    expect(sigs.size).toBeGreaterThan(1);
  });

  test('generateVariants: 10 varianter under ~2 s, sorterade på poäng', () => {
    expect(variants).toHaveLength(10);
    expect(ms).toBeLessThan(2000);
    for (let i = 1; i < variants.length; i++) {
      expect(variants[i - 1].score).toBeGreaterThanOrEqual(variants[i].score);
    }
    // varianten kan återskapas från sitt seed
    expect(generate(state, { seed: best.seed })).toEqual(best);
  });

  test('validate ger inga fel (krockar, hallens tider, max 1 pass/dag) för någon variant', () => {
    for (const v of variants) {
      const errors = validate(state, v.schedule).filter((x) => x.severity === 'error');
      expect(errors).toEqual([]);
    }
    for (let seed = 1; seed <= 30; seed++) {
      const r = generate(state, { seed });
      expect(validate(state, r.schedule).filter((x) => x.severity === 'error')).toEqual([]);
    }
  });

  test('varje lag får sina policypass i bästa varianten', () => {
    const missing = best.report.filter((r) => r.status === 'missing');
    expect(missing).toEqual([]);
    expect(best.unplaced).toEqual([]);
  });

  test('de flesta seeds ger alla policypass (reparation fungerar)', () => {
    let ok = 0;
    for (let seed = 1; seed <= 20; seed++) {
      if (generate(state, { seed }).report.every((r) => r.status !== 'missing')) ok++;
    }
    expect(ok).toBeGreaterThanOrEqual(18);
  });

  test('låsta bokningar respekteras (fredag 19–22 matchtid)', () => {
    for (const e of best.schedule) {
      if (e.hall === 'sundis' && e.day === 'fri') expect(parseTime(e.to)).toBeLessThanOrEqual(parseTime('19:00'));
      if (e.hall === 'sundis') expect(e.day).not.toBe('sat');
    }
  });

  test('förskoleklass–åk 2 tränar en gång i Sunderbyskolan på vardag', () => {
    for (const id of ['F20', 'P20', 'F19', 'P19', 'F18', 'P18']) {
      const es = teamEntries(best.schedule, id);
      expect(es).toHaveLength(1);
      expect(es[0].hall).toBe('sunderbyskolan');
      expect(es[0].half).toBe('full');
      expect(['mon', 'tue', 'wed', 'thu', 'fri']).toContain(es[0].day);
      expect(mins(es[0])).toBe(60);
    }
  });

  test('åk 3 bara tisdag 17–18 eller fredag 16–17, halvplan', () => {
    for (const id of ['F17', 'P17']) {
      const es = policyEntries(best.schedule, id);
      expect(es).toHaveLength(1);
      const e = es[0];
      expect(['A', 'B']).toContain(e.half);
      expect([`tue 17:00 18:00`, `fri 16:00 17:00`]).toContain(`${e.day} ${e.from} ${e.to}`);
    }
  });

  test('mellanstadiet: en tid mån/tis och en fredag, båda före 19', () => {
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

  test('alla lag med rätt till helplan får ett helplanspass 20–22 på vardag/söndag kväll', () => {
    for (const id of ['F11/12', 'P11/12', 'F10', 'P09/10', 'Damlaget']) {
      const full = teamEntries(best.schedule, id).filter((e) => e.half === 'full' && e.hall === 'sundis');
      expect(full.length).toBeGreaterThanOrEqual(1);
      expect(parseTime(full[0].from)).toBeGreaterThanOrEqual(parseTime('20:00'));
    }
  });

  test('öppen verksamhet på söndag kväll ligger kvar på sin tid', () => {
    const open = best.schedule.filter((e) => e.kind === 'open');
    expect(open.map((e) => `${e.day} ${e.from}-${e.to} ${e.half}`).sort()).toEqual([
      'sun 19:00-20:00 B',
      'sun 20:00-22:00 full',
    ]);
  });

  test('högstadiet och äldre: de yngsta (åk 7) flyttas före 19 först', () => {
    const before19 = (id) =>
      policyEntries(best.schedule, id).filter((e) => parseTime(e.from) < parseTime('19:00')).length;
    const ak7 = before19('F13') + before19('P13');
    const older = ['F11/12', 'P11/12', 'F10', 'P09/10', 'Damlaget'].reduce((n, id) => n + before19(id), 0);
    expect(ak7).toBeGreaterThan(older);
  });

  test('teamReport täcker alla lag', () => {
    expect(best.report.map((r) => r.teamId).sort()).toEqual(state.teams.map((t) => t.id).sort());
  });
});

// ---------- låsta pass ----------

describe('låsta pass', () => {
  test('låst lagpass behålls orört och räknas mot policyn', () => {
    const locked = {
      id: 'lock1', hall: 'sundis', day: 'thu', from: '16:00', to: '17:00', half: 'B',
      teamId: 'A7', kind: 'policy', locked: true, manual: true, label: 'Låst',
    };
    const s = mkState({
      halls: [sundis(every(['mon', 'tue', 'thu'], '16:00', '22:00'))],
      teams: [team('A7', 7)],
      schedule: [locked, { id: 'olast', hall: 'sundis', day: 'mon', from: '19:00', to: '20:00', half: 'A', teamId: 'A7', kind: 'policy', locked: false }],
    });
    const r = generate(s, { seed: 1 });
    expect(r.schedule).toContainEqual(locked);
    expect(r.schedule.find((e) => e.id === 'olast')).toBeUndefined();
    expect(policyEntries(r.schedule, 'A7')).toHaveLength(3);
    expect(teamEntries(r.schedule, 'A7').filter((e) => e.day === 'thu')).toHaveLength(1);
  });

  test('låsta bokningar blockerar båda halvorna vid half full', () => {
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

// ---------- tidsfönster och regler ----------

describe('tidsfönster och hårda regler', () => {
  test('helgregeln: lag med ≤ 2 träningar får inget lör/sön före 19', () => {
    const s = mkState({
      halls: [sundis(every(ALL_DAYS, '09:00', '22:00'))],
      teams: [senior('S2', { sessions: 2 }), senior('S2b', { sessions: 2, gender: 'P' })],
    });
    for (let seed = 1; seed <= 20; seed++) {
      const r = generate(s, { seed });
      for (const e of r.schedule.filter((x) => x.teamId)) {
        if (e.day === 'sat' || e.day === 'sun') expect(parseTime(e.from)).toBeGreaterThanOrEqual(parseTime('19:00'));
      }
    }
  });

  test('helgregeln: lag med 2 träningar blir hellre utan än tränar helg före 19', () => {
    const s = mkState({
      halls: [sundis([{ day: 'mon', from: '19:00', to: '20:00' }, { day: 'sun', from: '10:00', to: '18:00' }])],
      teams: [senior('S2', { sessions: 2 })],
    });
    const r = generate(s, { seed: 1 });
    expect(policyEntries(r.schedule, 'S2')).toHaveLength(1);
    expect(r.unplaced.map((u) => u.teamId)).toEqual(['S2']);
    expect(r.unplaced[0].reason).toMatch(/S2/);
  });

  test('max ett pass per lag och dag', () => {
    const s = mkState({
      halls: [sundis(every(['mon'], '16:00', '22:00'))],
      teams: [team('A9', 9)],
    });
    const r = generate(s, { seed: 1 });
    expect(teamEntries(r.schedule, 'A9')).toHaveLength(1);
    expect(r.report.find((x) => x.teamId === 'A9').status).toBe('missing');
  });

  test('åk 3 hamnar aldrig utanför tis 17–18 / fre 16–17 även om hallen är tom', () => {
    const s = mkState({
      halls: [sundis(every(ALL_DAYS, '08:00', '22:00'))],
      teams: [team('T3', 3, { declinesExtras: true })],
    });
    for (let seed = 1; seed <= 20; seed++) {
      const [e] = generate(s, { seed }).schedule;
      expect([`tue 17:00 18:00`, `fri 16:00 17:00`]).toContain(`${e.day} ${e.from} ${e.to}`);
    }
  });

  test('starttider ligger på hallens 30-minutersgräns', () => {
    const r = generate(grunddata(), { seed: 5 });
    for (const e of r.schedule) expect(parseTime(e.from) % 30).toBe(0);
  });

  test('högstadiet får tid före 19 (fredag i första hand) när kvällen är full', () => {
    const s = mkState({
      halls: [sundis([...every(['mon', 'tue', 'fri'], '16:00', '19:00'), { day: 'thu', from: '19:00', to: '20:00' }])],
      teams: [team('A9', 9, { declinesExtras: true })],
    });
    const r = generate(s, { seed: 2 });
    const es = policyEntries(r.schedule, 'A9');
    expect(es).toHaveLength(3);
    const days = es.map((e) => e.day);
    expect(days).toContain('thu'); // efter 19 i första hand
    expect(days).toContain('fri'); // sedan fredag 16–19
    expect(days.filter((d) => d === 'mon' || d === 'tue')).toHaveLength(1);
  });
});

// ---------- helplan ----------

describe('helplan', () => {
  const halls = [sundis(every(['mon', 'tue', 'thu'], '16:00', '22:00'))];

  test('kräver squadSize ≥ 12', () => {
    for (const [size, expected] of [[11, 0], [null, 0], [12, 1]]) {
      const s = mkState({ halls, teams: [team('A9', 9, { squadSize: size, declinesExtras: true })] });
      const r = generate(s, { seed: 1 });
      expect(teamEntries(r.schedule, 'A9').filter((e) => e.half === 'full')).toHaveLength(expected);
      expect(policyEntries(r.schedule, 'A9')).toHaveLength(3);
    }
  });

  test('21–22 fylls innan 20–21, äldsta laget först', () => {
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

  test('helplanspasset räknas som ett av policypassen', () => {
    const s = mkState({ halls, teams: [team('A9', 9, { squadSize: 12, declinesExtras: true })] });
    const r = generate(s, { seed: 4 });
    const rep = r.report.find((x) => x.teamId === 'A9');
    expect(rep.policySessions).toBe(3);
    expect(rep.fullCourt).toBe(true);
    expect(rep.status).toBe('ok');
  });
});

// ---------- rundor ----------

describe('grundtilldelning i rundor', () => {
  test('alla får sin första tid före någons andra, äldst först inom rundan', () => {
    // 4 halvplanspass totalt (mån och tis 19–20, A/B)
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

  test('när det bara finns två pass går de till de två äldsta', () => {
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
    skolan(every(['mon', 'tue', 'wed', 'thu', 'sun'], '16:00', '20:00')),
  ];

  test('fsk–åk 2 får ett pass på vardag', () => {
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

  test('extratid där bara till lag som bekräftat, räknas inte som policypass', () => {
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

  test('yngst först när Sunderbyskolan bara har en extratid kvar', () => {
    const s = mkState({
      halls: [sundis(every(['mon', 'tue', 'fri'], '16:00', '19:00')), skolan([{ day: 'thu', from: '16:00', to: '17:00' }])],
      teams: [team('M5', 5, { wantsSunderbyskolanExtra: true }), team('T3', 3, { wantsSunderbyskolanExtra: true, gender: 'P' })],
    });
    const r = generate(s, { seed: 1 });
    const extra = r.schedule.filter((e) => e.hall === 'sunderbyskolan');
    expect(extra.map((e) => e.teamId)).toEqual(['T3']);
  });
});

// ---------- öppen verksamhet ----------

describe('öppen verksamhet', () => {
  test('placeras på sin tid om den är ledig, annars unplaced', () => {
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

  test('lagens policypass går före öppen verksamhet, men lagen undviker dess tid om de kan', () => {
    const s = mkState({
      halls: [sundis(every(['mon', 'sun'], '19:00', '20:00'))],
      openActivities: [{ id: 'o1', label: 'Öppen hall', hall: 'sundis', day: 'sun', from: '19:00', to: '20:00', half: 'full' }],
      teams: [senior('SEN', { sessions: 1, declinesExtras: true })],
    });
    const r = generate(s, { seed: 1 });
    expect(policyEntries(r.schedule, 'SEN')[0].day).toBe('mon');
    expect(r.schedule.filter((e) => e.kind === 'open')).toHaveLength(1);

    const s2 = mkState({ ...s, teams: [senior('SEN', { sessions: 2, declinesExtras: true })] });
    const r2 = generate(s2, { seed: 1 });
    expect(policyEntries(r2.schedule, 'SEN')).toHaveLength(2);
    expect(r2.unplaced.map((u) => u.activityId)).toEqual(['o1']);
  });
});

// ---------- extratider ----------

describe('extratider', () => {
  const roomy = [sundis(every(['mon', 'tue', 'wed', 'thu', 'fri'], '16:00', '22:00'))];

  test('åk 9 får först två 90-minuterspass', () => {
    const s = mkState({ halls: roomy, teams: [team('A9', 9)] });
    const r = generate(s, { seed: 1 });
    const es = policyEntries(r.schedule, 'A9');
    expect(es).toHaveLength(3);
    expect(es.filter((e) => mins(e) === 90)).toHaveLength(2);
    expect(r.report.find((x) => x.teamId === 'A9').status).toBe('extra');
  });

  test('inget tak: lag får ytterligare pass men loopen terminerar och max 1/dag gäller', () => {
    const s = mkState({ halls: roomy, teams: [senior('S', { sessions: 1 }), team('A7', 7, { gender: 'P', sessions: 1 })] });
    const r = generate(s, { seed: 1 });
    const extra = r.schedule.filter((e) => e.kind === 'extra');
    expect(extra.length).toBeGreaterThan(0);
    // lag med 1–2 träningar får inga extrapass som ger dagar i rad
    for (const id of ['S', 'A7']) {
      const idx = teamEntries(r.schedule, id).map((e) => ALL_DAYS.indexOf(e.day)).sort();
      for (let i = 1; i < idx.length; i++) expect(idx[i] - idx[i - 1]).toBeGreaterThan(1);
    }
    expect(validate(s, r.schedule).filter((v) => v.severity === 'error')).toEqual([]);
  });

  test('declinesExtras respekteras', () => {
    const s = mkState({ halls: roomy, teams: [team('A9', 9, { declinesExtras: true }), team('B9', 9, { gender: 'P' })] });
    const r = generate(s, { seed: 1 });
    expect(teamEntries(r.schedule, 'A9').every((e) => e.kind === 'policy' && mins(e) === 60)).toBe(true);
    expect(teamEntries(r.schedule, 'A9')).toHaveLength(3);
    expect(teamEntries(r.schedule, 'B9').some((e) => e.kind === 'extra' || mins(e) === 90)).toBe(true);
  });

  test('lag som avstått tider får färre policypass och inga extratider', () => {
    const s = mkState({ halls: roomy, teams: [team('A9', 9, { declinedSessions: 1 })] });
    const r = generate(s, { seed: 1 });
    const es = teamEntries(r.schedule, 'A9');
    expect(es).toHaveLength(2);
    expect(es.every((e) => e.kind === 'policy' && mins(e) === 60)).toBe(true);
    expect(r.report[0]).toMatchObject({ required: 2, policySessions: 2, status: 'ok' });
  });

  test('åk 8 får helplan som extratid (stor trupp), åk 7 med liten trupp inte', () => {
    const s = mkState({
      halls: [sundis(every(['mon', 'tue', 'wed', 'thu'], '19:00', '22:00'))],
      teams: [team('A8', 8, { squadSize: 14 }), team('A7', 7, { squadSize: 8, gender: 'P' })],
    });
    const r = generate(s, { seed: 1 });
    expect(teamEntries(r.schedule, 'A8').filter((e) => e.half === 'full')).toHaveLength(1);
    expect(teamEntries(r.schedule, 'A7').filter((e) => e.half === 'full')).toHaveLength(0);
  });

  test('extratider följer turordningen: åk 9 före åk 7 när bara en tid finns', () => {
    // Båda lagen har sitt enda policypass låst på torsdag. Kvar finns bara måndag 19–20 halva A.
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

// ---------- poäng ----------

describe('poäng', () => {
  test('saknade policypass ger lägre poäng', () => {
    const s = grunddata();
    const r = generate(s, { seed: 1 });
    const fewer = r.schedule.filter((e) => e !== r.schedule.find((x) => x.teamId === 'F13' && x.kind === 'policy'));
    expect(scoreSchedule(s, fewer, [])).toBeLessThan(scoreSchedule(s, r.schedule, []));
  });

  test('generate returnerar score = scoreSchedule', () => {
    const s = grunddata();
    const r = generate(s, { seed: 9 });
    expect(r.score).toBeCloseTo(scoreSchedule(s, r.schedule, r.unplaced));
  });

  test('träningsblock: lag av samma kön i följd ger högre poäng än utspritt', () => {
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

test('groupOf för grunddata stämmer med förväntningar (sanity)', () => {
  const s = grunddata();
  const g = (id) => groupOf(s.teams.find((t) => t.id === id), s.policy, s.seasonStartYear).id;
  expect(g('P15/16')).toBe('ak4-6');
  expect(g('F11/12')).toBe('ak9');
  expect(g('Damlaget')).toBe('senior');
  expect(teamReport(s, []).every((r) => r.status === 'missing')).toBe(true);
});
