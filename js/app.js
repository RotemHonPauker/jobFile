// Boot and glue: start-up, sorting, the top-level render functions, the
// settings modal, and Excel export / import. Row and column editing lives in
// rowsAndColumns.js; shared state in state.js.

import { LANGUAGES } from './languages.js';
import { clearRows, putAllRows } from './db.js';
import { exportToExcel, readWorkbookFile, planImport, finalizeImport, countsByDestination, hasOverflow } from './exportImport.js';
import { getApiKey, getColumns, saveColumns, getGroups, saveGroups, getActiveGroup, setActiveGroup, MAX_COLUMNS_PER_GROUP, getDirection, setDirection, getTextDirection, setTextDirection, getLanguages, setLanguages, getTheme, setTheme, getFixedColWidths, getSort, getResume, DEFAULT_COLUMN_TYPE } from './storage.js';
import { fmtErr, showToast } from './utils.js';
import { renderTable, initCellEditor } from './table.js';
import { initColMenu, initTabMenu, initCellContextMenu } from './tableMenus.js';
import { askConfirm, initConfirmModal, initApiKeyModal, openApiKeyModal, saveApiKey, BAD_KEY_MESSAGE } from './modals.js';
import { state } from './state.js';
import { loadRows, tableHandlers } from './rowsAndColumns.js';
import { initAutoFillSettings } from './autoFill.js';
import { initResumeSettings, initPosting } from './resume.js';
import { initBackup } from './backup.js';

/* ---------------- sorting ---------------- */

// The raw string value a sort key reads off a row - same field-key
// convention used everywhere else (cell editing, table.js's handlers).
function valueForSortKey(row, key) {
  if (key === '__company__') return row.company || '';
  if (key === '__role__') return row.role || '';
  return (row.fields && row.fields[key]) || '';
}

// Fixed fields are always plain text; a dynamic column's type comes from
// its own column definition.
function typeForSortKey(key) {
  if (key === '__company__' || key === '__role__') return 'text';
  const col = state.columns.find((c) => c.key === key);
  return (col && col.type) || DEFAULT_COLUMN_TYPE;
}

// Comparable number for one row's value, used only to rank "is this value
// usable for this type" - not to compare two values of different types.
// Empty, or a value that doesn't parse as the column's type, sorts as
// "invalid" and always lands at the end, whichever direction is active.
function sortRank(value, type) {
  const trimmed = (value || '').trim();
  if (!trimmed) return { valid: false };
  if (type === 'number') {
    const n = Number(trimmed);
    return Number.isFinite(n) ? { valid: true, n } : { valid: false };
  }
  if (type === 'date') {
    const t = Date.parse(trimmed);
    return Number.isFinite(t) ? { valid: true, n: t } : { valid: false };
  }
  return { valid: true, text: trimmed };
}

function compareRows(a, b, key, type, dir) {
  const ra = sortRank(valueForSortKey(a, key), type);
  const rb = sortRank(valueForSortKey(b, key), type);
  if (ra.valid !== rb.valid) return ra.valid ? -1 : 1; // invalid always last
  if (!ra.valid) return 0; // both invalid - keep their relative order
  let cmp;
  if (type === 'number' || type === 'date') cmp = ra.n - rb.n;
  else cmp = ra.text.localeCompare(rb.text, undefined, { sensitivity: 'base' });
  return dir === 'desc' ? -cmp : cmp;
}

// A sorted COPY for rendering - state.rows itself stays in insertion order,
// since nothing else (ids, indices into the DB) should have to care that
// the table is currently displayed in some other order. A hidden row isn't
// removed, just always ranked after every visible one, whatever the active
// sort or direction is - the same "always last" treatment an invalid sort
// value gets within compareRows, just one level up.
export function sortedRows() {
  const type = state.sort.key ? typeForSortKey(state.sort.key) : null;
  return state.rows
    .map((row, i) => ({ row, i })) // stable sort: keep original order among ties
    .sort((a, b) => {
      const ah = a.row.hidden ? 1 : 0;
      const bh = b.row.hidden ? 1 : 0;
      if (ah !== bh) return ah - bh;
      if (state.sort.key) {
        const cmp = compareRows(a.row, b.row, state.sort.key, type, state.sort.dir);
        if (cmp) return cmp;
      }
      return a.i - b.i;
    })
    .map((x) => x.row);
}

