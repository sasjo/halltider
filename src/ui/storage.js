// Reading and writing state (localStorage and imported JSON). No DOM.
import baseData from '../../data/sasong-2026-2027.json';
import { normalizeState, serializeState } from '../core/model.js';

export const STORAGE_KEY = 'halltider:state';

export function baseState() {
  return normalizeState(structuredClone(baseData));
}

/** Reads saved state; if it is missing or broken (or storage is unavailable) the seed data is used. */
export function loadState(storage, base = baseState) {
  try {
    const raw = storage ? storage.getItem(STORAGE_KEY) : null;
    if (!raw) return base();
    return normalizeState(JSON.parse(raw));
  } catch {
    return base();
  }
}

export function saveState(storage, state) {
  try {
    if (!storage) return false;
    storage.setItem(STORAGE_KEY, serializeState(state));
    return true;
  } catch {
    return false;
  }
}

/** Parses text from an imported file. Throws Error with an understandable Swedish message. */
export function parseImport(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('Filen är inte giltig JSON. Välj en fil som exporterats från den här appen.');
  }
  if (!raw || typeof raw !== 'object' || raw.app !== 'halltider') {
    throw new Error('Filen ser inte ut som en halltidsfil (saknar app: "halltider"). Välj en fil som exporterats från den här appen.');
  }
  try {
    return normalizeState(raw);
  } catch (e) {
    throw new Error(`Filen innehåller fel och kunde inte läsas: ${e.message}`);
  }
}

export function exportFileName(state) {
  return `halltider-${seasonSlug(state.season)}.json`;
}

export function seasonSlug(season) {
  return (season || 'ny-sasong').replace(/\//g, '-');
}

export function safeLocalStorage() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
