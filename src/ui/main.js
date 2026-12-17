import './styles.css';
import { h, clear } from './dom.js';
import { confirmDialog } from './dialog.js';
import { serializeState } from '../core/model.js';
import { validate, teamReport } from '../core/validate.js';
import { loadState, saveState, parseImport, baseState, exportFileName, safeLocalStorage } from './storage.js';
import { renderTeams } from './teamsView.js';
import { renderHalls } from './hallsView.js';
import { renderSchedule } from './scheduleView.js';
import { renderPolicy } from './policyView.js';
import { logoUrl } from './logo.js';

const storage = safeLocalStorage();
let state = loadState(storage);

const ui = { tab: 'schedule', selectedId: null, variants: [], chosenVariant: null, noExtras: false, variantCount: 10 };
const analysis = { violations: [], report: [], error: null };

const root = document.getElementById('app');
const content = h('main', { id: 'content' });
const toastBox = h('div', { id: 'toasts' });
const tabsBar = h('nav', { class: 'tabs' });

const TABS = [
  ['schedule', 'Schema', renderSchedule],
  ['teams', 'Lag', renderTeams],
  ['halls', 'Hallar & tider', renderHalls],
  ['policy', 'Policy', renderPolicy],
];

function recompute() {
  try {
    analysis.violations = validate(state, state.schedule) ?? [];
    analysis.report = teamReport(state, state.schedule) ?? [];
    analysis.error = null;
  } catch (e) {
    analysis.violations = [];
    analysis.report = [];
    analysis.error = e.message;
  }
}

const ctx = {
  get state() { return state; },
  ui,
  analysis,
  set(next) { state = next; ctx.touch({ render: true }); },
    /** Called after a change: saves, recomputes the validation and redraws if requested. */
  touch({ render = true } = {}) {
    saveState(storage, state) || (ctx.warnedStorage ||= (toast('Kunde inte autospara i webbläsaren. Exportera JSON för att inte tappa ändringar.', 'error'), true));
    recompute();
    if (render) renderApp();
  },
  render() { renderApp(); },
  toast,
};

function toast(message, kind = 'info') {
  const el = h('div', { class: `toast ${kind}` }, message);
  toastBox.append(el);
  setTimeout(() => el.remove(), kind === 'error' ? 8000 : 3500);
}

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const fileInput = h('input', {
  type: 'file', accept: '.json,application/json', style: { display: 'none' },
  onchange: async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      state = parseImport(await file.text());
      ui.selectedId = null; ui.variants = []; ui.chosenVariant = null; ui.noExtras = false;
      ctx.touch({ render: true });
      toast(`Importerade ${file.name}.`);
    } catch (err) {
      toast(err.message, 'error');
    }
  },
});

const header = h('header', { class: 'topbar' },
  h('img', { src: logoUrl, alt: 'BYN Basket', class: 'brand-logo', width: 40, height: 40 }),
  h('h1', {}, 'Halltider – BYN Basket'),
  h('span', { class: 'season' }),
  h('span', { class: 'spacer' }),
  h('button', { onclick: () => download(exportFileName(state), serializeState(state), 'application/json') }, 'Exportera JSON'),
  h('button', { onclick: () => fileInput.click() }, 'Importera JSON'),
  h('button', {
    class: 'danger',
    onclick: async () => {
      const ok = await confirmDialog('Alla ändringar och det aktuella schemat ersätts. Exportera JSON först om du vill spara dem.', {
        title: 'Återställa grunddata?', okLabel: 'Återställ', danger: true,
      });
      if (!ok) return;
      state = baseState();
      ui.selectedId = null; ui.variants = []; ui.chosenVariant = null; ui.noExtras = false;
      ctx.touch({ render: true });
    },
  }, 'Återställ grunddata'),
  fileInput,
);

function renderApp() {
  const scroll = window.scrollY;
  header.querySelector('.season').textContent = state.season ? `Säsong ${state.season}` : '';
  clear(tabsBar).append(...TABS.map(([id, label]) => h('button', {
    class: `tab${ui.tab === id ? ' active' : ''}`,
    onclick: () => { ui.tab = id; ui.selectedId = null; renderApp(); },
  }, label)));
  const view = TABS.find(([id]) => id === ui.tab)[2];
  clear(content).append(view(ctx));
  window.scrollTo(0, scroll);
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && ui.selectedId) { ui.selectedId = null; renderApp(); }
});

root.append(header, tabsBar, content, toastBox);
recompute();
renderApp();