/* ---------------- rendering ---------------- */
export function renderTableOnly() {
  renderTable(
    document.getElementById('tableWrap'),
    sortedRows(),
    state.columns,
    state.groups,
    state.activeGroup,
    state.fixedColWidths,
    state.sort,
    tableHandlers
  );
}

export function renderAll() {
  renderTableOnly();
}

// Called from tableHandlers.onOpenSettings - the settings button now lives
// in the table's own tabs row (see tableHeader.js), rebuilt on every render,
// rather than being a static element wired once at boot.
export function openSettingsModal() {
  syncSettingsControls();
  document.getElementById('settingsModal').classList.add('open');
}

// The Gemini key and the Google backup live in their own window, opened by
// the cloud button next to the settings button.
export function openConnectionsModal() {
  syncSettingsControls();
  document.getElementById('connectionsModal').classList.add('open');
}

function initSettingsModal() {
  document.getElementById('settingsClose').addEventListener('click', () => {
    document.getElementById('settingsModal').classList.remove('open');
  });
  document.getElementById('connectionsClose').addEventListener('click', () => {
    document.getElementById('connectionsModal').classList.remove('open');
  });
  document.getElementById('backupGuideLink').addEventListener('click', () => {
    document.getElementById('backupGuideModal').classList.add('open');
  });
  document.getElementById('backupGuideClose').addEventListener('click', () => {
    document.getElementById('backupGuideModal').classList.remove('open');
  });
  document.getElementById('geminiGuideLink').addEventListener('click', () => {
    openApiKeyModal({ stepsOnly: true });
  });
  initGeminiKeyField();

  document.getElementById('dirLtrBtn').addEventListener('click', () => applyDirection('ltr'));
  document.getElementById('dirRtlBtn').addEventListener('click', () => applyDirection('rtl'));
  document.getElementById('textDirAutoBtn').addEventListener('click', () => applyTextDirection('auto'));
  document.getElementById('textDirLtrBtn').addEventListener('click', () => applyTextDirection('ltr'));
  document.getElementById('textDirRtlBtn').addEventListener('click', () => applyTextDirection('rtl'));
  buildLanguageGrid();
  document.getElementById('themeLightBtn').addEventListener('click', () => applyTheme('light'));
  document.getElementById('themeDarkBtn').addEventListener('click', () => applyTheme('dark'));
}

// One toggle per supported language. At least one stays selected: the last
// one is locked. The auto-fill window reads state.languages each time it opens.
function buildLanguageGrid() {
  const grid = document.getElementById('langGrid');
  LANGUAGES.forEach((l) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'langChip';
    b.dataset.code = l.code;
    const code = document.createElement('span');
    code.className = 'langChipCode';
    code.textContent = l.code;
    b.appendChild(code);
    b.appendChild(document.createTextNode(l.name));
    b.addEventListener('click', () => {
      const on = state.languages.includes(l.code);
      if (on && state.languages.length === 1) return;
      state.languages = LANGUAGES.map((x) => x.code).filter((c) => (c === l.code ? !on : state.languages.includes(c)));
      setLanguages(state.languages);
      syncSettingsControls();
    });
    grid.appendChild(b);
  });
}

function initGeminiKeyField() {
  const input = document.getElementById('geminiKeyInput');
  const msg = document.getElementById('geminiKeyMsg');
  const showBtn = document.getElementById('geminiKeyShowBtn');
  const saveBtn = document.getElementById('geminiKeySaveBtn');
  showBtn.addEventListener('click', () => {
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    showBtn.textContent = show ? 'Hide' : 'Show';
  });
  saveBtn.addEventListener('click', async () => {
    const key = input.value.trim();
    if (!key) {
      msg.style.color = '';
      msg.textContent = 'Please enter a key.';
      return;
    }
    if (key === state.apiKey) {
      msg.style.color = 'var(--text)';
      msg.textContent = 'This key is already saved.';
      return;
    }
    saveBtn.disabled = true;
    msg.style.color = 'var(--text)';
    msg.textContent = 'Checking that the key works…';
    try {
      await saveApiKey(key);
      msg.textContent = 'Saved. The key works.';
    } catch {
      msg.style.color = '';
      msg.textContent = BAD_KEY_MESSAGE;
    } finally {
      saveBtn.disabled = false;
    }
  });
}

