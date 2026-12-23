// Everything about the table's data: opportunities (rows) - load, add, edit,
// star, hide, move, resize, copy - and the columns / tabs (groups) they are
// organized into. Also the handler objects (tableHandlers, groupHandlers)
// that hand these actions to the table UI in table.js.

import { getAllRows, putRow, deleteRow as dbDeleteRow } from './db.js';
import { saveColumns, saveGroups, setActiveGroup, MAX_COLUMNS_PER_GROUP, saveFixedColWidths, GROUP_COLOR_PALETTE, DEFAULT_COL_WIDTH, saveSort, COLUMN_TYPES } from './storage.js';
import { newId, rowLabel } from './utils.js';
import { flashCellFor, DRAFT_ROW_ID } from './table.js';
import { askConfirm } from './modals.js';
import { openAutoFillSettings, runAutoFill, clearAutoMarks, touchAutoFilled, acceptSuggestion, discardSuggestion, acceptAllSuggestions } from './autoFill.js';
import { openPosting, openResume } from './resume.js';
import { state } from './state.js';
import { sortedRows, renderTableOnly, renderAll, openSettingsModal, openConnectionsModal } from './app.js';

/* ---------------- rows (opportunities): load / persist ---------------- */
export async function loadRows() {
  state.rows = await getAllRows();
}

async function removeRow(row) {
  await dbDeleteRow(row.id);
  state.rows = state.rows.filter((r) => r.id !== row.id);
  renderAll();
}

// The table's one blank "draft" row (shown instead of an empty-state message
// when there are no opportunities yet) isn't a real row in state.rows - it
// only becomes one the moment any of its cells is actually filled in.
async function createRowFromDraft(colKey, value) {
  if (!value) return; // nothing typed - leave the draft row as it was
  // New rows go to the top of the list, just under the draft row. Row order
  // is createdAt ascending (that's how rows load from IndexedDB), so a
  // createdAt one below the current minimum puts the row first - and keeps
  // it first after a reload.
  const minCreated = state.rows.length ? Math.min(...state.rows.map((r) => r.createdAt || 0)) : Date.now();
  const row = { id: newId('r'), company: '', role: '', fields: {}, createdAt: minCreated - 1 };
  if (colKey === '__company__') row.company = value;
  else if (colKey === '__role__') row.role = value;
  else row.fields[colKey] = value;
  await putRow(row);
  state.rows.unshift(row);
  renderAll();
  flashCellFor(row.id, colKey);
}

async function saveRowField(rowId, colKey, value) {
  const row = state.rows.find((r) => r.id === rowId);
  if (!row) return;
  if (colKey === '__company__') row.company = value;
  else if (colKey === '__role__') row.role = value;
  else row.fields[colKey] = value;
  // Typing into a cell settles whatever auto-fill left on it (its dot, or a
  // suggestion waiting there).
  const hadMarks = clearAutoMarks(row, colKey);
  await putRow(row);
  // Company and role get a full re-render (a sort on them can move the row).
  // Everything else (every dynamic column) is cheaper: just push the new
  // text into that one cell instead of rebuilding the whole table - except
  // a link column, whose "open link" icon only a real render adds or
  // removes.
  const col = state.columns.find((c) => c.key === colKey);
  if (colKey === '__company__' || colKey === '__role__' || (col && col.type === 'link') || hadMarks) {
    renderAll();
    flashCellFor(rowId, colKey);
  } else {
    flashCellFor(rowId, colKey, value);
  }
}

async function toggleStar(rowId) {
  const row = state.rows.find((r) => r.id === rowId);
  if (!row) return;
  row.starred = !row.starred;
  await putRow(row);
  renderTableOnly();
}

// Manual row order is the order of state.rows (= createdAt, which is what the
// DB index loads by). With a column sort active, the table shows a different
// order than state.rows; moving a row then first "freezes" what's on screen as
// the manual order and turns the sort indicator off (see moveRow), so the
// neighbor is always the one next to it in the order currently displayed.
function displayedVisibleRows() {
  return (state.sort.key ? sortedRows() : state.rows).filter((r) => !r.hidden);
}

function visibleNeighbor(rowId, dir) {
  const visible = displayedVisibleRows();
  const i = visible.findIndex((r) => r.id === rowId);
  if (i === -1) return null;
  return visible[i + dir] || null;
}

