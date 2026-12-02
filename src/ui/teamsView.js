import { h } from './dom.js';
import { confirmDialog, promptDialog } from './dialog.js';
import { groupOf, compareTeams, teamIdFromName } from '../core/model.js';
import { parseBirthYears, formatBirthYears, parseOptionalInt } from './fields.js';

function autoGroupName(state, team) {
  try {
    return groupOf({ ...team, group: undefined }, state.policy, state.seasonStartYear).name;
  } catch {
    return null;
  }
}

function groupHeading(state, team) {
  try {
    const g = groupOf(team, state.policy, state.seasonStartYear);
    const hall = state.halls?.find((x) => x.id === g.hall)?.name ?? g.hall;
    return `${g.name} · ${hall} · ${g.sessions} × ${g.minutes} min`;
  } catch {
    return 'Saknar åldersgrupp';
  }
}

const COLUMNS = [
  ['Namn', 'Lagets namn'],
  ['Kön', 'F = flickor, P = pojkar, X = blandat'],
  ['Födelseår', 'Lagets födelseår, t.ex. 2012, 2013'],
  ['Åldersgrupp', 'Räknas ut från födelseår, eller välj en grupp manuellt'],
  ['Trupp', 'Antal spelare i truppen'],
  ['Antal träningar', 'Antal policytider laget ska ha. Tomt = policyns standard'],
  ['Avstår', 'Antal policytider laget avstår'],
  ['Inga extra', 'Laget tackar nej till extratider'],
  ['Extra Sunderbyskolan', 'Laget vill ha extratid i Sunderbyskolan'],
  ['Anteckning', ''],
  ['', ''],
];

function teamRow(ctx, team) {
  const state = ctx.state;
  const groups = state.policy.groups;
  const auto = autoGroupName(state, team);
  const hasYears = (team.birthYears ?? []).length > 0;
  const defaultSessions = (() => {
    try { return groupOf(team, state.policy, state.seasonStartYear).sessions; } catch { return ''; }
  })();

  const text = (field, opts = {}) => h('input', {
    type: 'text', value: team[field] ?? '', class: opts.class || '',
    onchange: (e) => { team[field] = e.target.value; ctx.touch({ render: opts.render ?? false }); },
  });
  const check = (field) => h('input', {
    type: 'checkbox', checked: Boolean(team[field]),
    onchange: (e) => { team[field] = e.target.checked; ctx.touch({ render: false }); },
  });
  const intInput = (field, placeholder = '') => h('input', {
    type: 'text', inputmode: 'numeric', class: 'num', value: team[field] ?? '', placeholder: String(placeholder),
    onchange: (e) => {
      const v = parseOptionalInt(e.target.value);
      if (v === undefined) { e.target.classList.add('invalid'); return; }
      e.target.classList.remove('invalid');
      if (v === null) delete team[field]; else team[field] = v;
      if (field === 'squadSize' && v === null) team.squadSize = null;
      ctx.touch({ render: false });
    },
  });

  const autoLabel = hasYears && auto ? 'Automatisk' : 'Välj grupp …'; // gruppen syns i mellanrubriken
  const groupCell = h('td', { class: 'group-cell' },
    h('select', {
      value: team.group ?? '',
      onchange: (e) => {
        if (e.target.value) team.group = e.target.value; else delete team.group;
        ctx.touch({ render: true });
      },
    },
    h('option', { value: '', selected: !team.group }, autoLabel),
    groups.map((g) => h('option', { value: g.id, selected: team.group === g.id }, g.name))),
    !hasYears && !team.group ? h('small', { class: 'warning', title: 'Laget saknar både födelseår och åldersgrupp' }, 'Saknar födelseår och grupp') : null);

  return h('tr', {},
    h('td', {}, text('name', { render: true })),
    h('td', {}, h('select', {
      value: team.gender ?? 'X',
      onchange: (e) => { team.gender = e.target.value; ctx.touch({ render: true }); },
    }, ['F', 'P', 'X'].map((g) => h('option', { value: g, selected: team.gender === g }, g)))),
    h('td', {}, h('input', {
      type: 'text', class: 'years', value: formatBirthYears(team.birthYears), placeholder: '2012, 2013',
      onchange: (e) => {
        team.birthYears = parseBirthYears(e.target.value);
        ctx.touch({ render: true });
      },
    })),
    groupCell,
    h('td', {}, intInput('squadSize')),
    h('td', {}, intInput('sessions', defaultSessions)),
    h('td', {}, intInput('declinedSessions', 0)),
    h('td', { class: 'center' }, check('declinesExtras')),
    h('td', { class: 'center' }, check('wantsSunderbyskolanExtra')),
    h('td', {}, text('note', { class: 'note' })),
    h('td', {}, h('button', {
      class: 'danger small', title: 'Ta bort lag',
      onclick: async () => {
        const used = state.schedule.filter((e) => e.teamId === team.id).length;
        const msg = used ? `Lagets ${used} pass i schemat tas också bort.` : 'Laget har inga pass i schemat.';
        if (!(await confirmDialog(msg, { title: `Ta bort ${team.name || team.id}?`, okLabel: 'Ta bort', danger: true }))) return;
        state.teams = state.teams.filter((t) => t !== team);
        state.schedule = state.schedule.filter((e) => e.teamId !== team.id);
        ctx.touch({ render: true });
      },
    }, 'Ta bort')),
  );
}

export function renderTeams(ctx) {
  const state = ctx.state;

  const rows = [];
  let lastHeading = null;
  for (const team of [...state.teams].sort(compareTeams(state))) {
    const heading = groupHeading(state, team);
    if (heading !== lastHeading) {
      rows.push(h('tr', { class: 'group-heading' }, h('th', { colspan: COLUMNS.length, class: 'group-heading-cell', style: { textAlign: 'left' } }, heading)));
      lastHeading = heading;
    }
    rows.push(teamRow(ctx, team));
  }

  return h('section', { class: 'panel' },
    h('h2', {}, 'Lag'),
    h('p', { class: 'muted' }, 'Lagen sorteras efter ålder, flickor före pojkar. Antal träningar lämnas tomt för policyns standard (visas som förslag). Åldersgruppen räknas ut från födelseår men kan väljas manuellt.'),
    h('div', { class: 'table-wrap' },
      h('table', { class: 'form-table' },
        h('thead', {}, h('tr', {}, COLUMNS.map(([t, tip]) => h('th', tip ? { title: tip } : {}, t)))),
        h('tbody', {}, rows))),
    h('button', {
      class: 'primary',
      onclick: async () => {
        const name = (await promptDialog('Lagets namn, t.ex. F15 eller P11/12:', { title: 'Lägg till lag', okLabel: 'Lägg till' }))?.trim();
        if (!name) return;
        const id = teamIdFromName(name, state.teams.map((t) => t.id));
        state.teams.push({ id, name, gender: 'X', birthYears: [state.seasonStartYear - 10], squadSize: null });
        ctx.touch({ render: true });
      },
    }, 'Lägg till lag'),
  );
}
