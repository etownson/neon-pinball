// Custom tables: saved in localStorage, exported to / imported from JSON files.
import { normalizeSpec, setCustomTables, SPEC_VERSION } from './table.js';

const STORE_KEY = 'neonNebula.customTables.v1';
const FILE_FORMAT = 'neon-pinball-tables';

export function loadCustom() {
  let raw = [];
  try { raw = JSON.parse(localStorage.getItem(STORE_KEY)) ?? []; } catch { /* ignore */ }
  const specs = [];
  for (const r of Array.isArray(raw) ? raw : []) {
    try { specs.push(normalizeSpec({ ...r, custom: true })); } catch { /* skip broken entry */ }
  }
  setCustomTables(specs);
  return specs;
}

// Returns false if the browser refused to store (quota, private mode, ...).
export function saveCustom(specs) {
  setCustomTables(specs);
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(specs));
    return true;
  } catch {
    return false;
  }
}

// Download one or more specs as a .json file.
export function exportFile(specs, filename) {
  const clean = specs.map(({ custom, ...s }) => s);
  const data = { format: FILE_FORMAT, version: SPEC_VERSION, exported: new Date().toISOString(), tables: clean };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// Parse an imported file. Accepts a bundle ({tables: [...]}), a bare array,
// or a single table spec. Resolves to { specs, errors }.
export async function importFile(file) {
  if (file.size > 2_000_000) throw new Error('file is larger than 2 MB');
  let data;
  try { data = JSON.parse(await file.text()); } catch { throw new Error('not valid JSON'); }
  const list = Array.isArray(data) ? data
    : Array.isArray(data?.tables) ? data.tables
    : [data];
  if (data?.format && data.format !== FILE_FORMAT && !Array.isArray(data?.tables) && data.format !== 'neon-pinball-table') {
    throw new Error(`unknown file format "${data.format}"`);
  }
  const specs = [], errors = [];
  list.slice(0, 50).forEach((raw, i) => {
    try { specs.push(normalizeSpec({ ...raw, custom: true })); } catch (e) { errors.push(`table ${i + 1}: ${e.message}`); }
  });
  return { specs, errors };
}