async function moveRow(rowId, dir) {
  const other = visibleNeighbor(rowId, dir);
  const row = state.rows.find((r) => r.id === rowId);
  if (!other || !row) return;
  if (state.sort.key) {
    // Keep the rows exactly as displayed (hidden ones already sort last),
    // but switch the column's sort indicator off.
    state.rows = sortedRows();
    state.sort = { key: null, dir: 'asc' };
    saveSort(state.sort);
  }
  // Swap the two rows' positions, then re-number createdAt so it's strictly
  // increasing in the new order (rows created in the same millisecond share a
  // timestamp, so swapping timestamps alone wouldn't change anything).
  const i = state.rows.indexOf(row);
  const j = state.rows.indexOf(other);
  [state.rows[i], state.rows[j]] = [state.rows[j], state.rows[i]];
  const base = Math.min(...state.rows.map((r) => r.createdAt || 0));
  const changed = [];
  state.rows.forEach((r, k) => {
    if (r.createdAt !== base + k) {
      r.createdAt = base + k;
      changed.push(r);
    }
  });
  await Promise.all(changed.map((r) => putRow(r)));
  renderTableOnly();
}

// A hidden row isn't deleted - it stays in state.rows and the DB exactly
// like any other row, just flagged. sortedRows() is what actually keeps it
// out of the way, by always ranking it after every visible row.
async function toggleRowHidden(rowId) {
  const row = state.rows.find((r) => r.id === rowId);
  if (!row) return;
  row.hidden = !row.hidden;
  await putRow(row);
  renderTableOnly();
}

async function resizeRow(rowId, heightPx) {
  // The draft row has no resize handle of its own (see buildRowTr in
  // table.js), so rowId here is always a real row's id.
  const row = state.rows.find((r) => r.id === rowId);
  if (!row) return;
  row.rowHeight = heightPx;
  await putRow(row);
  // No re-render needed - table.js already updated the row's own height and
  // text clamping live while dragging; this just makes it stick.
}

// kind: 'company' | 'role' | 'dyn'. key is the column key, only
// used (and required) for 'dyn'.
function resizeColumn(kind, key, widthPx) {
  if (kind === 'dyn') {
    const col = state.columns.find((c) => c.key === key);
    if (!col) return;
    col.width = widthPx;
    saveColumns(state.columns);
  } else {
    state.fixedColWidths = { ...state.fixedColWidths, [kind]: widthPx };
    saveFixedColWidths(state.fixedColWidths);
  }
  // No re-render here either, for the same live-already-applied reason.
}

// Builds one plain-text block for a row: every column from every tab, fixed
// columns (company, role) first, then tabs and their columns in their on-screen order. Each
// non-empty field is the column name and a colon, with the content on the
// next line; empty fields are skipped so they don't cost tokens when the
// text is pasted into an outside chat.
async function copyRowAsText(row) {
  const lines = [];
  const add = (label, value) => {
    const v = String(value == null ? '' : value).trim();
    if (v) lines.push(label + ':\n' + v);
  };
  add('Company', row.company);
  add('Role', row.role);
  const groupOrder = state.groups.map((g) => g.id);
  const dynamic = state.columns
    .map((c, i) => ({ c, i }))
    .sort((a, b) => {
      const ga = groupOrder.indexOf(a.c.group);
      const gb = groupOrder.indexOf(b.c.group);
      return (ga === -1 ? 1e9 : ga) - (gb === -1 ? 1e9 : gb) || a.i - b.i;
    });
  dynamic.forEach(({ c }) => add(c.label, row.fields && row.fields[c.key]));
  add('Job posting', row.posting && row.posting.text);
  try {
    await navigator.clipboard.writeText(lines.join('\n\n'));
    return true;
  } catch (err) {
    return false;
  }
}

