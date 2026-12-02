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
  test('Lägg till lag skapar id från namn (via appens egen dialog)', async () => {
    const ctx = mk();
    document.body.append(renderTeams(ctx));
    document.querySelector('button.primary').click();
    const input = document.querySelector('.modal input');
    expect(input).not.toBeNull();
    input.value = 'F11/12';
    document.querySelector('.modal [data-ok]').click();
    await new Promise((r) => setTimeout(r, 0));
    expect(ctx.state.teams.at(-1).id).toBe('f11-12');
    document.body.innerHTML = '';
  });
});
