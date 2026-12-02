// Egna dialoger i stället för webbläsarens confirm/prompt/alert.
// De centreras i appen och fungerar även i inbäddade webbläsare som blockerar inbyggda dialoger.
import { h } from './dom.js';

/** Fråga ja/nej. Svarar true (OK) eller false (Avbryt/Escape/klick utanför). */
export function confirmDialog(message, { title = '', okLabel = 'OK', cancelLabel = 'Avbryt', danger = false } = {}) {
  return open({ title, message, okLabel, cancelLabel, danger, withInput: false }).then((r) => r !== null);
}

/** Fråga efter text. Svarar med texten, eller null om användaren avbryter. */
export function promptDialog(message, { title = '', defaultValue = '', placeholder = '', okLabel = 'OK', cancelLabel = 'Avbryt' } = {}) {
  return open({ title, message, okLabel, cancelLabel, withInput: true, defaultValue, placeholder });
}

function open({ title, message, okLabel, cancelLabel, danger, withInput, defaultValue = '', placeholder = '' }) {
  return new Promise((resolve) => {
    const previousFocus = document.activeElement;
    const input = withInput ? h('input', { type: 'text', value: defaultValue, placeholder, 'aria-label': message }) : null;
    const ok = h('button', { class: danger ? 'danger' : 'primary', 'data-ok': '', onclick: () => close(withInput ? input.value : '') }, okLabel);
    const cancel = h('button', { 'data-cancel': '', onclick: () => close(null) }, cancelLabel);

    const box = h('div', { class: 'modal-box', role: 'dialog', 'aria-modal': 'true' },
      title ? h('h3', {}, title) : null,
      h('p', {}, message),
      input,
      h('div', { class: 'modal-actions' }, cancel, ok));
    const overlay = h('div', { class: 'modal', onclick: (e) => { if (e.target === overlay) close(null); } }, box);

    function onKey(e) {
      if (e.key === 'Escape') { e.preventDefault(); close(null); }
      else if (e.key === 'Enter' && (e.target === input || !withInput)) { e.preventDefault(); ok.click(); }
    }

    function close(result) {
      document.removeEventListener('keydown', onKey);
      overlay.remove();
      if (previousFocus && typeof previousFocus.focus === 'function') previousFocus.focus();
      resolve(result);
    }

    document.addEventListener('keydown', onKey);
    document.body.append(overlay);
    (input ?? ok).focus();
    if (input) input.select();
  });
}
