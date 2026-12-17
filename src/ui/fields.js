// Pure helper functions for forms and summaries.

/** "2012, 2013" -> [2012, 2013]. Invalid values are ignored. */
export function parseBirthYears(text) {
  return String(text ?? '')
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter((s) => /^\d{4}$/.test(s))
    .map(Number);
}

export function formatBirthYears(years) {
  return (years ?? []).join(', ');
}

/** Empty -> null; integer >= min -> number; otherwise undefined (invalid). */
export function parseOptionalInt(text, min = 0) {
  const s = String(text ?? '').trim();
  if (s === '') return null;
  if (!/^\d+$/.test(s)) return undefined;
  const n = Number(s);
  return n >= min ? n : undefined;
}

/** Changes the id of a team and updates references. Throws Error on empty or duplicate id. */
export function renameTeamId(state, oldId, newId) {
  const id = String(newId ?? '').trim();
  if (!id) throw new Error('Id får inte vara tomt.');
  if (id === oldId) return;
  if (state.teams.some((t) => t.id === id)) throw new Error(`Det finns redan ett lag med id ${id}.`);
  const team = state.teams.find((t) => t.id === oldId);
  if (!team) throw new Error(`Okänt lag ${oldId}.`);
  team.id = id;
  for (const e of [...state.schedule, ...(state.base?.schedule ?? [])]) if (e.teamId === oldId) e.teamId = id;
  for (const s of state.swaps ?? []) {
    if (s.a === oldId) s.a = id;
    if (s.b === oldId) s.b = id;
  }
}

/** Next free id with prefix, e.g. lb-1, lb-2. */
export function nextId(prefix, existing) {
  const used = new Set(existing);
  let n = 1;
  while (used.has(`${prefix}-${n}`)) n++;
  return `${prefix}-${n}`;
}

/** Groups validation findings per session. */
export function violationsByEntry(violations) {
  const map = new Map();
  for (const v of violations ?? []) {
    if (!v.entryId) continue;
    if (!map.has(v.entryId)) map.set(v.entryId, { errors: [], warnings: [] });
    map.get(v.entryId)[v.severity === 'error' ? 'errors' : 'warnings'].push(v.message);
  }
  return map;
}

/** Score, missing policy sessions and extra time for a generated variant. */
export function variantSummary(result) {
  const report = result.report ?? [];
  return {
    score: result.score,
    missing: report.reduce((s, r) => s + Math.max(0, (r.required ?? 0) - (r.policySessions ?? 0)), 0),
    extras: report.reduce((s, r) => s + (r.extraSessions ?? 0), 0),
    unplaced: (result.unplaced ?? []).length,
  };
}

export function statusLabel(status) {
  return { ok: 'OK', missing: 'Saknar pass', extra: 'Har extra' }[status] ?? status;
}