export const tableHandlers = {
  onCellSave: (rowId, colKey, value) =>
    rowId === DRAFT_ROW_ID ? createRowFromDraft(colKey, value) : saveRowField(rowId, colKey, value),
  onSelectGroup: (groupId) => {
    state.activeGroup = groupId;
    setActiveGroup(groupId);
    renderTableOnly();
  },
  onAddColumn: () => {
    addColumnToGroup(nextAutoColumnName(state.activeGroup), state.activeGroup);
  },
  onRenameColumn: (key, label) => {
    const idx = state.columns.findIndex((c) => c.key === key);
    if (idx === -1) return;
    state.columns[idx] = { ...state.columns[idx], label };
    persistColumns();
  },
  onToggleStar: toggleStar,
  onCopyRow: copyRowAsText,
  isSortActive: () => !!state.sort.key,
  canMoveRow: (rowId, dir) => visibleNeighbor(rowId, dir) !== null,
  onMoveRow: moveRow,
  onToggleRowHidden: toggleRowHidden,
  onOpenSettings: openSettingsModal,
  onOpenConnections: openConnectionsModal,
  onOpenAutoFillSettings: openAutoFillSettings,
  onOpenResume: openResume,
  onAutoFillRow: runAutoFill,
  onOpenPosting: openPosting,
  autoFillBusyRowId: () => state.autoFillRowId,
  onTouchAutoFilled: touchAutoFilled,
  onAcceptSuggestion: acceptSuggestion,
  onDiscardSuggestion: discardSuggestion,
  onAcceptAllSuggestions: acceptAllSuggestions,
  onResizeColumn: resizeColumn,
  onResizeRow: resizeRow,
  onMoveColumnInGroup: moveColumnInGroup,
  onMoveColumnToGroup: moveColumnToGroup,
  onChangeColumnType: (key, type) => {
    const idx = state.columns.findIndex((c) => c.key === key);
    if (idx === -1 || !COLUMN_TYPES.includes(type)) return;
    state.columns[idx] = { ...state.columns[idx], type };
    persistColumns();
  },
  onSortColumn: (key) => {
    // Three states per column: ascending -> descending -> off (back to the
    // manual row order, which the move up/down arrows work on).
    if (state.sort.key !== key) state.sort = { key, dir: 'asc' };
    else if (state.sort.dir === 'asc') state.sort = { key, dir: 'desc' };
    else state.sort = { key: null, dir: 'asc' };
    saveSort(state.sort);
    renderTableOnly();
  },
  onDeleteColumn: async (key) => {
    const col = state.columns.find((c) => c.key === key);
    if (!col) return;
    const ok = await askConfirm(
      'Delete column',
      'Delete "' + col.label + '"?',
      'Its values will be removed from every opportunity.'
    );
    if (ok) deleteColumn(key);
  },
  onAddGroup: () => {
    const group = addGroup(nextAutoGroupName());
    state.activeGroup = group.id;
    setActiveGroup(group.id);
    renderTableOnly();
  },
  onRenameGroup: (groupId, name) => {
    const idx = state.groups.findIndex((g) => g.id === groupId);
    if (idx === -1) return false;
    // Tab names must be unique (ignoring case): backups and Excel files use
    // them as worksheet names, which cannot repeat.
    const taken = state.groups.some((g, i) => i !== idx && g.name.trim().toLowerCase() === name.trim().toLowerCase());
    if (taken) {
      showGroupMsg('Another tab is already called "' + name + '". Pick a different name.');
      return false;
    }
    state.groups[idx] = { ...state.groups[idx], name };
    persistGroups();
    return true;
  },
  // The tab menu (tableMenus.js) works by id, same as every other table handler -
  // groupHandlers below (also used by the settings columns list) works by
  // index, so this just translates between the two.
  onMoveGroup: (groupId, dir) => {
    const idx = state.groups.findIndex((g) => g.id === groupId);
    if (idx === -1) return;
    groupHandlers.onMove(idx, dir);
  },
  onDeleteGroup: (groupId) => {
    const idx = state.groups.findIndex((g) => g.id === groupId);
    if (idx === -1) return;
    groupHandlers.onDelete(idx);
  },
  onDeleteRow: async (row) => {
    const ok = await askConfirm(
      'Delete opportunity',
      'Delete "' + rowLabel(row) + '"?',
      "This can't be undone."
    );
    if (ok) removeRow(row);
  },
};

/* ---------------- columns & tabs (groups) ---------------- */
// Shown next to the tabs themselves (#tabMsg, just above the table). Column
// management lives entirely in-table now (no Settings list), so this one
// message slot covers both column and tab guard messages.
function showGroupMsg(text) {
  const el = document.getElementById('tabMsg');
  el.textContent = text;
  setTimeout(() => {
    if (el.textContent === text) el.textContent = '';
  }, 4000);
}

export function columnCountIn(groupId, excludeIdx) {
  return state.columns.filter((c, i) => c.group === groupId && i !== excludeIdx).length;
}

// Used by the table's own "+" add-column header. Returns true on success.
function addColumnToGroup(label, groupId) {
  if (columnCountIn(groupId, -1) >= MAX_COLUMNS_PER_GROUP) {
    showGroupMsg('That tab already has 10 columns — the most a tab can hold. Pick another tab or add a new one.');
    return false;
  }
  state.columns = state.columns.concat([{ key: newId('col_'), label, group: groupId, width: DEFAULT_COL_WIDTH }]);
  persistColumns();
  return true;
}

// The table header's own "..." menu (as opposed to the Settings modal's
// column list) acts on a column by its key rather than its index, since the
// menu only ever knows which column it was opened on, not that column's
// current position in the full list.
function deleteColumn(key) {
  state.columns = state.columns.filter((c) => c.key !== key);
  persistColumns();
}

