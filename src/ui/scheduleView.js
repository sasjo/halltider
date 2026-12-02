import { h } from './dom.js';
import { promptDialog } from './dialog.js';
import { DAY_NAMES, formatTime, compareTeams } from '../core/model.js';
import { teamColor, textColorOn } from '../core/colors.js';
import { generateVariants, blockReport } from '../core/generator.js';
import { moveEntry, swapEntries, removeEntry, toggleLock } from '../core/edit.js';
import { buildSchedulePdf } from '../pdf/schedulePdf.js';
import {
  hallBounds, slotStarts, subColumns, headerRows, layoutBlock, cellsOf, targetFor, canPlace,
} from './grid.js';
import { variantSummary, violationsByEntry, statusLabel } from './fields.js';
import { seasonSlug } from './storage.js';
import { loadLogoDataUrl } from './logo.js';
import { unusedTime } from '../core/unused.js';

const t = (min) => formatTime(min);

export async function downloadSchedulePdf(ctx) {
  const { state } = ctx;
  const logoDataUrl = await loadLogoDataUrl();
  buildSchedulePdf(state, { report: ctx.analysis.report, logoDataUrl }).save(`halltider-${seasonSlug(state.season)}.pdf`);
}

export function renderSchedule(ctx) {
  const { state, ui } = ctx;
  const byEntry = violationsByEntry(ctx.analysis.violations);

  const run = (fn) => {
    try { Promise.resolve(fn()).catch((e) => ctx.toast(e.message, 'error')); } catch (e) { ctx.toast(e.message, 'error'); }
  };

  const select = (id) => { ui.selectedId = id; ctx.render(); };
  const apply = (next) => { ui.selectedId = null; ctx.set(next); };

  async function onEntryClick(id) {
    if (!ui.selectedId) return select(id);
    if (ui.selectedId === id) return select(null);
    const from = ui.selectedId;
    const note = await promptDialog('Anteckning om bytet (valfritt):', {
      title: 'Byt tider', okLabel: 'Byt', placeholder: 'T.ex. överens mellan lagen',
    });
    if (note === null) return;
    run(() => apply(swapEntries(state, from, id, note || undefined)));
  }

  function onCellClick(hall, day, half, minute) {
    if (!ui.selectedId) return;
    const entry = state.schedule.find((e) => e.id === ui.selectedId);
    if (!entry) return;
    const target = targetFor(hall, entry, day, half, minute);
    if (!canPlace(state, entry, target)) return;
    run(() => apply(moveEntry(state, entry.id, target)));
  }

    // ---- Generation ----
  const countInput = h('input', { type: 'number', min: 1, max: 100, value: ui.variantCount, class: 'num' });
  const generateBtn = h('button', { class: 'primary' }, 'Generera');
  const regenBtn = h('button', {}, 'Generera om (behåll låsta)');
  const doGenerate = (btn) => {
    const count = Math.max(1, Math.min(100, Number(countInput.value) || 10));
    ui.variantCount = count;
    generateBtn.disabled = regenBtn.disabled = true;
    btn.textContent = 'Genererar…';
    setTimeout(() => {
      try {
        ui.variants = generateVariants(state, { count });
        ui.chosenVariant = null;
      } catch (e) {
        ctx.toast(`Genereringen misslyckades: ${e.message}`, 'error');
      }
      ctx.render();
    }, 20);
  };
  generateBtn.addEventListener('click', () => doGenerate(generateBtn));
  regenBtn.addEventListener('click', () => doGenerate(regenBtn));

  const toolbar = h('div', { class: 'toolbar' },
    h('label', {}, 'Antal varianter ', countInput),
    generateBtn, regenBtn,
    h('span', { class: 'spacer' }),
    h('button', {
      onclick: () => run(() => downloadSchedulePdf(ctx)),
    }, 'Ladda ned schema (PDF)'),
  );

  const variantList = ui.variants.length === 0 ? null : h('div', { class: 'variants' },
    h('h3', {}, `Varianter (${ui.variants.length})`),
    h('table', { class: 'form-table' },
      h('thead', {}, h('tr', {}, [
        ['#'],
        ['Saknade policypass', 'Policytider som inte fick plats'],
        ['Fel huvuddag', 'Pass på måndag/tisdag som ligger på det andra könets huvuddag'],
        ['Brutna block', 'Antal gånger ett flicklag och ett pojklag tränar direkt efter varandra på samma planhalva'],
        ['Extratider'],
        ['Oplacerade', 'Öppen verksamhet som inte fick sin tid'],
        [''],
      ].map(([x, tip]) => h('th', tip ? { title: tip } : {}, x)))),
      h('tbody', {}, ui.variants.map((v, i) => {
        const s = variantSummary(v);
        const b = blockReport(state, v.schedule);
        return h('tr', { class: ui.chosenVariant === i ? 'chosen' : '', title: `Poäng ${Math.round(s.score)}` },
          h('td', {}, String(i + 1)),
          h('td', { class: s.missing ? 'bad' : '' }, String(s.missing)),
          h('td', {}, String(b.mainDayViolations)),
          h('td', {}, String(b.genderSwitches)),
          h('td', {}, String(s.extras)),
          h('td', {}, String(s.unplaced)),
          h('td', {}, h('button', {
            class: 'small',
            onclick: () => {
              ui.chosenVariant = i;
              ui.selectedId = null;
              ctx.set({ ...state, schedule: structuredClone(v.schedule) });
            },
          }, ui.chosenVariant === i ? 'Vald' : 'Välj')));
      }))));

    // ---- Selected session ----
  const sel = ui.selectedId ? state.schedule.find((e) => e.id === ui.selectedId) : null;
  if (ui.selectedId && !sel) ui.selectedId = null;
  const selBar = sel ? h('div', { class: 'selbar' },
    h('strong', {}, `Markerat: ${teamName(state, sel)} ${DAY_NAMES[sel.day]} ${sel.from}–${sel.to}`),
    h('span', { class: 'muted' }, ' Klicka på en tom ruta för att flytta, eller på ett annat pass för att byta.'),
    h('button', { onclick: () => run(() => apply(toggleLock(state, sel.id))) }, sel.locked ? 'Lås upp' : 'Lås'),
    h('button', { class: 'danger', onclick: () => run(() => apply(removeEntry(state, sel.id))) }, 'Ta bort'),
    h('button', { onclick: () => select(null) }, 'Avmarkera'),
  ) : null;

    // ---- Analysis ----
  const { violations, report, error } = ctx.analysis;
  const errors = violations.filter((v) => v.severity === 'error');
  const warnings = violations.filter((v) => v.severity !== 'error');
  const vline = (v, cls) => h('li', { class: cls, onclick: v.entryId ? () => select(v.entryId) : null, style: v.entryId ? { cursor: 'pointer' } : null }, v.message);
  const analysis = h('div', { class: 'analysis' },
    error ? h('p', { class: 'msg error' }, `Kontrollen kunde inte köras: ${error}`) : null,
    h('h3', {}, 'Kontroll'),
    errors.length === 0 && warnings.length === 0 && !error ? h('p', { class: 'msg ok' }, 'Inga fel eller varningar.') : null,
    errors.length ? h('ul', { class: 'violations' }, errors.map((v) => vline(v, 'error'))) : null,
    warnings.length ? h('ul', { class: 'violations' }, warnings.map((v) => vline(v, 'warning'))) : null,
  );

  const reportTable = report.length === 0 ? null : h('div', { class: 'table-wrap' },
    h('h3', {}, 'Policyrapport per lag'),
    h('table', { class: 'form-table report' },
      h('thead', {}, h('tr', {}, ['Lag', 'Krav', 'Tilldelat', 'Extra', 'Status', 'Kommentar'].map((x) => h('th', {}, x)))),
      h('tbody', {}, sortReport(state, report).map((r) => {
        const team = state.teams.find((x) => x.id === r.teamId);
        return h('tr', { class: `status-${r.status}` },
          h('td', {}, team?.name ?? r.teamId),
          h('td', {}, String(r.required)),
          h('td', {}, String(r.policySessions)),
          h('td', {}, String(r.extraSessions)),
          h('td', {}, statusLabel(r.status)),
          h('td', {}, r.message ?? ''));
      }))));

    // ---- Grid ----
  const grids = state.halls.map((hall) => renderHallGrid(ctx, hall, byEntry, { onEntryClick, onCellClick }));

    // ---- Swaps ----
  const swaps = h('div', { class: 'swaps' },
    h('h3', {}, 'Byten'),
    state.swaps.length === 0
      ? h('p', { class: 'muted' }, 'Inga byten gjorda.')
      : h('ul', {}, state.swaps.map((s) => h('li', {}, describeSwap(state, s)))));

    // ---- Unused hall time ----
  const halfLabel = (x) => (x === 'full' ? 'hela hallen' : `halva ${x}`);
  const hallName = (id) => state.halls.find((x) => x.id === id)?.name ?? id;
  const unused = unusedTime(state, state.schedule);
  const unusedSection = h('div', { class: 'unused' },
    h('h3', {}, 'Oanvänd halltid'),
    h('p', { class: 'muted' }, 'Tid som är tillgänglig för BYN men inte används. Den syns som vita rutor i schemat.'),
    unused.length === 0
      ? h('p', { class: 'muted' }, 'All tillgänglig halltid används.')
      : h('ul', {}, unused.map((u) => h('li', {},
        `${hallName(u.hall)} ${DAY_NAMES[u.day].toLowerCase()} ${u.from}–${u.to}, ${halfLabel(u.half)}`))));

  return h('section', { class: 'panel' },
    h('h2', {}, 'Schema'),
    toolbar, variantList, selBar,
    h('div', { class: 'schedule-layout' },
      h('div', { class: 'grids' }, grids),
      h('aside', { class: 'side' }, analysis, reportTable)),
    unusedSection,
    swaps);
}

