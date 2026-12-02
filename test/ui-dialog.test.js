// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import { confirmDialog, promptDialog } from '../src/ui/dialog.js';

const dialog = () => document.querySelector('.modal');
const click = (sel) => dialog().querySelector(sel).click();

beforeEach(() => { document.body.innerHTML = ''; });

describe('egna dialoger i stället för webbläsarens', () => {
  it('confirmDialog visar meddelandet och svarar true på OK', async () => {
    const p = confirmDialog('Återställa grunddata?', { okLabel: 'Återställ' });
    expect(dialog().textContent).toContain('Återställa grunddata?');
    expect(dialog().querySelector('[data-ok]').textContent).toBe('Återställ');
    click('[data-ok]');
    await expect(p).resolves.toBe(true);
    expect(dialog()).toBeNull();
  });

  it('confirmDialog svarar false på Avbryt och Escape', async () => {
    const p1 = confirmDialog('Ta bort?');
    click('[data-cancel]');
    await expect(p1).resolves.toBe(false);

    const p2 = confirmDialog('Ta bort?');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await expect(p2).resolves.toBe(false);
    expect(dialog()).toBeNull();
  });

  it('promptDialog ger inmatad text, eller null vid Avbryt', async () => {
    const p1 = promptDialog('Lagets namn?', { defaultValue: 'F' });
    const input = dialog().querySelector('input');
    expect(input.value).toBe('F');
    input.value = 'F11/12';
    click('[data-ok]');
    await expect(p1).resolves.toBe('F11/12');

    const p2 = promptDialog('Lagets namn?');
    click('[data-cancel]');
    await expect(p2).resolves.toBeNull();
  });

  it('Enter i textfältet bekräftar', async () => {
    const p = promptDialog('Anteckning');
    const input = dialog().querySelector('input');
    input.value = 'Överens';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await expect(p).resolves.toBe('Överens');
  });
});

describe('formDialog', () => {
  const fields = [
    { key: 'name', label: 'Namn', type: 'text', required: true },
    { key: 'gender', label: 'Kön', type: 'radio', required: true, options: [['F', 'Flickor'], ['P', 'Pojkar'], ['X', 'Mix']] },
    { key: 'years', label: 'Födelseår', type: 'text' },
  ];

  it('ger ifyllda värden', async () => {
    const { formDialog } = await import('../src/ui/dialog.js');
    const p = formDialog({ title: 'Lägg till lag', fields });
    dialog().querySelector('input[name="name"]').value = 'F21';
    dialog().querySelector('input[name="gender"][value="F"]').checked = true;
    dialog().querySelector('input[name="years"]').value = '2021';
    click('[data-ok]');
    await expect(p).resolves.toEqual({ name: 'F21', gender: 'F', years: '2021' });
  });

  it('obligatoriskt val saknas: dialogen stannar öppen och visar fel', async () => {
    const { formDialog } = await import('../src/ui/dialog.js');
    const p = formDialog({ title: 'Lägg till lag', fields });
    dialog().querySelector('input[name="name"]').value = 'F21';
    click('[data-ok]');
    expect(dialog()).not.toBeNull();
    expect(dialog().querySelector('.modal-error').textContent).toMatch(/Kön/);
    click('[data-cancel]');
    await expect(p).resolves.toBeNull();
  });

  it('egen validering stoppar OK', async () => {
    const { formDialog } = await import('../src/ui/dialog.js');
    const p = formDialog({ title: 'x', fields: [fields[0]], validate: (v) => (v.name === 'dubblett' ? 'Namnet finns redan' : null) });
    dialog().querySelector('input[name="name"]').value = 'dubblett';
    click('[data-ok]');
    expect(dialog().querySelector('.modal-error').textContent).toBe('Namnet finns redan');
    dialog().querySelector('input[name="name"]').value = 'ny';
    click('[data-ok]');
    await expect(p).resolves.toEqual({ name: 'ny' });
  });
});
