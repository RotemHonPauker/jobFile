// Shared, mutable app state - the one object every other module reads and
// writes. Lives in its own file so the modules that use it don't have to
// import each other just to reach it.

import { DEFAULT_COLUMNS, DEFAULT_GROUPS } from './storage.js';

export const state = {
  rows: [],
  columns: DEFAULT_COLUMNS.slice(),
  groups: DEFAULT_GROUPS.slice(), // tabs the columns are organized into
  activeGroup: DEFAULT_GROUPS[0].id,
  apiKey: '',
  resume: { text: '', fileName: '', updatedAt: 0 }, // see getResume in storage.js
  direction: 'ltr', // the table's direction
  textDirection: 'auto', // 'auto' | 'ltr' | 'rtl' - the text inside cells
  languages: ['EN', 'HE'], // codes chosen in Settings (see languages.js)
  theme: '', // 'light' | 'dark', or '' to follow the system
  fixedColWidths: { star: 36, company: 150, role: 160 },
  // One sort for the whole table (see sortedRows in app.js), independent of
  // the active tab - { key: null, dir: 'asc' } means "unsorted" (insertion
  // order). key is a dynamic column's key, or '__company__'/'__role__' for a
  // fixed field.
  sort: { key: null, dir: 'asc' },
  // Id of the row an auto-fill is running for, or null. While set, every
  // row's auto-fill button is disabled - one run at a time, no queue.
  autoFillRowId: null,
};

export function rowsById() {
  const map = {};
  state.rows.forEach((r) => (map[r.id] = r));
  return map;
}