// The theme actually showing: the saved choice, or the system's.
function currentTheme() {
  if (state.theme) return state.theme;
  return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function applyTheme(theme) {
  state.theme = theme;
  setTheme(theme);
  document.documentElement.setAttribute('data-theme', theme);
  syncSettingsControls();
}

function applyTextDirection(dir) {
  state.textDirection = dir;
  setTextDirection(dir);
  document.documentElement.setAttribute('data-text-dir', dir);
  syncSettingsControls();
  renderAll();
}

function syncSettingsControls() {
  document.getElementById('dirLtrBtn').classList.toggle('active', state.direction === 'ltr');
  document.getElementById('dirRtlBtn').classList.toggle('active', state.direction === 'rtl');
  ['auto', 'ltr', 'rtl'].forEach((d) => {
    document.getElementById('textDir' + d[0].toUpperCase() + d.slice(1) + 'Btn').classList.toggle('active', state.textDirection === d);
  });
  const theme = currentTheme();
  document.getElementById('themeLightBtn').classList.toggle('active', theme === 'light');
  document.getElementById('themeDarkBtn').classList.toggle('active', theme === 'dark');
  document.querySelectorAll('.langChip').forEach((b) => {
    const on = state.languages.includes(b.dataset.code);
    b.classList.toggle('active', on);
    b.classList.toggle('locked', on && state.languages.length === 1);
  });
  const keyInput = document.getElementById('geminiKeyInput');
  if (document.activeElement !== keyInput) keyInput.value = state.apiKey || '';
}

function applyDirection(dir) {
  state.direction = dir;
  setDirection(dir);
  document.documentElement.setAttribute('dir', dir);
  syncSettingsControls();
  renderAll();
}

/* ---------------- export / import (Excel) ---------------- */
function showDataMsg(text) {
  document.getElementById('dataMsg').textContent = text;
}

function initDataSettings() {
  document.getElementById('exportDataBtn').addEventListener('click', () => {
    exportToExcel(state.rows, state.columns, state.groups);
  });
  document.getElementById('importDataBtn').addEventListener('click', () => {
    document.getElementById('importFileInput').click();
  });
  document.getElementById('importFileInput').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = ''; // so picking the same file again still fires 'change'
    if (file) await handleImportFile(file);
  });
}

async function handleImportFile(file) {
  showDataMsg('');
  let sheets;
  try {
    sheets = await readWorkbookFile(file);
  } catch (err) {
    showDataMsg("Couldn't read that file: " + fmtErr(err));
    return;
  }
  const plan = planImport(sheets);
  if (plan.error) {
    showDataMsg(plan.error);
    return;
  }

  if (hasOverflow(plan.assignments)) {
    openImportMapModal(plan);
    return;
  }
  await confirmAndApplyImport(plan.parsedSheets, plan.assignments, plan.rowCount);
}

async function confirmAndApplyImport(parsedSheets, assignments, rowCount) {
  const ok = await askConfirm(
    'Import from Excel?',
    'This replaces everything currently in the table - all tabs, columns and opportunities.',
    "This can't be undone.",
    'Import'
  );
  if (!ok) return;
  await applyImport(parsedSheets, assignments, rowCount);
}

async function applyImport(parsedSheets, assignments, rowCount) {
  const { groups, columns, rows } = finalizeImport(parsedSheets, assignments, rowCount);
  saveGroups(groups);
  saveColumns(columns);
  await clearRows();
  await putAllRows(rows);

  state.groups = groups;
  state.columns = columns;
  state.rows = rows;
  state.activeGroup = groups[0] ? groups[0].id : '';
  setActiveGroup(state.activeGroup);
  renderAll();
  showDataMsg('Imported ' + rows.length + ' opportunities across ' + groups.length + ' tab' + (groups.length === 1 ? '' : 's') + '.');
}

