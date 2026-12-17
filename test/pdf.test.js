import { test, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { buildSchedulePdf } from '../src/pdf/schedulePdf.js';
import { buildPolicyPdf } from '../src/pdf/policyPdf.js';
import { normalizeState } from '../src/core/model.js';

export function fixture() {
  return {
    app: 'halltider', version: 1, season: '2026/2027', seasonStartYear: 2026,
    halls: [
      { id: 'sundis', name: 'Sundis', halves: 2, slotMinutes: 30,
        availability: [{ day: 'mon', from: '16:00', to: '22:00' }, { day: 'tue', from: '16:00', to: '22:00' }, { day: 'fri', from: '16:00', to: '22:00' }, { day: 'sun', from: '10:00', to: '16:00' }, { day: 'sun', from: '19:00', to: '22:00' }] },
      { id: 'skolan', name: 'Sunderbyskolan', halves: 1, slotMinutes: 30,
        availability: [{ day: 'mon', from: '16:00', to: '17:00' }, { day: 'tue', from: '16:00', to: '20:00' }] },
    ],
    lockedBookings: [{ id: 'm1', hall: 'sundis', day: 'fri', from: '19:00', to: '22:00', half: 'full', label: 'Matchtid', kind: 'match' }],
    openActivities: [{ id: 'o1', label: 'BYN Motion', hall: 'sundis', day: 'sun', from: '20:00', to: '22:00', half: 'full' }],
    teams: [
      { id: 'F20', name: 'Flickor Ett', gender: 'F', birthYears: [2020], squadSize: 10 },
      { id: 'P14', name: 'Pojkar Tva', gender: 'P', birthYears: [2014], squadSize: 14 },
      { id: 'S1', name: 'Seniorerna', gender: 'X', birthYears: [2000], squadSize: 15 },
    ],
    schedule: [
      { id: 'e1', hall: 'skolan', day: 'tue', from: '17:00', to: '18:00', half: 'full', teamId: 'F20', kind: 'policy', locked: false },
      { id: 'e2', hall: 'sundis', day: 'mon', from: '19:00', to: '20:30', half: 'A', teamId: 'P14', kind: 'policy', locked: true, manual: true },
      { id: 'e3', hall: 'sundis', day: 'mon', from: '21:00', to: '22:00', half: 'full', teamId: 'S1', kind: 'policy', locked: false },
      { id: 'e4', hall: 'sundis', day: 'tue', from: '19:00', to: '20:00', half: 'B', teamId: 'P14', kind: 'extra', locked: false },
      { id: 'e5', hall: 'sundis', day: 'sun', from: '19:00', to: '20:00', half: 'B', teamId: null, label: 'BYN Öppen hall', kind: 'open', locked: false },
    ],
    swaps: [{ id: 's1', a: 'e2', b: 'e4', note: 'Överens om bytet', at: '2026-12-01T10:00:00Z' }],
    meta: { updatedAt: '2026-12-02', version: 3 },
  };
}

const report = [
  { teamId: 'F20', groupId: 'g1', required: 1, policySessions: 1, extraSessions: 0, fullCourt: false, status: 'ok', message: 'OK' },
  { teamId: 'P14', groupId: 'g8', required: 3, policySessions: 2, extraSessions: 1, fullCourt: false, status: 'missing', message: 'Saknar en tid' },
  { teamId: 'S1', groupId: 'sen', required: 2, policySessions: 2, extraSessions: 2, fullCourt: true, status: 'extra', message: 'Extra' },
];

const text = (doc) => doc.output();

test('one page per hall plus a report page', () => {
  expect(buildSchedulePdf(fixture()).getNumberOfPages()).toBe(2);
  const doc = buildSchedulePdf(fixture(), { report });
  expect(doc.getNumberOfPages()).toBe(3);
  expect(doc.internal.pageSize.getWidth()).toBeGreaterThan(doc.internal.pageSize.getHeight());
});

test('headings, team names, labels and swaps are in the PDF', () => {
  const t = text(buildSchedulePdf(fixture(), { report }));
  expect(t).toContain('Sundis');
  expect(t).toContain('Sunderbyskolan');
  expect(t).toContain('Sunderby SK Basket 2026/2027');
  expect(t).toContain('Flickor Ett');
  expect(t).toContain('Pojkar Tva');
  expect(t).toContain('Matchtid');
  expect(t).toContain('BYN Motion');
  expect(t).toContain('Policykrav');
  expect(t).toContain('Helplan');
  expect(t).toContain('Saknar en tid');
  expect(t).toContain('Pojkar Tva');
  expect(t).toContain('byter med');
  expect(t).toContain('Överens om bytet'.replace('Ö', '\xD6'));
  expect(t).toContain('Version 3');
});

test('seed data 2026/27 with empty schedule does not throw', () => {
  const raw = JSON.parse(readFileSync(new URL('../data/sasong-2026-2027.json', import.meta.url), 'utf8'));
  const state = normalizeState(raw);
  const doc = buildSchedulePdf(state);
  expect(doc.getNumberOfPages()).toBe(state.halls.length);
  expect(() => buildSchedulePdf(state, { report: [] })).not.toThrow();
});

const md = readFileSync(new URL('../docs/halltidspolicy.md', import.meta.url), 'utf8');
const appendix = readFileSync(new URL('../docs/fordelningsregler.md', import.meta.url), 'utf8');

test('the policy PDF is at most two pages, and the appendix starts on a page of its own', () => {
  const n = buildPolicyPdf(md, { logoDataUrl }).getNumberOfPages();
  expect(n).toBeLessThanOrEqual(2);
  const doc = buildPolicyPdf(md, { logoDataUrl, appendix });
  expect(doc.getNumberOfPages()).toBeGreaterThan(n);
  const page = (i) => doc.internal.pages[i].join('\n');
  expect(page(n)).not.toContain('Bilaga:');
  expect(page(n + 1)).toContain('Bilaga:');
});

test('policy PDF contains headings but no raw markdown', () => {
  const doc = buildPolicyPdf(md, { appendix });
  expect(doc.getNumberOfPages()).toBeGreaterThan(1);
  expect(doc.internal.pageSize.getWidth()).toBeLessThan(doc.internal.pageSize.getHeight());
  const t = text(doc);
  expect(t).toContain('Halltidspolicy');
  expect(t).toContain('Policytider');
  expect(t).toContain('Preciseringar per');
  expect(t).toContain('Att avst');
  expect(t).not.toMatch(/\*\*[^*\s)][^*]*\*\*/); // no raw bold pairs
  expect(t).not.toContain('|---');
  expect(t).not.toContain('## ');
  expect(t).toContain('Sida 1');
});

