import { h } from './dom.js';
import { groupOf } from '../core/model.js';
import { parseBirthYears, formatBirthYears, parseOptionalInt, renameTeamId, nextId } from './fields.js';

function autoGroupLabel(ctx, team) {
  try {
    const { policy, seasonStartYear } = ctx.state;
    return groupOf({ ...team, group: undefined }, policy, seasonStartYear).name;
  } catch {
    return '–';
  }
}

function effectiveGroupLabel(ctx, team) {
  try {
    return groupOf(team, ctx.state.policy, ctx.state.seasonStartYear).name;
  } catch (e) {
    return e.message;
  }
}

export function renderTeams(ctx) {
  const state = ctx.state;
  const groups = state.policy.groups;

  const rows = state.teams.map((team) => {
    const groupCell = h('td', { class: 'group-cell' });
    const refreshGroup = () => {
      groupCell.textContent = '';
      groupCell.append(h('div', {}, effectiveGroupLabel(ctx, team)));
      if (team.group) groupCell.append(h('small', { class: 'muted' }, `auto: ${autoGroupLabel(ctx, team)}`));
    };
    refreshGroup();
    const defaultSessions = (() => {
      try { return groupOf(team, state.policy, state.seasonStartYear).sessions; } catch { return ''; }
    })();

    const text = (field, opts = {}) => h('input', {
      type: 'text', value: team[field] ?? '', class: opts.class || '',
      onchange: (e) => { team[field] = e.target.value; ctx.touch({ render: false }); },
    });
    const check = (field) => h('input', {
      type: 'checkbox', checked: Boolean(team[field]),
      onchange: (e) => { team[field] = e.target.checked; ctx.touch({ render: false }); },
    });
    const intInput = (field, placeholder = '') => {
      const input = h('input', {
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
      return input;
    };

    return h('tr', {},
      h('td', {}, h('input', {
        type: 'text', class: 'id', value: team.id,
        onchange: (e) => {
          try { renameTeamId(state, team.id, e.target.value); ctx.touch({ render: true }); }
          catch (err) { ctx.toast(err.message, 'error'); e.target.value = team.id; }
        },
      })),
      h('td', {}, text('name')),
      h('td', {}, h('select', {
        value: team.gender, onchange: (e) => { team.gender = e.target.value; ctx.touch({ render: false }); },
      }, h('option', { value: 'F' }, 'F'), h('option', { value: 'P' }, 'P'), h('option', { value: 'X' }, 'X'))),
      h('td', {}, h('input', {
        type: 'text', class: 'years', value: formatBirthYears(team.birthYears), placeholder: '2012, 2013',
        onchange: (e) => {
          team.birthYears = parseBirthYears(e.target.value);
          e.target.value = formatBirthYears(team.birthYears);
          refreshGroup();
          ctx.touch({ render: false });
        },
      })),
      groupCell,
      h('td', {}, h('select', {
        value: team.group || '',
        onchange: (e) => {
          if (e.target.value) team.group = e.target.value; else delete team.group;
          refreshGroup();
          ctx.touch({ render: false });
        },
      }, h('option', { value: '' }, 'Automatisk'), groups.map((g) => h('option', { value: g.id }, g.name)))),
      h('td', {}, intInput('squadSize')),
      h('td', {}, intInput('sessions', defaultSessions)),
      h('td', {}, intInput('declinedSessions', 0)),
      h('td', { class: 'center' }, check('declinesExtras')),
      h('td', { class: 'center' }, check('wantsSunderbyskolanExtra')),
      h('td', {}, text('note', { class: 'note' })),
      h('td', {}, h('button', {
        class: 'danger small', title: 'Ta bort lag',
        onclick: () => {
          const used = state.schedule.filter((e) => e.teamId === team.id).length;
          const msg = used ? `Ta bort ${team.name || team.id}? Lagets ${used} pass i schemat tas också bort.` : `Ta bort ${team.name || team.id}?`;
          if (!confirm(msg)) return;
          state.teams = state.teams.filter((t) => t !== team);
          state.schedule = state.schedule.filter((e) => e.teamId !== team.id);
          ctx.touch({ render: true });
        },
      }, 'Ta bort')),
    );
  });

  return h('section', { class: 'panel' },
    h('h2', {}, 'Lag'),
    h('p', { class: 'muted' }, 'Antal träningar lämnas tomt för policyns standard (visas som förslag). Åldersgruppen beräknas från födelseår, men kan åsidosättas.'),
    h('div', { class: 'table-wrap' },
      h('table', { class: 'form-table' },
        h('thead', {}, h('tr', {},
          ['Id', 'Namn', 'Kön', 'Födelseår', 'Åldersgrupp', 'Åsidosätt grupp', 'Trupp', 'Antal träningar', 'Avstådda tider', 'Tackar nej till extra', 'Extra i Sunderbyskolan', 'Anteckning', '']
            .map((t) => h('th', {}, t)))),
        h('tbody', {}, rows))),
    h('button', {
      class: 'primary',
      onclick: () => {
        const id = nextId('lag', state.teams.map((t) => t.id));
        state.teams.push({ id, name: id, gender: 'X', birthYears: [state.seasonStartYear - 10], squadSize: null });
        ctx.touch({ render: true });
      },
    }, 'Lägg till lag'),
  );
}
