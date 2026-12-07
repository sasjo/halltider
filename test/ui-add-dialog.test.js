// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import { addSessionDialog } from '../src/ui/addDialog.js';
import { addEntry } from '../src/core/edit.js';

const sundis = { id: 'sundis', name: 'Sundis', halves: 2, slotMinutes: 30, availability: [{ day: 'mon', from: '16:00', to: '20:00' }] };
const state = {
  halls: [sundis], lockedBookings: [], openActivities: [],
  teams: [
    { id: 'a', name: 'F13', gender: 'F', birthYears: [2013] },
    { id: 'b', name: 'P13', gender: 'P', birthYears: [2013] },
  ],
  schedule: [{ id: 'e1', teamId: 'a', hall: 'sundis', day: 'mon', from: '17:00', to: '18:00', half: 'A', kind: 'policy' }],
};
const report = [
  { teamId: 'a', required: 1, policySessions: 1, extraSessions: 0, status: 'ok' },
  { teamId: 'b', required: 1, policySessions: 0, extraSessions: 0, status: 'missing' },
];
const dialog = () => document.querySelector('.modal');
const pick = (name, value) => {
  const el = dialog().querySelector(`[name="${name}"]`);
  if (el.tagName === 'SELECT') el.value = value;
  else dialog().querySelector(`input[name="${name}"][value="${value}"]`).checked = true;
};

beforeEach(() => { document.body.innerHTML = ''; });

describe('addSessionDialog', () => {
  it('has Swedish fields with defaults from the report and clicked half', async () => {
    const p = addSessionDialog(state, report, sundis, 'mon', 'B', 16 * 60);
    expect(dialog().textContent).toContain('Lägg till pass');
    expect(dialog().textContent).toContain('Sundis, måndag 16:00');
    expect(dialog().querySelector('[name="teamId"]').value).toBe('b');
    expect(dialog().querySelector('[name="length"]').value).toBe('60');
    expect(dialog().querySelector('input[name="half"]:checked').value).toBe('B');
    expect(dialog().querySelector('input[name="kind"]:checked').value).toBe('policy');
    dialog().querySelector('[data-ok]').click();
    await expect(p).resolves.toMatchObject({ teamId: 'b', hall: 'sundis', day: 'mon', from: '16:00', to: '17:00', half: 'B', kind: 'policy' });
  });

  it('defaults to extra time when no team lacks sessions', async () => {
    const ok = report.map((r) => ({ ...r, policySessions: r.required }));
    const p = addSessionDialog(state, ok, sundis, 'mon', 'A', 18 * 60);
    expect(dialog().querySelector('input[name="kind"]:checked').value).toBe('extra');
    dialog().querySelector('[data-cancel]').click();
    await expect(p).resolves.toBeNull();
  });

  it('stays open with an error on collision, and the result works with addEntry', async () => {
    const p = addSessionDialog(state, report, sundis, 'mon', 'A', 16 * 60 + 30);
    dialog().querySelector('[data-ok]').click();
    expect(dialog().querySelector('.modal-error').textContent).toContain('krockar');
    pick('length', '30');
    dialog().querySelector('[data-ok]').click();
    const entry = await p;
    expect(entry.to).toBe('17:00');
    const next = addEntry(state, entry);
    expect(next.schedule.at(-1)).toMatchObject({ manual: true, locked: true, teamId: 'b' });
  });

  it('rejects a session that runs past the hall hours', async () => {
    const p = addSessionDialog(state, report, sundis, 'mon', 'B', 19 * 60 + 30);
    pick('length', '60');
    dialog().querySelector('[data-ok]').click();
    expect(dialog()).not.toBeNull();
    dialog().querySelector('[data-cancel]').click();
    await p;
  });
});
