// Egna dialoger i stället för webbläsarens confirm/prompt/alert.
// De centreras i appen och fungerar även i inbäddade webbläsare som blockerar inbyggda dialoger.
import { h } from './dom.js';

/** Fråga ja/nej. Svarar true (OK) eller false (Avbryt/Escape/klick utanför). */
export function confirmDialog(message, { title = '', okLabel = 'OK', cancelLabel = 'Avbryt', danger = false } = {}) {
  return openModal({
    title, message, okLabel, cancelLabel, danger,
    collect: () => ({ value: true }),
  }).then((r) => r === true);
}

/** Fråga efter text. Svarar med texten, eller null om användaren avbryter. */
export function promptDialog(message, { title = '', defaultValue = '', placeholder = '', okLabel = 'OK', cancelLabel = 'Avbryt' } = {}) {
  const input = h('input', { type: 'text', value: defaultValue, placeholder, 'aria-label': message });
  return openModal({
    title, message, okLabel, cancelLabel, body: input, focus: input,
    collect: () => ({ value: input.value }),
  });
}

/**
 * Formulär med flera fält. Svarar med { key: värde } eller null vid Avbryt.
 * fields: [{ key, label, type: 'text'|'radio'|'select', required?, options?: [[värde, etikett]], placeholder?, hint? }]
 * validate(values) kan returnera ett felmeddelande; då stannar dialogen öppen.
 */
export function formDialog({ title = '', message = '', fields, okLabel = 'OK', cancelLabel = 'Avbryt', validate } = {}) {
  const getters = [];
  const rows = fields.map((f) => {
    let control;
    if (f.type === 'radio') {
      control = h('div', { class: 'modal-radios', role: 'radiogroup', 'aria-label': f.label },
        f.options.map(([value, label]) => h('label', {},
          h('input', { type: 'radio', name: f.key, value, checked: f.value === value }), ` ${label}`)));
      getters.push([f, () => control.querySelector('input:checked')?.value ?? '']);
    } else if (f.type === 'select') {
      control = h('select', { name: f.key, value: f.value ?? '' },
        f.options.map(([value, label]) => h('option', { value }, label)));
      getters.push([f, () => control.value]);
    } else {
      control = h('input', { type: 'text', name: f.key, value: f.value ?? '', placeholder: f.placeholder ?? '' });
      getters.push([f, () => control.value.trim()]);
    }
    return h('div', { class: 'modal-field' },
      h('span', { class: 'modal-label' }, f.label + (f.required ? ' *' : '')),
      control,
      f.hint ? h('small', { class: 'muted' }, f.hint) : null);
  });
  const body = h('div', { class: 'modal-form' }, rows);

  return openModal({
    title, message, okLabel, cancelLabel, body,
    focus: body.querySelector('input, select'),
    collect: () => {
      const values = Object.fromEntries(getters.map(([f, get]) => [f.key, get()]));
      const missing = getters.filter(([f]) => f.required && !values[f.key]).map(([f]) => f.label);
      if (missing.length) return { error: `Fyll i ${missing.join(' och ')}.` };
      const err = validate?.(values);
      return err ? { error: err } : { value: values };
    },
  });
}

function openModal({ title, message, okLabel, cancelLabel, danger = false, body = null, focus = null, collect }) {
  return new Promise((resolve) => {
    const previousFocus = document.activeElement;
    const error = h('p', { class: 'modal-error', role: 'alert' });
    error.hidden = true;
    const ok = h('button', { class: danger ? 'danger' : 'primary', 'data-ok': '', onclick: submit }, okLabel);
    const cancel = h('button', { 'data-cancel': '', onclick: () => close(null) }, cancelLabel);

    const box = h('div', { class: 'modal-box', role: 'dialog', 'aria-modal': 'true' },
      title ? h('h3', {}, title) : null,
      message ? h('p', {}, message) : null,
      body,
      error,
      h('div', { class: 'modal-actions' }, cancel, ok));
    const overlay = h('div', { class: 'modal', onclick: (e) => { if (e.target === overlay) close(null); } }, box);

    function submit() {
      const r = collect();
      if (r.error) {
        error.textContent = r.error;
        error.hidden = false;
        return;
      }
      close(r.value);
    }

    function onKey(e) {
      if (e.key === 'Escape') { e.preventDefault(); close(null); }
      else if (e.key === 'Enter' && e.target?.tagName !== 'BUTTON' && e.target?.tagName !== 'SELECT') { e.preventDefault(); submit(); }
    }

    let closed = false;
    function close(result) {
      if (closed) return;
      closed = true;
      document.removeEventListener('keydown', onKey);
      overlay.remove();
      if (previousFocus && typeof previousFocus.focus === 'function') previousFocus.focus();
      resolve(result);
    }

    document.addEventListener('keydown', onKey);
    document.body.append(overlay);
    (focus ?? ok).focus();
    if (focus?.select) focus.select();
  });
}
