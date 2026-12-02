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
