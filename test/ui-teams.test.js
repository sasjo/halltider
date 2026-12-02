// @vitest-environment jsdom
import { describe, test, expect, vi } from 'vitest';
import policy from '../policy/policy.json';
import { renderTeams } from '../src/ui/teamsView.js';

const mk = () => {
  const state = {
    policy, seasonStartYear: 2026, halls: [{ id: 'sundis', name: 'Sundis' }, { id: 'sunderbyskolan', name: 'Sunderbyskolan' }],
    schedule: [],
    teams: [
      { id: 'p13', name: 'P13', gender: 'P', birthYears: [2013] },
      { id: 'f8', name: 'F8', gender: 'F', birthYears: [2018] },
      { id: 'tom', name: 'Tomt', gender: 'F' },
    ],
  };
  return { state, touch: vi.fn(), toast: vi.fn() };
};

describe('lagtabell', () => {
  test('sorterad med mellanrubriker, utan id-kolumn, state.teams orörd', () => {
    const ctx = mk();
    const el = renderTeams(ctx);
    const heads = [...el.querySelectorAll('tr.group-heading')].map((r) => r.textContent);
    expect(heads).toEqual(['Förskoleklass – åk 2 · Sunderbyskolan · 1 × 60 min', 'Åk 7 · Sundis · 3 × 60 min', 'Saknar åldersgrupp']);
    expect([...el.querySelectorAll('thead th')].map((t) => t.textContent)).not.toContain('Id');
    expect(ctx.state.teams.map((t) => t.id)).toEqual(['p13', 'f8', 'tom']);
    expect(el.querySelector('.warning')).not.toBeNull();
  });
  test('Lägg till lag skapar id från namn', () => {
    const ctx = mk();
    globalThis.prompt = () => 'F11/12';
    renderTeams(ctx).querySelector('button.primary').click();
    expect(ctx.state.teams.at(-1).id).toBe('f11-12');
  });
});