// Moves a column one slot left/right within its own tab only - the columns
// of other tabs keep their relative order, even when (because columns of
// several tabs can be interleaved in state.columns) the two array indices
// being swapped aren't adjacent.
function moveColumnInGroup(key, dir) {
  const col = state.columns.find((c) => c.key === key);
  if (!col) return;
  const groupCols = state.columns.filter((c) => c.group === col.group);
  const pos = groupCols.findIndex((c) => c.key === key);
  const targetPos = pos + dir;
  if (targetPos < 0 || targetPos >= groupCols.length) return;
  const other = groupCols[targetPos];
  const idxA = state.columns.indexOf(col);
  const idxB = state.columns.indexOf(other);
  const next = state.columns.slice();
  [next[idxA], next[idxB]] = [next[idxB], next[idxA]];
  state.columns = next;
  persistColumns();
}

function moveColumnToGroup(key, groupId) {
  const idx = state.columns.findIndex((c) => c.key === key);
  if (idx === -1) return;
  if (columnCountIn(groupId, idx) >= MAX_COLUMNS_PER_GROUP) {
    showGroupMsg('That tab already has 10 columns — the most a tab can hold.');
    return;
  }
  state.columns[idx] = { ...state.columns[idx], group: groupId };
  persistColumns();
}

function nextGroupColor() {
  return GROUP_COLOR_PALETTE[state.groups.length % GROUP_COLOR_PALETTE.length];
}

// Shared by the Settings "add tab" button and the inline "+" next to the
// tabs themselves.
function addGroup(name) {
  const group = { id: newId('grp'), name, color: nextGroupColor() };
  state.groups = state.groups.concat([group]);
  persistGroups();
  return group;
}

function nextAutoGroupName() {
  const base = 'New tab';
  const existing = new Set(state.groups.map((g) => g.name));
  if (!existing.has(base)) return base;
  let i = 2;
  while (existing.has(base + ' ' + i)) i++;
  return base + ' ' + i;
}

// Same idea as nextAutoGroupName, but scoped to one tab's own columns - the
// "+" above the table creates a column this way, named right away, instead
// of asking for a name inline; rename it after, same as any other column.
function nextAutoColumnName(groupId) {
  const base = 'New column';
  const existing = new Set(state.columns.filter((c) => c.group === groupId).map((c) => c.label));
  if (!existing.has(base)) return base;
  let i = 2;
  while (existing.has(base + ' ' + i)) i++;
  return base + ' ' + i;
}

function persistColumns() {
  saveColumns(state.columns);
  renderTableOnly();
}

// Auto-fill settings of one column (see autoFill.js): `autoFillPrompt`
// is the guidelines text, `autoFill` whether the column takes part. A column
// can't take part without a prompt. Three more flags say what the column
// works from: `usesPosting` / `usesResume` (the row's job posting and the
// person's resume are added to the auto-fill request for this column) and
// `guidesTailoring` (the cell's text steers resume tailoring), and
// `autoFillLang`, a language code the answer is written in ('' = Auto, see
// languages.js). Any field left
// out of `patch` stays as it is. Saved to storage only - nothing on screen
// depends on these, so no re-render.
export function setColumnAutoFill(key, patch) {
  const idx = state.columns.findIndex((c) => c.key === key);
  if (idx === -1) return;
  const cur = state.columns[idx];
  const text = String(patch.prompt == null ? cur.autoFillPrompt || '' : patch.prompt);
  const on = patch.enabled == null ? !!cur.autoFill : !!patch.enabled;
  const flag = (name) => (patch[name] == null ? !!cur[name] : !!patch[name]);
  state.columns[idx] = {
    ...cur,
    autoFillPrompt: text,
    autoFill: on && text.trim().length > 0,
    usesPosting: flag('usesPosting'),
    usesResume: flag('usesResume'),
    guidesTailoring: flag('guidesTailoring'),
    autoFillLang: patch.lang == null ? cur.autoFillLang || '' : String(patch.lang),
  };
  saveColumns(state.columns);
}

function persistGroups() {
  saveGroups(state.groups);
  if (!state.groups.some((g) => g.id === state.activeGroup)) {
    state.activeGroup = state.groups[0] ? state.groups[0].id : '';
    setActiveGroup(state.activeGroup);
  }
  renderTableOnly();
}

const groupHandlers = {
  onRename: (idx, name) => {
    state.groups[idx] = { ...state.groups[idx], name };
    persistGroups();
  },
  onMove: (idx, dir) => {
    const j = idx + dir;
    if (j < 0 || j >= state.groups.length) return;
    const next = state.groups.slice();
    [next[idx], next[j]] = [next[j], next[idx]];
    state.groups = next;
    persistGroups();
  },
  onDelete: (idx) => {
    const group = state.groups[idx];
    if (!group) return;
    if (state.groups.length === 1) {
      showGroupMsg('There has to be at least one tab.');
      return;
    }
    if (state.columns.some((c) => c.group === group.id)) {
      showGroupMsg('Move or delete that tab\'s columns first.');
      return;
    }
    state.groups = state.groups.filter((_, i) => i !== idx);
    persistGroups();
  },
};