const logoDataUrl = `data:image/png;base64,${readFileSync(new URL('../src/assets/byn-basket-logo-400.png', import.meta.url)).toString('base64')}`;

test('policy PDF with logo and footer does not throw', () => {
  expect(() => buildPolicyPdf(md)).not.toThrow();
  const doc = buildPolicyPdf(md, { logoDataUrl });
  const t = text(doc);
  expect(t).toContain('BYN Basket');
  expect(t).toContain('Sida 1 av');
  expect(doc.getNumberOfPages()).toBeGreaterThan(1);
});

test('footnote asterisks are kept and bold is parsed', () => {
  const t = text(buildPolicyPdf('# Titel\n\nText med **fet** och \\* markering.\n\n\\** Dubbel.\n\n| A | B |\n|---|---|\n| \\* x | y |\n'));
  expect(t).toContain('och * markering');
  expect(t).toContain('(** Dubbel');
  expect(t).toContain('(* x)');
  expect(t).not.toMatch(/\*\*fet|fet\*\*/);
});

test('schedule PDF with logo does not throw', () => {
  expect(() => buildSchedulePdf(fixture(), { report, logoDataUrl })).not.toThrow();
});

test('the schedule PDF marks extra time with + and lists it, so it is not mistaken for policy time', () => {
  const s = fixture();
  s.schedule.push({ id: 'x1', hall: 'sundis', day: 'mon', from: '20:30', to: '21:00', half: 'A', teamId: 'P14', kind: 'extra', source: 'extra', turn: 1, locked: false });
  const raw = buildSchedulePdf(normalizeState(s), { report }).output();
  expect(raw).toContain('(+ Pojkar Tva)');
  expect(raw).toContain('(Extratider)');
  expect(raw).toMatch(/Nr 1\. Pojkar Tva/);
});