function teamName(state, e) {
  return state.teams.find((x) => x.id === e.teamId)?.name ?? e.label ?? 'Pass';
}

function describeSwap(state, s) {
  const name = (id) => state.teams.find((x) => x.id === id)?.name ?? id;
  const when = s.at ? new Date(s.at).toLocaleString('sv-SE') : '';
  const what = s.description ?? `${name(s.teamA ?? s.a)} ⇄ ${name(s.teamB ?? s.b)}`;
  return `${what}${s.note ? ` – ${s.note}` : ''}${when ? ` (${when})` : ''}`;
}

function renderHallGrid(ctx, hall, byEntry, { onEntryClick, onCellClick }) {
  const { state, ui } = ctx;
  const bounds = hallBounds(hall);
  const wrap = h('div', { class: 'hall' }, h('h3', {}, hall.name));
  if (!bounds) {
    wrap.append(h('p', { class: 'muted' }, 'Hallen har inga tillgängliga tider.'));
    return wrap;
  }
  const cols = subColumns(hall);
  const rows = slotStarts(hall);
  const hr = headerRows(hall);
  const sel = ui.selectedId ? state.schedule.find((e) => e.id === ui.selectedId) : null;
  const grid = h('div', {
    class: 'hall-grid',
    style: {
      gridTemplateColumns: `52px repeat(${cols.length}, minmax(${hall.halves === 2 ? 58 : 90}px, 1fr))`,
      gridTemplateRows: `auto ${hr === 2 ? 'auto ' : ''}repeat(${rows.length}, var(--slot-h))`,
    },
  });
  const per = hall.halves === 2 ? 2 : 1;
  const days = [...new Set(cols.map((c) => c.day))];
  days.forEach((d, i) => {
    grid.append(h('div', { class: 'day-head', style: { gridRow: '1', gridColumn: `${2 + i * per} / span ${per}` } }, DAY_NAMES[d]));
    if (hr === 2) {
      ['A', 'B'].forEach((half, j) => grid.append(h('div', { class: 'half-head', style: { gridRow: '2', gridColumn: `${2 + i * per + j}` } }, half)));
    }
  });
  rows.forEach((m, r) => {
    grid.append(h('div', { class: `time-label${m % 60 === 0 ? ' hour' : ''}`, style: { gridRow: String(hr + 1 + r), gridColumn: '1' } }, t(m)));
  });
  for (const c of cellsOf(hall)) {
    let cls = 'cell';
    if (!c.available) cls += ' unavail';
    else if (sel && canPlace(state, sel, targetFor(hall, sel, c.day, c.half, c.minute))) cls += ' target';
    if (c.minute % 60 === 0) cls += ' hourline';
    const firstOfDay = cols.findIndex((x) => x.day === c.day) === c.col - 2;
    if (firstOfDay) cls += ' dayline';
    grid.append(h('div', {
      class: cls, style: { gridRow: String(c.row), gridColumn: String(c.col) },
      onclick: c.available ? () => onCellClick(hall, c.day, c.half, c.minute) : null,
    }));
  }

  const place = (block, cls, content, extra = {}) => {
    const pos = layoutBlock(hall, block);
    if (!pos) return null;
    return h('div', {
      class: `block ${cls}`,
      style: { gridRow: `${pos.row} / span ${pos.rowSpan}`, gridColumn: `${pos.col} / span ${pos.colSpan}`, ...(extra.style || {}) },
      title: extra.title,
      onclick: extra.onclick,
    }, content);
  };
  const range = (b) => `${b.from}–${b.to}`;

  for (const b of state.lockedBookings.filter((x) => x.hall === hall.id)) {
    const el = place(b, b.kind === 'open' ? 'open' : 'locked-booking', [h('b', {}, b.label), h('small', {}, range(b))]);
    if (el) grid.append(el);
  }
  for (const b of state.openActivities.filter((x) => x.hall === hall.id)) {
    const el = place(b, 'open', [h('b', {}, b.label), h('small', {}, range(b))]);
    if (el) grid.append(el);
  }
  const hidden = [];
  for (const e of state.schedule.filter((x) => x.hall === hall.id)) {
    const v = byEntry.get(e.id);
    const isOpen = e.kind === 'open' || !e.teamId;
    const color = isOpen ? null : teamColor(state, e.teamId);
    const cls = ['entry', e.id === ui.selectedId ? 'selected' : '', v?.errors.length ? 'has-error' : v?.warnings.length ? 'has-warning' : '', isOpen ? 'open' : ''].join(' ');
    const marks = `${e.locked ? '🔒' : ''}${e.manual ? '✎' : ''}`;
    const tip = [`${teamName(state, e)} ${DAY_NAMES[e.day]} ${range(e)}`, ...(v ? [...v.errors, ...v.warnings] : [])].join('\n');
    const el = place(e, cls, [
      h('b', {}, `${marks ? marks + ' ' : ''}${teamName(state, e)}`),
      h('small', {}, `${range(e)}${e.kind === 'extra' ? ' (extra)' : ''}`),
    ], {
      title: tip,
      style: color ? { background: color, color: textColorOn(color) } : {},
      onclick: (ev) => { ev.stopPropagation(); onEntryClick(e.id); },
    });
    if (el) grid.append(el); else hidden.push(e);
  }
  wrap.append(h('div', { class: 'grid-scroll' }, grid));
  if (hidden.length) {
    wrap.append(h('p', { class: 'msg warning' }, `Pass utanför rastret: ${hidden.map((e) => `${teamName(state, e)} ${DAY_NAMES[e.day]} ${e.from}`).join(', ')}`));
  }
  return wrap;
}


function sortReport(state, report) {
  const cmp = compareTeams(state);
  const team = (r) => state.teams.find((x) => x.id === r.teamId);
  return [...report].sort((a, b) => {
    const ta = team(a); const tb = team(b);
    if (!ta || !tb) return ta ? -1 : tb ? 1 : 0;
    return cmp(ta, tb);
  });
}
