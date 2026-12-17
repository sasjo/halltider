import { h } from './dom.js';
import { promptDialog } from './dialog.js';
import { DAY_NAMES, formatTime, parseTime, compareTeams } from '../core/model.js';
import { teamColor, textColorOn } from '../core/colors.js';
import { generateVariants, suggestExtraVariants, blockReport } from '../core/generator.js';
import {
  moveEntry, swapEntries, removeEntry, toggleLock, addEntry, resizeEntry, setEntryHalf,
  lockBase, unlockBase, clearExtraSuggestions,
} from '../core/edit.js';
import { addSessionDialog } from './addDialog.js';
import { buildSchedulePdf } from '../pdf/schedulePdf.js';
import {
  hallBounds, slotStarts, subColumns, headerRows, layoutBlock, cellsOf, targetFor, canPlace,
  canResize, resizeEndFor, canSetHalf, grabOffset, dropTarget, halvesOverlap,
} from './grid.js';
import { variantSummary, violationsByEntry, statusLabel } from './fields.js';
import { seasonSlug } from './storage.js';
import { loadLogoDataUrl } from './logo.js';
import { unusedTime } from '../core/unused.js';
import { listExtras, changesSinceBase, sourceText } from '../core/history.js';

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
    return swapWith(ui.selectedId, id);
  }

  async function swapWith(from, id) {
    const note = await promptDialog('Anteckning om bytet (valfritt):', {
      title: 'Byt tider', okLabel: 'Byt', placeholder: 'T.ex. överens mellan lagen',
    });
    if (note === null) return;
    run(() => apply(swapEntries(state, from, id, note || undefined)));
  }

  async function onCellClick(hall, day, half, minute) {
    if (!ui.selectedId) {
      const entry = await addSessionDialog(state, ctx.analysis.report, hall, day, half, minute);
      if (entry) run(() => apply(addEntry(state, entry)));
      return;
    }
    const entry = state.schedule.find((e) => e.id === ui.selectedId);
    if (!entry) return;
    const target = targetFor(hall, entry, day, half, minute);
    if (!canPlace(state, entry, target)) return;
    run(() => apply(moveEntry(state, entry.id, target)));
  }

  const onMove = (entry, target) => run(() => apply(moveEntry(state, entry.id, target)));
  const onResize = (entry, to) => run(() => apply(resizeEntry(state, entry.id, to)));

    // ---- Generation in two steps: the base schedule is settled before extra time is handed out ----
  const locked = Boolean(state.base);
  const suggested = state.schedule.some((e) => e.kind === 'extra' && !e.locked);
  const clearVariants = () => { ui.variants = []; ui.chosenVariant = null; ui.noExtras = false; };
  const countInput = h('input', { type: 'number', min: 1, max: 100, value: ui.variantCount, class: 'num' });
  const generateWith = (btn, make) => {
    const count = Math.max(1, Math.min(100, Number(countInput.value) || 10));
    ui.variantCount = count;
    btn.disabled = true;
    btn.textContent = 'Genererar…';
    setTimeout(() => {
      clearVariants();
      try {
        make(count);
      } catch (e) {
        ctx.toast(`Genereringen misslyckades: ${e.message}`, 'error');
      }
      ctx.render();
    }, 20);
  };
  const button = (label, attrs, fn) => {
    const btn = h('button', attrs, label);
    btn.addEventListener('click', () => fn(btn));
    return btn;
  };
  const generateBtn = button('Generera grundschema', { class: locked ? '' : 'primary', disabled: locked }, (btn) => generateWith(btn, (count) => {
    ui.variants = generateVariants(state, { count });
  }));
  const lockBtn = locked
    ? button('Lås upp grundschemat', {}, () => run(() => { clearVariants(); apply(unlockBase(state)); }))
    : button('Lås grundschemat', { disabled: state.schedule.length === 0 }, () => run(() => { clearVariants(); apply(lockBase(state)); }));
  const extrasBtn = button('Föreslå extratider', { class: locked ? 'primary' : '', disabled: !locked }, (btn) => generateWith(btn, (count) => {
    const variants = suggestExtraVariants(state, { count });
    const added = (v) => v.schedule.some((e) => e.kind === 'extra' && !e.locked);
    if (variants.some(added)) ui.variants = variants;
    else ui.noExtras = true;
  }));
  const clearBtn = suggested ? button('Ta bort förslagen', {}, () => run(() => { clearVariants(); apply(clearExtraSuggestions(state)); })) : null;

  const when = (iso) => new Date(iso).toLocaleString('sv-SE', { dateStyle: 'short', timeStyle: 'short' });
  const steps = h('div', { class: 'steps no-print' },
    h('div', { class: `step${locked ? ' done' : ''}` },
      h('h3', {}, '1. Grundschema'),
      h('p', { class: 'muted' }, locked
        ? `Låst ${when(state.base.lockedAt)}. Lås upp det för att generera om.`
        : 'Bara policytider och öppen verksamhet. Välj en variant, justera och lås den. Låsta pass ligger kvar när du genererar om.'),
      h('div', { class: 'row' }, generateBtn, lockBtn)),
    h('div', { class: 'step' },
      h('h3', {}, '2. Extratider'),
      h('p', { class: 'muted' }, locked
        ? 'Läggs ovanpå grundschemat, som inte flyttas. Låt appen föreslå enligt turordningen, eller klicka på en tom ruta för att lägga till för hand. Nya förslag ersätter de som inte är låsta.'
        : 'Lås grundschemat först.'),
      h('div', { class: 'row' }, extrasBtn, clearBtn),
      ui.noExtras ? h('p', { class: 'msg warning' }, 'Inga extratider ryms ovanpå grundschemat.') : null));

  const toolbar = h('div', { class: 'toolbar' },
    h('label', {}, 'Antal varianter ', countInput),
    h('span', { class: 'spacer' }),
    h('button', {
      onclick: () => run(() => downloadSchedulePdf(ctx)),
    }, 'Ladda ned schema (PDF)'),
  );

  const columns = [
    ['#', '', (s, b, i) => String(i + 1)],
    ...(locked ? [['Extratider', 'Förlängningar, extra helplan och extra pass', (s) => String(s.extras)]] : [
      ['Saknade policypass', 'Policytider som inte fick plats', (s) => String(s.missing), (s) => s.missing > 0],
      ['Oplacerade', 'Öppen verksamhet som inte fick sin tid', (s) => String(s.unplaced)],
    ]),
    ['Fel huvuddag', 'Flicklag på tisdag eller pojklag på måndag', (s, b) => String(b.mainDayViolations)],
    ['Brutna block', 'Antal gånger ett flicklag och ett pojklag tränar direkt efter varandra på samma planhalva', (s, b) => String(b.genderSwitches)],
  ];
  const variantList = ui.variants.length === 0 ? null : h('div', { class: 'variants' },
    h('h3', {}, `${locked ? 'Förslag på extratider' : 'Varianter av grundschemat'} (${ui.variants.length})`),
    h('table', { class: 'form-table' },
      h('thead', {}, h('tr', {}, columns.map(([x, tip]) => h('th', tip ? { title: tip } : {}, x)), h('th', {}, ''))),
      h('tbody', {}, ui.variants.map((v, i) => {
        const s = variantSummary(v);
        const b = blockReport(state, v.schedule);
        return h('tr', { class: ui.chosenVariant === i ? 'chosen' : '', title: `Poäng ${Math.round(s.score)}` },
          columns.map(([, , cell, bad]) => h('td', { class: bad?.(s) ? 'bad' : '' }, cell(s, b, i))),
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
  const selHall = sel ? state.halls.find((x) => x.id === sel.hall) : null;
  const lengthBtn = (delta, label) => {
    const to = formatTime(parseTime(sel.to) + delta);
    const ok = canResize(state, sel, to);
    return h('button', {
      disabled: !ok,
      title: ok ? `Ändra sluttid till ${to}` : (delta < 0 ? 'Passet kan inte bli kortare än 30 minuter.' : 'Passet krockar med något eller ligger utanför hallens tider.'),
      onclick: () => run(() => apply(resizeEntry(state, sel.id, to))),
    }, label);
  };
  const halfBtn = (half, label, why) => {
    const ok = canSetHalf(state, sel, half);
    return h('button', {
      disabled: !ok,
      title: ok ? label : why,
      onclick: () => run(() => apply(setEntryHalf(state, sel.id, half))),
    }, label);
  };
  const halfButtons = !selHall || selHall.halves !== 2 ? [] : sel.half === 'full'
    ? [
      halfBtn('A', 'Halva A', 'Halva A är inte ledig under passets hela tid.'),
      halfBtn('B', 'Halva B', 'Halva B är inte ledig under passets hela tid.'),
    ]
    : [halfBtn('full', 'Gör till helplan', 'Den andra planhalvan är inte ledig under passets hela tid.')];
  const selBar = sel ? h('div', { class: 'selbar' },
    h('strong', {}, `Markerat: ${teamName(state, sel)} ${DAY_NAMES[sel.day]} ${sel.from}–${sel.to}`),
    h('span', { class: 'muted' }, ' Klicka på en tom ruta för att flytta, eller på ett annat pass för att byta. Du kan också dra passet, eller dra i dess nederkant för att ändra längden.'),
    lengthBtn(-30, '−30 min'), lengthBtn(30, '+30 min'), ...halfButtons,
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
  const grids = state.halls.map((hall) => renderHallGrid(ctx, hall, byEntry, {
    onEntryClick, onCellClick, onMove, onResize, onSwap: swapWith,
  }));

    // ---- Swaps ----
  const swaps = h('div', { class: 'swaps' },
    h('h3', {}, 'Byten'),
    state.swaps.length === 0
      ? h('p', { class: 'muted' }, 'Inga byten gjorda.')
      : h('ul', {}, state.swaps.map((s) => h('li', {}, describeSwap(state, s)))));

    // ---- Who got extra time, and what changed after the base schedule was locked ----
  const extras = listExtras(state);
  const extraSection = h('div', { class: 'extras' },
    h('h3', {}, 'Extratider'),
    extras.length === 0
      ? h('p', { class: 'muted' }, 'Inga extratider är utdelade.')
      : h('ul', {}, extras.map((x) => h('li', {}, x.turn ? `Nr ${x.turn}. ${x.text}` : x.text))));
  const changes = changesSinceBase(state);
  const changeSection = !locked ? null : h('div', { class: 'changes' },
    h('h3', {}, 'Ändringar i grundschemat efter låsningen'),
    changes.length === 0
      ? h('p', { class: 'muted' }, 'Grundschemat är oförändrat.')
      : h('ul', {}, changes.map((x) => h('li', {}, x))));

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
    steps, toolbar, variantList, selBar,
    h('div', { class: 'schedule-layout' },
      h('div', { class: 'grids' }, grids),
      h('aside', { class: 'side' }, analysis, reportTable)),
    unusedSection,
    extraSection,
    changeSection,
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

function renderHallGrid(ctx, hall, byEntry, {
  onEntryClick, onCellClick, onMove, onResize, onSwap,
}) {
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
      dataset: { hall: hall.id, day: c.day, half: c.half, minute: String(c.minute) },
      onclick: c.available ? () => onCellClick(hall, c.day, c.half, c.minute) : null,
    }));
  }

  // ---- Drag to move and drag the bottom edge to resize ----
  // A click that ends a drag must not also select or swap.
  let suppressClick = false;
  const endDrag = () => { suppressClick = true; setTimeout(() => { suppressClick = false; }, 0); };
  const cellEls = () => [...grid.querySelectorAll('.cell')];
  const cellAt = (x, y) => document.elementsFromPoint(x, y)
    .find((el) => el.classList?.contains('cell') && el.dataset.hall === hall.id && !el.classList.contains('unavail')) ?? null;
  const entryAt = (x, y, exceptId) => {
    const el = document.elementsFromPoint(x, y)
      .find((n) => n.dataset?.entryId && n.dataset.entryId !== exceptId && n.dataset.hall === hall.id);
    return el ? el.dataset.entryId : null;
  };
  const track = (onMoveFn, onUpFn) => {
    const move = (ev) => onMoveFn(ev);
    const up = (ev) => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      document.removeEventListener('pointercancel', cancel);
      onUpFn(ev, true);
    };
    const cancel = (ev) => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      document.removeEventListener('pointercancel', cancel);
      onUpFn(ev, false);
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
    document.addEventListener('pointercancel', cancel);
  };

  function startMoveDrag(ev, e, blockEl) {
    if (ev.button !== 0) return;
    const sx = ev.clientX; const sy = ev.clientY;
    const grab = cellAt(sx, sy);
    const offset = grab ? grabOffset(hall, e, Number(grab.dataset.minute)) : 0;
    const dur = parseTime(e.to) - parseTime(e.from);
    let dragging = false;
    let added = [];
    const clear = () => {
      for (const el of cellEls()) el.classList.remove('drop-preview', 'drop-bad');
      for (const el of added) el.classList.remove('target');
      added = [];
    };
    const targetAt = (x, y) => {
      const c = cellAt(x, y);
      return c ? dropTarget(hall, e, c.dataset.day, c.dataset.half, Number(c.dataset.minute), offset) : null;
    };
    track((m) => {
      if (!dragging) {
        if (Math.hypot(m.clientX - sx, m.clientY - sy) < 5) return;
        dragging = true;
        blockEl.classList.add('dragging');
        for (const el of cellEls()) {
          if (el.classList.contains('unavail') || el.classList.contains('target')) continue;
          const tg = dropTarget(hall, e, el.dataset.day, el.dataset.half, Number(el.dataset.minute), offset);
          if (canPlace(state, e, tg)) { el.classList.add('target'); added.push(el); }
        }
      }
      blockEl.style.transform = `translate(${m.clientX - sx}px, ${m.clientY - sy}px)`;
      for (const el of cellEls()) el.classList.remove('drop-preview', 'drop-bad');
      if (entryAt(m.clientX, m.clientY, e.id)) return;
      const tg = targetAt(m.clientX, m.clientY);
      if (!tg) return;
      const ok = canPlace(state, e, tg);
      const start = parseTime(tg.from);
      for (const el of cellEls()) {
        const min = Number(el.dataset.minute);
        if (el.dataset.day === tg.day && min >= start && min < start + dur
          && halvesOverlap(hall, el.dataset.half, tg.half)) el.classList.add(ok ? 'drop-preview' : 'drop-bad');
      }
    }, (up, completed) => {
      blockEl.classList.remove('dragging');
      blockEl.style.transform = '';
      const other = dragging && completed ? entryAt(up.clientX, up.clientY, e.id) : null;
      const tg = dragging && completed && !other ? targetAt(up.clientX, up.clientY) : null;
      clear();
      if (!dragging) return;
      endDrag();
      if (other) onSwap(e.id, other);
      else if (tg && canPlace(state, e, tg) && (tg.day !== e.day || tg.from !== e.from || tg.half !== e.half)) onMove(e, tg);
    });
  }

  function startResizeDrag(ev, e, blockEl) {
    if (ev.button !== 0) return;
    ev.stopPropagation();
    ev.preventDefault();
    const origRow = blockEl.style.gridRow;
    const startRow = Number(origRow.split('/')[0]);
    const slot = hall.slotMinutes || 30;
    let to = e.to;
    let moved = false;
    track((m) => {
      moved = true;
      const c = cellAt(m.clientX, m.clientY);
      if (!c) return;
      to = resizeEndFor(hall, e, Number(c.dataset.minute));
      const span = Math.max(1, Math.ceil((parseTime(to) - parseTime(e.from)) / slot));
      blockEl.style.gridRow = `${startRow} / span ${span}`;
      blockEl.classList.toggle('resize-bad', !canResize(state, e, to));
    }, (_up, completed) => {
      blockEl.classList.remove('resize-bad');
      blockEl.style.gridRow = origRow;
      if (!moved) return;
      endDrag();
      if (completed && to !== e.to && canResize(state, e, to)) onResize(e, to);
    });
  }

  const place = (block, cls, content, extra = {}) => {
    const pos = layoutBlock(hall, block);
    if (!pos) return null;
    return h('div', {
      class: `block ${cls}`,
      style: { gridRow: `${pos.row} / span ${pos.rowSpan}`, gridColumn: `${pos.col} / span ${pos.colSpan}`, ...(extra.style || {}) },
      title: extra.title,
      onclick: extra.onclick,
      onpointerdown: extra.onpointerdown,
      dataset: extra.dataset,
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
    const cls = ['entry', e.id === ui.selectedId ? 'selected' : '', v?.errors.length ? 'has-error' : v?.warnings.length ? 'has-warning' : '', isOpen ? 'open' : '', e.kind === 'extra' ? 'extra' : ''].join(' ');
    const marks = `${e.locked ? '🔒' : ''}${e.manual ? '✎' : ''}`;
    const tip = [`${teamName(state, e)} ${DAY_NAMES[e.day]} ${range(e)}`, sourceText(e), ...(v ? [...v.errors, ...v.warnings] : [])].filter(Boolean).join('\n');
    const el = place(e, cls, [
      h('b', {}, `${marks ? marks + ' ' : ''}${e.kind === 'extra' ? '+ ' : ''}${teamName(state, e)}`),
      h('small', {}, `${range(e)}${e.kind === 'extra' ? ' (extra)' : ''}`),
    ], {
      title: tip,
      style: color ? { background: color, color: textColorOn(color) } : {},
      onclick: (ev) => { ev.stopPropagation(); if (!suppressClick) onEntryClick(e.id); },
      onpointerdown: (ev) => startMoveDrag(ev, e, ev.currentTarget),
      dataset: { entryId: e.id, hall: hall.id },
    });
    if (el) {
      el.append(h('span', {
        class: 'resize-handle', title: 'Dra för att ändra längden',
        onpointerdown: (ev) => startResizeDrag(ev, e, el),
        onclick: (ev) => ev.stopPropagation(),
      }));
      grid.append(el);
    } else hidden.push(e);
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
