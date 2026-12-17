/** Persisted console preferences (localStorage): keys prefs, record mode, metronome, grid view. */
import { normalizePerformPrefs } from '../keys/perform.js';
import { METRONOME_PREFS_KEY, normalizeMetronomePrefs } from '../sequencer/metronome.js';
import { GRID_VIEW_PREFS_KEY, normalizeGridViewPrefs } from '../sequencer/staff.js';

export const KEYS_INST_STORAGE = 'magicbeatz-keys-inst-v1';
export const KEYS_CURVE_STORAGE = 'magicbeatz-keys-curve-v1';
export const KEYS_PERFORM_STORAGE = 'magicbeatz-keys-perform-v1';
let keysPerform = loadKeysPerformPref();
export function loadKeysInstrumentPref() {
  try { return localStorage.getItem(KEYS_INST_STORAGE) || ''; } catch { return ''; }
}
export function saveKeysInstrumentPref(id) {
  try { if (id) localStorage.setItem(KEYS_INST_STORAGE, id); } catch { /* ignore */ }
}
export function loadKeysCurvePref() {
  try { return localStorage.getItem(KEYS_CURVE_STORAGE) || ''; } catch { return ''; }
}
export function saveKeysCurvePref(curve) {
  try { if (curve) localStorage.setItem(KEYS_CURVE_STORAGE, curve); } catch { /* ignore */ }
}
export function loadKeysPerformPref() {
  try {
    const raw = localStorage.getItem(KEYS_PERFORM_STORAGE);
    return normalizePerformPrefs(raw ? JSON.parse(raw) : null);
  } catch {
    return normalizePerformPrefs(null);
  }
}
export function saveKeysPerformPref(prefs) {
  try { localStorage.setItem(KEYS_PERFORM_STORAGE, JSON.stringify(prefs)); } catch { /* ignore */ }
}

// Record mode: `overdub` layers passes, `replace` rewrites what you re-play.
const RECORD_MODE_STORAGE = 'magicbeatz-record-mode-v1';
export const RECORD_MODES = ['overdub', 'replace'];
export function loadRecordModePref() {
  try {
    const raw = localStorage.getItem(RECORD_MODE_STORAGE);
    return RECORD_MODES.includes(raw) ? raw : 'overdub';
  } catch {
    return 'overdub';
  }
}
export function saveRecordModePref(mode) {
  try { localStorage.setItem(RECORD_MODE_STORAGE, mode); } catch { /* ignore */ }
}

export function loadMetronomePrefs() {
  try {
    const raw = localStorage.getItem(METRONOME_PREFS_KEY);
    return normalizeMetronomePrefs(raw ? JSON.parse(raw) : null);
  } catch {
    return normalizeMetronomePrefs(null);
  }
}

export function saveMetronomePrefs(prefs) {
  try { localStorage.setItem(METRONOME_PREFS_KEY, JSON.stringify(prefs)); } catch { /* ignore */ }
}


export function loadGridViewPrefs() {
  try {
    const raw = localStorage.getItem(GRID_VIEW_PREFS_KEY);
    return normalizeGridViewPrefs(raw ? JSON.parse(raw) : null);
  } catch {
    return normalizeGridViewPrefs(null);
  }
}

export function saveGridViewPrefs(prefs) {
  try {
    localStorage.setItem(GRID_VIEW_PREFS_KEY, JSON.stringify(normalizeGridViewPrefs(prefs)));
  } catch { /* ignore */ }
}

