// Boot and glue: start-up, sorting, the top-level render functions, the
// settings modal, and Excel export / import. Row and column editing lives in
// rowsAndColumns.js, chats in chat.js; shared state in state.js.

import { clearRows, putAllRows } from './db.js';
import { exportToExcel, readWorkbookFile, planImport, finalizeImport, countsByDestination, hasOverflow } from './exportImport.js';
import { getApiKey, getColumns, saveColumns, getGroups, saveGroups, getActiveGroup, setActiveGroup, MAX_COLUMNS_PER_GROUP, getDirection, setDirection, getPanelSide, setPanelSide, getPanelWidth, getFixedColWidths, getSort, DEFAULT_COLUMN_TYPE } from './storage.js';
import { fmtErr } from './utils.js';
import { renderTable, initCellEditor } from './table.js';
import { initColMenu, initTabMenu, initCellContextMenu } from './tableMenus.js';
import { initReviewModal } from './reviewModal.js';
import { askConfirm, initConfirmModal, initApiKeyModal, openApiKeyModal } from './modals.js';
import { state } from './state.js';
import { loadRows, tableHandlers } from './rowsAndColumns.js';
import { renderPanelsOnly, initPanelResize } from './chat.js';

/* ---------------- sorting ---------------- */

// The raw string value a sort key reads off a row - same field-key
// convention used everywhere else (cell editing, table.js's handlers).
function valueForSortKey(row, key) {
  if (key === '__company__') return row.company || '';
  if (key === '__role__') return row.role || '';
  if (key === '__link__') return row.link || '';
  return (row.fields && row.fields[key]) || '';
}

// Fixed fields are always plain text; a dynamic column's type comes from
// its own column definition.
function typeForSortKey(key) {
  if (key === '__company__' || key === '__role__' || key === '__link__') return 'text';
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
  if (type === 'text') cmp = ra.text.localeCompare(rb.text, undefined, { sensitivity: 'base' });
  else cmp = ra.n - rb.n;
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
    state.selectedChatRowIds.size,
    tableHandlers
  );
}

export function renderAll() {
  renderTableOnly();
  renderPanelsOnly();
}

// Called from tableHandlers.onOpenSettings - the settings button now lives
// in the table's own tabs row (see tableHeader.js), rebuilt on every render,
// rather than being a static element wired once at boot.
export function openSettingsModal() {
  syncSettingsControls();
  document.getElementById('settingsModal').classList.add('open');
}

function initSettingsModal() {
  document.getElementById('settingsClose').addEventListener('click', () => {
    document.getElementById('settingsModal').classList.remove('open');
  });
  document.getElementById('changeApiKeyBtn').addEventListener('click', () => {
    openApiKeyModal({ allowCancel: true });
  });

  document.getElementById('dirLtrBtn').addEventListener('click', () => applyDirection('ltr'));
  document.getElementById('dirRtlBtn').addEventListener('click', () => applyDirection('rtl'));
  document.getElementById('panelLeftBtn').addEventListener('click', () => applyPanelSide('left'));
  document.getElementById('panelRightBtn').addEventListener('click', () => applyPanelSide('right'));
}

function syncSettingsControls() {
  document.getElementById('dirLtrBtn').classList.toggle('active', state.direction === 'ltr');
  document.getElementById('dirRtlBtn').classList.toggle('active', state.direction === 'rtl');
  document.getElementById('panelLeftBtn').classList.toggle('active', state.panelSide === 'left');
  document.getElementById('panelRightBtn').classList.toggle('active', state.panelSide === 'right');
}

function applyDirection(dir) {
  state.direction = dir;
  setDirection(dir);
  document.documentElement.setAttribute('dir', dir);
  syncSettingsControls();
  renderAll();
}

function applyPanelSide(side) {
  state.panelSide = side;
  setPanelSide(side);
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

// Only reached when some tab would end up with more than 7 columns (see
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
  initReviewModal();
  initSettingsModal();
  initDataSettings();
  initPanelResize();
  initApiKeyModal((key) => {
    state.apiKey = key;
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
  state.direction = getDirection();
  state.panelSide = getPanelSide();
  state.panelWidth = getPanelWidth();
  state.fixedColWidths = getFixedColWidths();
  state.sort = getSort();
  document.documentElement.setAttribute('dir', state.direction);

  await loadRows();
  renderAll();

  if (!state.apiKey) {
    openApiKeyModal({ allowCancel: true });
  }
}

boot();