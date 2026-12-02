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

describe('team table', () => {
  test('sorted with subheadings, without id column, state.teams untouched', () => {
    const ctx = mk();
    const el = renderTeams(ctx);
    const heads = [...el.querySelectorAll('tr.group-heading')].map((r) => r.textContent);
    expect(heads).toEqual(['Förskoleklass – åk 2 · Sunderbyskolan · 1 × 60 min', 'Åk 7 · Sundis · 3 × 60 min', 'Saknar åldersgrupp']);
    expect([...el.querySelectorAll('thead th')].map((t) => t.textContent)).not.toContain('Id');
    expect(ctx.state.teams.map((t) => t.id)).toEqual(['p13', 'f8', 'tom']);
    expect(el.querySelector('.warning')).not.toBeNull();
  });
  const openAddDialog = (ctx) => {
    document.body.append(renderTeams(ctx));
    document.querySelector('button.primary').click();
    return document.querySelector('.modal');
  };

  test('Adding a team asks for name, gender and birth year', async () => {
    const ctx = mk();
    const m = openAddDialog(ctx);
    m.querySelector('input[name="name"]').value = 'F11/12';
    m.querySelector('input[name="gender"][value="F"]').checked = true;
    m.querySelector('input[name="birthYears"]').value = '2011, 2012';
    m.querySelector('[data-ok]').click();
    await new Promise((r) => setTimeout(r, 0));
    expect(ctx.state.teams.at(-1)).toMatchObject({ id: 'f11-12', name: 'F11/12', gender: 'F', birthYears: [2011, 2012] });
    document.body.innerHTML = '';
  });

  test('gender must be chosen, no preselection', async () => {
    const ctx = mk();
    const m = openAddDialog(ctx);
    expect(m.querySelector('input[name="gender"]:checked')).toBeNull();
    m.querySelector('input[name="name"]').value = 'F21';
    m.querySelector('input[name="birthYears"]').value = '2021';
    m.querySelector('[data-ok]').click();
    expect(document.querySelector('.modal .modal-error').textContent).toMatch(/Kön/);
    expect(ctx.state.teams).toHaveLength(3);
    document.body.innerHTML = '';
  });

  test('birth year or age group is required', async () => {
    const ctx = mk();
    const m = openAddDialog(ctx);
    m.querySelector('input[name="name"]').value = 'Damlaget';
    m.querySelector('input[name="gender"][value="F"]').checked = true;
    m.querySelector('[data-ok]').click();
    expect(document.querySelector('.modal .modal-error').textContent).toMatch(/[Ff]ödelseår/);
    m.querySelector('select[name="group"]').value = 'senior';
    m.querySelector('[data-ok]').click();
    await new Promise((r) => setTimeout(r, 0));
    expect(ctx.state.teams.at(-1)).toMatchObject({ name: 'Damlaget', gender: 'F', group: 'senior', birthYears: [] });
    document.body.innerHTML = '';
  });

  test('gender X is shown as Mix', () => {
    const ctx = mk();
    const opts = [...renderTeams(ctx).querySelector('tbody select').options].map((o) => [o.value, o.textContent]);
    expect(opts).toEqual([['F', 'F'], ['P', 'P'], ['X', 'Mix']]);
  });
});
