// Kontrollerar att policy.json (som styr appen) och policytexten säger samma sak.
import { test, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import policy from '../policy/policy.json';

const md = readFileSync(new URL('../docs/halltidspolicy.md', import.meta.url), 'utf8');
const row = (name) => md.split('\n').find((l) => l.startsWith(`| ${name} |`));
const g = (id) => policy.groups.find((x) => x.id === id);

test('truppgräns för helplan', () => {
  expect(md).toContain(`minst ${policy.fullCourtMinSquad} spelare`);
});

test.each([
  ['Förskoleklass – åk 2', 'fsk-ak2'],
  ['Åk 3', 'ak3'],
  ['Åk 4–6', 'ak4-6'],
  ['Åk 7', 'ak7'],
  ['Åk 8', 'ak8'],
  ['Åk 9', 'ak9'],
])('%s: antal träningar och längd', (name, id) => {
  expect(row(name)).toContain(`${g(id).sessions} × ${g(id).minutes} min`);
});

test('gymnasie/senior: 2 eller 3', () => {
  expect(row('Gymnasie/senior')).toContain(`${g('senior').sessionsOptions.join(' eller ')} × 60 min`);
});

test('helgregeln', () => {
  expect(md).toContain(`på helger före kl. ${policy.weekendRule.noTrainingBefore.slice(0, 2)}`);
});

test('huvuddag per kön', () => {
  expect(policy.genderMainDays).toEqual({ F: ['mon'], P: ['tue'] });
  expect(md).toContain('Flickor har **måndag** och pojkar **tisdag** som huvuddag');
});

test('policytider går före önskemålen', () => {
  expect(md).toContain('policytiderna går alltid först');
});
