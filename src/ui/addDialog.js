import { formDialog } from './dialog.js';
import { compareTeams, formatTime, DAY_NAMES } from '../core/model.js';
import { canPlace } from './grid.js';

export const ADD_LENGTHS = [30, 60, 90, 120];

/**
 * Asks for the details of a new session starting in the clicked cell.
 * Resolves with an entry (for addEntry) or null if the user cancels.
 */
export async function addSessionDialog(state, report, hall, day, half, minute) {
  const teams = [...state.teams].sort(compareTeams(state));
  const missing = (teamId) => {
    const r = (report ?? []).find((x) => x.teamId === teamId);
    return Boolean(r) && r.policySessions < r.required;
  };
  const from = formatTime(minute);
  const twoHalves = hall.halves === 2;
  const build = (v) => ({
    teamId: v.teamId,
    hall: hall.id,
    day,
    from,
    to: formatTime(minute + Number(v.length)),
    half: twoHalves ? v.half : 'full',
    kind: v.kind,
  });
  // Default: the first team that lacks policy sessions, with type Policytid; otherwise Extratid.
  const first = teams.find((x) => missing(x.id)) ?? teams[0];
  const fields = [
    { key: 'teamId', label: 'Lag', type: 'select', required: true, value: first?.id, options: teams.map((x) => [x.id, x.name]) },
    { key: 'length', label: 'Längd', type: 'select', value: '60', options: ADD_LENGTHS.map((m) => [String(m), `${m} min`]) },
    ...(twoHalves ? [{
      key: 'half', label: 'Plan', type: 'radio', value: half === 'A' || half === 'B' ? half : 'full',
      options: [['A', 'Halva A'], ['B', 'Halva B'], ['full', 'Helplan']],
    }] : []),
    { key: 'kind', label: 'Typ', type: 'radio', value: first && missing(first.id) ? 'policy' : 'extra', options: [['policy', 'Policytid'], ['extra', 'Extratid']] },
  ];
  const values = await formDialog({
    title: 'Lägg till pass',
    message: `${hall.name}, ${DAY_NAMES[day].toLowerCase()} ${from}`,
    fields,
    okLabel: 'Lägg till',
    validate: (v) => (canPlace(state, build(v), build(v))
      ? null
      : 'Passet krockar med ett annat pass eller ligger utanför hallens tider.'),
  });
  return values ? build(values) : null;
}
