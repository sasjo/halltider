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

test('the weekend rule', () => {
  expect(md).toContain(`på helger före kl. ${policy.weekendRule.noTrainingBefore.slice(0, 2)}`);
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

test('grade 3: Monday or Tuesday 17–18, or Friday 16–17', () => {
  expect(g('ak3').windows).toEqual([
    { days: ['mon', 'tue'], from: '17:00', to: '18:00' },
    { days: ['fri'], from: '16:00', to: '17:00' },
  ]);
  expect(row('Åk 3')).toContain('Måndag eller tisdag 17–18, eller fredag 16–17');
});

test('extra time: 90-minute extensions first, but after the preferences', () => {
  expect(md).toContain('Alla lag som har rätt till 90 min får sina förlängningar innan något lag får helplan eller ytterligare pass.');
  expect(md).toContain('Ett block hålls hellre ihop än att ett pass förlängs.');
});
