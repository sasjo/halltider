// Checks that policy.json (which drives the app) and the policy text say the same thing.
import { test, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import policy from '../policy/policy.json';

const md = readFileSync(new URL('../docs/halltidspolicy.md', import.meta.url), 'utf8');
const row = (name) => md.split('\n').find((l) => l.startsWith(`| ${name} |`));
const g = (id) => policy.groups.find((x) => x.id === id);

test('squad limit for full court', () => {
  expect(md).toContain(`minst ${policy.fullCourtMinSquad} spelare`);
});

test.each([
  ['Förskoleklass – åk 2', 'fsk-ak2'],
  ['Åk 3', 'ak3'],
  ['Åk 4–6', 'ak4-6'],
  ['Åk 7', 'ak7'],
  ['Åk 8', 'ak8'],
  ['Åk 9', 'ak9'],
])('%s: number of trainings and length', (name, id) => {
  expect(row(name)).toContain(`${g(id).sessions} × ${g(id).minutes} min`);
});

test('upper secondary/senior: 2 or 3', () => {
  expect(row('Gymnasie/senior')).toContain(`${g('senior').sessionsOptions.join(' eller ')} × 60 min`);
});

test('the weekend rule: no weekend at all for teams with 1–2 trainings', () => {
  expect(policy.weekendRule).toEqual({ days: ['sat', 'sun'], appliesToTeamsWithMaxSessions: 2 });
  expect(md).toContain('Lag med 1–2 träningar per vecka får **inga tider på helger**');
  expect(md).toContain('Helgtider, även söndag kväll, går bara till lag med 3 eller fler träningar.');
});

test('main day per gender', () => {
  expect(policy.genderMainDays).toEqual({ F: ['mon'], P: ['tue'] });
  expect(md).toContain('Flicklagen har **måndag** och pojklagen **tisdag** som huvuddag');
});

test('girls and boys in the same grade take turns picking first', () => {
  expect(policy.firstPickSameGrade).toEqual({ oddStartYear: 'F', evenStartYear: 'P' });
  expect(md).toContain('flicklaget säsonger som börjar ett udda år, pojklaget säsonger som börjar ett jämnt år');
});

test('policy sessions take precedence over preferences', () => {
  expect(md).toContain('policytiderna går alltid först');
});

test('grade 3: Monday, Tuesday or Friday 17–18', () => {
  expect(g('ak3').windows).toEqual([{ days: ['mon', 'tue', 'fri'], from: '17:00', to: '18:00' }]);
  expect(row('Åk 3')).toContain('Måndag, tisdag eller fredag 17–18');
});

test('grades 4–6: at most one of the sessions 16–17', () => {
  expect(g('ak4-6').earlyLimit).toEqual({ from: '16:00', to: '17:00', maxSessions: 1 });
  expect(row('Åk 4–6')).toContain('Högst en av tiderna 16–17');
});

test('grade 8: 3 × 60 with one full court, no 90 minutes; grade 9 and senior keep 90 minutes', () => {
  expect(g('ak8').longSessions).toBeUndefined();
  expect(g('ak8').fullCourtSessions).toBe(1);
  expect(g('ak8').fullCourtWindows).toEqual(g('ak9').fullCourtWindows);
  expect(row('Åk 8')).toContain('3 × 60 min | Sundis, varav 1 helplan*');
  expect(row('Åk 8')).not.toContain('90');
  for (const id of ['ak9', 'senior']) expect(g(id).longSessions).toEqual({ count: 2, minutes: 90 });
  expect(md).toContain('Två av passen förlängs till 90 min, för åk 9 och äldre');
});

test('extra full court only for grade 7', () => {
  expect(policy.groups.filter((x) => x.extraFullCourt).map((x) => x.id)).toEqual(['ak7']);
  expect(md).toContain('2. Åk 7 får en helplan.');
});

test('very large groups: preschool class–grade 2 may move to a half court in Sundis, last of all', () => {
  expect(policy.largeGroups).toEqual({
    moreThanPlayers: 20, groups: ['fsk-ak2'], hall: 'sundis', windows: [{ days: ['mon', 'tue', 'wed', 'thu', 'fri'], to: '19:00' }],
  });
  expect(md).toContain('7. **Mycket stora grupper.** Ett lag i förskoleklass – åk 2 som bara tränar i Sunderbyskolan och har fler än 20 spelare i truppen erbjuds att flytta sin träning till en halvplan i Sundis i mån av plats.');
  expect(md).toContain('vardagar före 19');
  expect(md.indexOf('**Extratider i Sundis.**')).toBeLessThan(md.indexOf('**Mycket stora grupper.**'));
  expect(md).not.toContain('Undantaget är extra tider');
});

test('process: hall-time manager and a working group that drafts the schedule', () => {
  expect(md).toContain('**Halltidsansvarig.** Sektionsstyrelsen utser en halltidsansvarig, förslagsvis en styrelseledamot.');
  expect(md).toContain('RBOK');
  expect(md).toContain('en arbetsgrupp på högst 4 personer, där halltidsansvarig ingår');
  expect(md).not.toMatch(/hallansvarig/i);
});

test('extra time: 90-minute extensions first, but after the preferences', () => {
  expect(md).toContain('Alla lag som har rätt till 90 min får sina förlängningar innan något lag får helplan eller ytterligare pass.');
  expect(md).toContain('Ett block hålls hellre ihop än att ett pass förlängs.');
});

test('grades 7–9: preferably after 18, otherwise before 18 (Friday first)', () => {
  for (const id of ['ak7', 'ak8', 'ak9']) {
    expect(g(id).windows.every((w) => w.from === '18:00' && !w.to), id).toBe(true);
    expect(g(id).fallbackWindows.every((w) => w.from === '16:00' && w.to === '18:00'), id).toBe(true);
    expect(g(id).fallbackWindows[0].days, id).toEqual(['fri']);
  }
  for (const name of ['Åk 7', 'Åk 8', 'Åk 9']) expect(row(name)).toContain('I första hand efter 18');
  expect(md).toContain('"I första hand efter 18" betyder att laget får tid före 18 om det inte ryms efter 18, i första hand fredag 16–18.');
  expect(md).not.toContain('I första hand efter 19');
});

test('grades 7–9: the generator tries after 19 first, since 18–19 is shared with grades 4–6', () => {
  for (const id of ['ak7', 'ak8', 'ak9']) expect(g(id).firstTryWindows, id).toEqual([{ days: g(id).windows[0].days, from: '19:00' }]);
  expect(g('ak4-6').sessionWindows[1]).toEqual([{ days: ['fri'], to: '19:00' }]);
});

test('grades 4–6: the Monday or Tuesday session before 18, the Friday session before 19', () => {
  expect(g('ak4-6').sessionWindows[0]).toEqual([{ days: ['mon', 'tue'], to: '18:00' }]);
  expect(row('Åk 4–6')).toContain('En tid måndag eller tisdag före 18, en tid fredag före 19. Högst en av tiderna 16–17');
});

test('Sunderbyskolan: preschool class–grade 2 first, then extra time oldest first, as in Sundis', () => {
  expect(policy.sunderbyskolanExtraOrder).toEqual(['ak4-6', 'ak3']);
  expect(md).toContain('Tider som blir över erbjuds mellanstadiet och åk 3, äldsta laget först, precis som i Sundis.');
  expect(md).not.toContain('de yngsta först. De delas bara ut');
  expect(md).toContain('**Tidiga tider väljs före sena.** I lottningen fylls de tidigaste tiderna först, och de yngsta lagen får de tidigaste tiderna.');
  expect(md).toContain('Tiderna i Sunderbyskolan kan sedan bytas manuellt.');
});

test('the draw in Sundis: late times before early ones', () => {
  expect(md).toContain('**Sena tider väljs före tidiga.** Varje lag tar den senaste lediga tiden inom sitt tidsfönster den dag det väljer.');
  expect(md).toContain('Ett lag i åk 4–6 som väljer fredag får alltså 18–19 om den tiden är ledig, annars 17–18 och sist 16–17.');
});

test('grade 7: at most one session before 18', () => {
  expect(g('ak7').earlyLimit).toEqual({ to: '18:00', maxSessions: 1 });
  expect(row('Åk 7')).toContain('I första hand efter 18. Högst en tid före 18');
});

test('waiving sessions: the board sets the sessions in Sundis from the team\'s total training per week', () => {
  expect(md).toContain('Sektionsstyrelsen bestämmer hur många träningar ett lag har rätt till i Sundis utifrån hur många gånger laget totalt tränar per vecka.');
});

test('registration covers merged teams and several facilities', () => {
  expect(md).toContain('om laget är sammanslaget med en annan klubb och om träningarna kommer att ske i flera anläggningar');
});

test('two steps: the base schedule is settled before the extra time and is not changed by it', () => {
  expect(md).toContain('**Grundschemat fastställs först.**');
  expect(md).toContain('Ingen policytid flyttas för att ge plats för en extratid.');
});
