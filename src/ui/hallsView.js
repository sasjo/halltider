import { h } from './dom.js';
import { DAYS, DAY_NAMES, HALVES, parseTime } from '../core/model.js';
import { nextId } from './fields.js';

const KIND_OPTIONS = [['match', 'Match'], ['open', 'Öppen'], ['other', 'Annat']];

/** Generisk radredigerare för en lista av intervall. */
function listEditor(ctx, { title, items, columns, makeNew, onRemove, wrapList }) {
  const rows = items.map((item) => h('tr', {},
    columns.map((col) => h('td', {}, cellInput(ctx, item, col)))
      .concat(h('td', {}, h('button', {
        class: 'danger small',
        onclick: () => { onRemove(item); ctx.touch({ render: true }); },
      }, 'Ta bort')))));
  return h('div', { class: 'list-editor' },
    title ? h('h4', {}, title) : null,
    h('table', { class: 'form-table' },
      h('thead', {}, h('tr', {}, columns.map((c) => h('th', {}, c.label)).concat(h('th', {}, '')))),
      h('tbody', {}, rows.length ? rows : h('tr', {}, h('td', { colspan: columns.length + 1, class: 'muted' }, 'Inga rader.')))),
    h('button', { class: 'small', onclick: () => { makeNew(); ctx.touch({ render: true }); } }, 'Lägg till'),
  );
}

function cellInput(ctx, item, col) {
  const set = (v) => { item[col.key] = v; ctx.touch({ render: false }); };
  if (col.type === 'select') {
    return h('select', { value: item[col.key] ?? '', onchange: (e) => set(e.target.value) },
      col.options.map(([v, l]) => h('option', { value: v }, l)));
  }
  if (col.type === 'time') {
    return h('input', {
      type: 'time', step: 1800, value: item[col.key] ?? '',
      onchange: (e) => {
        try { parseTime(e.target.value); e.target.classList.remove('invalid'); set(e.target.value); }
        catch { e.target.classList.add('invalid'); }
      },
    });
  }
  return h('input', { type: 'text', value: item[col.key] ?? '', onchange: (e) => set(e.target.value) });
}

const dayOptions = DAYS.map((d) => [d, DAY_NAMES[d]]);
const halfOptions = HALVES.map((x) => [x, x === 'full' ? 'Hel' : x]);

export function renderHalls(ctx) {
  const state = ctx.state;
  const hallOptions = () => state.halls.map((x) => [x.id, x.name]);

  const season = h('div', { class: 'row' },
    h('label', {}, 'Säsong ', h('input', {
      type: 'text', value: state.season, placeholder: '2026/2027',
      onchange: (e) => { state.season = e.target.value; ctx.touch({ render: false }); },
    })),
    h('label', {}, 'Säsongens startår ', h('input', {
      type: 'number', value: state.seasonStartYear, class: 'num',
      onchange: (e) => {
        const n = Number(e.target.value);
        if (Number.isInteger(n) && n > 1990) { state.seasonStartYear = n; ctx.touch({ render: true }); }
      },
    })),
  );

  const hallPanels = state.halls.map((hall) => h('div', { class: 'subpanel' },
    h('h3', {}, `${hall.name} (${hall.halves === 2 ? 'två halvor' : 'en hel plan'}, ${hall.slotMinutes} min)`),
    h('label', { class: 'inline-field' }, 'Passen börjar ',
      h('select', {
        value: hall.startMinutes === 60 ? '60' : '',
        onchange: (e) => {
          if (e.target.value) hall.startMinutes = Number(e.target.value); else delete hall.startMinutes;
          ctx.touch({ render: true });
        },
      },
      h('option', { value: '' }, `var ${hall.slotMinutes ?? 30}:e minut`),
      h('option', { value: '60' }, 'på hel timme'))),
    listEditor(ctx, {
      title: 'Tillgängliga tider',
      items: hall.availability,
      columns: [
        { key: 'day', label: 'Dag', type: 'select', options: dayOptions },
        { key: 'from', label: 'Från', type: 'time' },
        { key: 'to', label: 'Till', type: 'time' },
      ],
      makeNew: () => hall.availability.push({ day: 'mon', from: '16:00', to: '22:00' }),
      onRemove: (item) => { hall.availability = hall.availability.filter((x) => x !== item); },
    })));

  const bookingCols = [
    { key: 'hall', label: 'Hall', type: 'select', options: hallOptions() },
    { key: 'day', label: 'Dag', type: 'select', options: dayOptions },
    { key: 'from', label: 'Från', type: 'time' },
    { key: 'to', label: 'Till', type: 'time' },
    { key: 'half', label: 'Planhalva', type: 'select', options: halfOptions },
    { key: 'label', label: 'Etikett', type: 'text' },
  ];

  const locked = listEditor(ctx, {
    title: 'Låsta bokningar (matcher m.m.)',
    items: state.lockedBookings,
    columns: [...bookingCols, { key: 'kind', label: 'Typ', type: 'select', options: KIND_OPTIONS }],
    makeNew: () => state.lockedBookings.push({
      id: nextId('lb', state.lockedBookings.map((x) => x.id)),
      hall: state.halls[0]?.id ?? '', day: 'mon', from: '16:00', to: '17:00', half: 'full', label: 'Ny bokning', kind: 'other',
    }),
    onRemove: (item) => { state.lockedBookings = state.lockedBookings.filter((x) => x !== item); },
  });

  const open = listEditor(ctx, {
    title: 'Öppen verksamhet',
    items: state.openActivities,
    columns: bookingCols,
    makeNew: () => state.openActivities.push({
      id: nextId('oa', state.openActivities.map((x) => x.id)),
      hall: state.halls[0]?.id ?? '', day: 'mon', from: '16:00', to: '17:00', half: 'full', label: 'Ny verksamhet',
    }),
    onRemove: (item) => { state.openActivities = state.openActivities.filter((x) => x !== item); },
  });

  return h('section', { class: 'panel' },
    h('h2', {}, 'Hallar och tider'),
    season,
    hallPanels,
    h('div', { class: 'subpanel' }, locked),
    h('div', { class: 'subpanel' }, open),
  );
}