// Only reached when some tab would end up with more than 10 columns (see
// hasOverflow) - lets the person move columns to another tab, or a brand
// new one, before anything is actually written.
function openImportMapModal(plan) {
  const { parsedSheets, assignments, rowCount } = plan;
  const sheetNames = parsedSheets.map((s) => s.name);
  const extraTabs = [];
  const list = document.getElementById('importMapList');
  const countsEl = document.getElementById('importMapCounts');
  const err = document.getElementById('importMapErr');
  const newTabInput = document.getElementById('importMapNewTabName');

  function allTabNames() {
    return Array.from(new Set([...sheetNames, ...extraTabs, ...assignments.map((a) => a.destination)]));
  }

  function renderCounts() {
    const counts = countsByDestination(assignments);
    countsEl.innerHTML = '';
    allTabNames().forEach((name) => {
      const n = counts[name] || 0;
      const span = document.createElement('span');
      span.className = 'importMapCount' + (n > MAX_COLUMNS_PER_GROUP ? ' over' : '');
      span.textContent = name + ': ' + n + '/' + MAX_COLUMNS_PER_GROUP;
      countsEl.appendChild(span);
    });
  }

  function renderList() {
    list.innerHTML = '';
    const names = allTabNames();
    assignments.forEach((a) => {
      const row = document.createElement('div');
      row.className = 'importMapRow';
      const label = document.createElement('span');
      label.className = 'importMapLabel';
      label.title = a.label + ' (from ' + a.sheet + ')';
      label.textContent = a.label + ' (from ' + a.sheet + ')';
      const select = document.createElement('select');
      names.forEach((name) => {
        const opt = document.createElement('option');
        opt.value = name;
        opt.textContent = name;
        if (name === a.destination) opt.selected = true;
        select.appendChild(opt);
      });
      select.addEventListener('change', () => {
        a.destination = select.value;
        err.textContent = '';
        renderCounts();
      });
      row.appendChild(label);
      row.appendChild(select);
      list.appendChild(row);
    });
  }

  err.textContent = '';
  newTabInput.value = '';
  renderCounts();
  renderList();
  document.getElementById('importMapModal').classList.add('open');

  document.getElementById('importMapAddTab').onclick = () => {
    const name = newTabInput.value.trim();
    if (!name) return;
    if (!allTabNames().includes(name)) extraTabs.push(name);
    newTabInput.value = '';
    renderList();
    renderCounts();
  };

  document.getElementById('importMapCancel').onclick = () => {
    document.getElementById('importMapModal').classList.remove('open');
  };
  document.getElementById('importMapConfirm').onclick = async () => {
    if (hasOverflow(assignments)) {
      err.textContent = 'At least one tab still has more than ' + MAX_COLUMNS_PER_GROUP + ' columns. Move more columns before continuing.';
      return;
    }
    document.getElementById('importMapModal').classList.remove('open');
    await confirmAndApplyImport(parsedSheets, assignments, rowCount);
  };
}

/* ---------------- boot ---------------- */
async function boot() {
  initCellEditor();
  initColMenu();
  initTabMenu();
  initCellContextMenu();
  initConfirmModal();
  initSettingsModal();
  initAutoFillSettings();
  initPosting();

  initDataSettings();
  initApiKeyModal((key) => {
    state.apiKey = key;
    syncSettingsControls();
    showToast('Gemini is connected. You can run it again now.');
  });

  state.groups = getGroups();
  state.columns = getColumns(); // self-heals columns that predate tabs/groups
  const savedActiveGroup = getActiveGroup();
  state.activeGroup = state.groups.some((g) => g.id === savedActiveGroup)
    ? savedActiveGroup
    : state.groups[0]
    ? state.groups[0].id
    : '';
  state.apiKey = getApiKey();
  state.resume = getResume();
  initResumeSettings(); // after the line above: it shows what was just loaded
  state.direction = getDirection();
  state.textDirection = getTextDirection();
  state.languages = getLanguages();
  state.theme = getTheme();
  state.fixedColWidths = getFixedColWidths();
  state.sort = getSort();
  document.documentElement.setAttribute('dir', state.direction);
  document.documentElement.setAttribute('data-text-dir', state.textDirection);
  if (state.theme) document.documentElement.setAttribute('data-theme', state.theme);

  await loadRows();
  renderAll();
  initBackup(); // after the rows are loaded: it compares them with the last backup
}

boot();