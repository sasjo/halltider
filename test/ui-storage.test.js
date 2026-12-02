// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { loadState, saveState, parseImport, STORAGE_KEY, baseState, exportFileName } from '../src/ui/storage.js';
import { serializeState } from '../src/core/model.js';
import {
  parseBirthYears, parseOptionalInt, renameTeamId, nextId, violationsByEntry, variantSummary,
} from '../src/ui/fields.js';

const memory = (init = {}) => {
  const m = { ...init };
  return { getItem: (k) => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = v; }, m };
};

describe('storage', () => {
  it('seed data is loaded when nothing is saved', () => {
    const s = loadState(memory());
    expect(s.season).toBe('2026/2027');
    expect(s.teams.length).toBeGreaterThan(0);
  });

  it('broken JSON gives seed data, not an exception', () => {
    expect(loadState(memory({ [STORAGE_KEY]: '{trasig' })).season).toBe('2026/2027');
    expect(loadState(memory({ [STORAGE_KEY]: '{"version":99}' })).season).toBe('2026/2027');
  });

  it('unavailable storage is handled', () => {
    const boom = { getItem() { throw new Error('blockerad'); }, setItem() { throw new Error('full'); } };
    expect(loadState(boom).season).toBe('2026/2027');
    expect(loadState(null).season).toBe('2026/2027');
    expect(saveState(boom, baseState())).toBe(false);
    expect(saveState(null, baseState())).toBe(false);
  });

  it('save and read back', () => {
    const st = memory();
    const s = baseState();
    s.season = '2027/2028';
    expect(saveState(st, s)).toBe(true);
    expect(loadState(st).season).toBe('2027/2028');
  });

  it('import: invalid JSON, wrong file and broken content give an understandable error', () => {
    expect(() => parseImport('inte json')).toThrow(/inte giltig JSON/);
    expect(() => parseImport('{"foo":1}')).toThrow(/halltidsfil/);
    expect(() => parseImport('null')).toThrow(/halltidsfil/);
    expect(() => parseImport('{"app":"halltider","version":42}')).toThrow(/kunde inte läsas.*version/);
  });

  it('import of a valid export works', () => {
    const s = baseState();
    expect(parseImport(serializeState(s)).teams).toHaveLength(s.teams.length);
    expect(exportFileName(s)).toBe('halltider-2026-2027.json');
  });
});

describe('fields', () => {
  it('parseBirthYears', () => {
    expect(parseBirthYears('2012, 2013;2014 abc 99')).toEqual([2012, 2013, 2014]);
    expect(parseBirthYears('')).toEqual([]);
  });
  it('parseOptionalInt', () => {
    expect(parseOptionalInt('')).toBeNull();
    expect(parseOptionalInt(' 3 ')).toBe(3);
    expect(parseOptionalInt('x')).toBeUndefined();
    expect(parseOptionalInt('-1')).toBeUndefined();
  });
  it('renameTeamId updates sessions and swaps, rejects duplicates', () => {
    const s = { teams: [{ id: 'a' }, { id: 'b' }], schedule: [{ teamId: 'a' }], swaps: [{ a: 'a', b: 'b' }] };
    expect(() => renameTeamId(s, 'a', 'b')).toThrow(/redan/);
    expect(() => renameTeamId(s, 'a', ' ')).toThrow(/tomt/);
    renameTeamId(s, 'a', 'c');
    expect(s.teams[0].id).toBe('c');
    expect(s.schedule[0].teamId).toBe('c');
    expect(s.swaps[0].a).toBe('c');
  });
  it('nextId, violationsByEntry, variantSummary', () => {
    expect(nextId('lb', ['lb-1', 'lb-2'])).toBe('lb-3');
    const m = violationsByEntry([{ entryId: 'x', severity: 'error', message: 'e' }, { entryId: 'x', severity: 'warning', message: 'w' }, { severity: 'error', message: 'z' }]);
    expect(m.get('x')).toEqual({ errors: ['e'], warnings: ['w'] });
    expect(m.size).toBe(1);
    expect(variantSummary({ score: 5, report: [{ required: 2, policySessions: 1, extraSessions: 1 }, { required: 1, policySessions: 2, extraSessions: 0 }], unplaced: [] }))
      .toEqual({ score: 5, missing: 1, extras: 1, unplaced: 0 });
  });
});
