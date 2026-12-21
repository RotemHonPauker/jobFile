// Boot and glue. Owns all mutable state; every UI module below is just a
// render function or an event wiring function that this file calls.
//
// Chats are intentionally NOT persisted anywhere (no IndexedDB store, no
// localStorage) - state.chats only ever holds what's currently open. A chat
// that's closed (or a page that's reloaded) loses whatever wasn't already
// written to the table via "Update table from this chat". That's by design:
// the table is the one durable record, not the conversation.

import { getAllRows, putRow, deleteRow as dbDeleteRow, clearRows, putAllRows } from './db.js';
import { exportToExcel, readWorkbookFile, planImport, finalizeImport, countsByDestination, hasOverflow } from './exportImport.js';
import {
  getApiKey,
  getColumns,
  saveColumns,
  DEFAULT_COLUMNS,
  getGroups,
  saveGroups,
  DEFAULT_GROUPS,
  getActiveGroup,
  setActiveGroup,
  MAX_COLUMNS_PER_GROUP,
  getDirection,
  setDirection,
  getPanelSide,
  setPanelSide,
  getPanelWidth,
  savePanelWidth,
  MIN_PANEL_WIDTH,
  MAX_PANEL_WIDTH,
  getFixedColWidths,
  saveFixedColWidths,
  GROUP_COLOR_PALETTE,
  DEFAULT_COL_WIDTH,
  getSort,
  saveSort,
  COLUMN_TYPES,
  DEFAULT_COLUMN_TYPE,
} from './storage.js';
import { chat as geminiChat, extractJson } from './gemini.js';
import { buildChatContextLine, buildTableUpdatePrompt } from './prompts.js';
import { newId, fmtErr, rowLabel } from './utils.js';
import {
  renderTable,
  flashCellFor,
  initCellEditor,
  initColMenu,
  initTabMenu,
  initCellContextMenu,
  DRAFT_ROW_ID,
} from './table.js';
import { refreshPanelLinks, renderPanelsLayer, updatePendingBubble, showPanelToast } from './chatPanel.js';
import { openReviewModal, initReviewModal } from './reviewModal.js';
import {
  askConfirm,
  initConfirmModal,
  initApiKeyModal,
  openApiKeyModal,
} from './modals.js';

// Only one chat open at a time: opening a new one replaces whatever was
// open (see openPanel below), rather than stacking several side by side.
const MAX_OPEN_PANELS = 1;

const state = {
  rows: [],
  chats: [], // in-memory only - see note above
  columns: DEFAULT_COLUMNS.slice(),
  groups: DEFAULT_GROUPS.slice(), // tabs the columns are organized into
  activeGroup: DEFAULT_GROUPS[0].id,
  openChatIds: [], // at most 1 entry (MAX_OPEN_PANELS) - kept as an array for renderPanelsLayer's sake
  apiKey: '',
  direction: 'ltr',
  panelSide: 'right',
  panelWidth: 340, // width of the chat-panel column; dragged via #panelResizeHandle
  fixedColWidths: { star: 36, company: 150, role: 160, link: 170 },
  // One sort for the whole table (see sortedRows below), independent of the
  // active tab - { key: null, dir: 'asc' } means "unsorted" (insertion
  // order). key is a dynamic column's key, or '__company__'/'__role__'/
  // '__link__' for a fixed field.
  sort: { key: null, dir: 'asc' },
  // Opportunities checked in the table, waiting for "New chat" to be
  // clicked - in-memory only (see pendingStreams below), reset on reload
  // and cleared again the moment a chat is actually started.
  selectedChatRowIds: new Set(),
};
const pendingStreams = {}; // chatId -> true while a send is in flight

function rowsById() {
  const map = {};
  state.rows.forEach((r) => (map[r.id] = r));
  return map;
}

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
function sortedRows() {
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
function renderTableOnly() {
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

function renderPanelsOnly() {
  const splitLayout = document.getElementById('splitLayout');
  splitLayout.classList.toggle('side-left', state.panelSide === 'left');
  splitLayout.classList.toggle('side-right', state.panelSide !== 'left');

  renderPanelsLayer(
    document.getElementById('panelsLayer'),
    state.panelSide,
    state.openChatIds,
    state.chats,
    rowsById(),
    panelHandlers
  );

  applyPanelWidth();
}

// Width of the chat-panel column - always reserved at the dragged width,
// whether or not a chat is currently open in it (see renderPanelsLayer's
// empty state), so the table's own width never shifts just from opening or
// closing a chat. Called after every panel render; dragging itself (see
// initPanelResize) updates the same element live, then persists the final
// width once the drag ends.
function applyPanelWidth() {
  document.getElementById('panelsLayer').style.width = state.panelWidth + 'px';
}

// The minimum width left for the table while dragging the panel wider -
// purely so the table never gets squeezed down to nothing.
const MIN_TABLE_WIDTH = 320;

function initPanelResize() {
  const handle = document.getElementById('panelResizeHandle');
  const layer = document.getElementById('panelsLayer');
  const splitLayout = document.getElementById('splitLayout');
  let startX = 0;
  let startWidth = 0;
  let growsToRight = false;

  function onMove(e) {
    const delta = e.clientX - startX;
    // Dragging the handle toward the table should always grow the panel.
    // Which way that is on screen is decided when the drag starts
    // (growsToRight): it depends on where the panel really is, and the
    // table's LTR/RTL direction flips the layout independently of panelSide.
    const signedDelta = growsToRight ? delta : -delta;
    const splitWidth = splitLayout.getBoundingClientRect().width;
    const maxAllowed = Math.min(MAX_PANEL_WIDTH, splitWidth - MIN_TABLE_WIDTH);
    const newWidth = Math.min(maxAllowed, Math.max(MIN_PANEL_WIDTH, startWidth + signedDelta));
    layer.style.width = newWidth + 'px';
  }

  function onUp() {
    document.removeEventListener('mousemove', onMove);
    document.removeEventListener('mouseup', onUp);
    handle.classList.remove('dragging');
    const finalWidth = parseInt(layer.style.width, 10);
    if (finalWidth) {
      state.panelWidth = finalWidth;
      savePanelWidth(finalWidth);
    }
  }

  handle.addEventListener('mousedown', (e) => {
    e.preventDefault();
    startX = e.clientX;
    const layerBox = layer.getBoundingClientRect();
    startWidth = layerBox.width;
    // The panel sits to the left of the handle (so moving right grows it)
    // when its centre is left of the handle's centre.
    const handleBox = handle.getBoundingClientRect();
    growsToRight = layerBox.left + layerBox.width / 2 < handleBox.left + handleBox.width / 2;
    handle.classList.add('dragging');
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  });
}

function renderAll() {
  renderTableOnly();
  renderPanelsOnly();
}

/* ---------------- rows (opportunities): load / persist ---------------- */
async function loadRows() {
  state.rows = await getAllRows();
  // One-time migration: older versions stored the job link as a regular
  // column (fields.link) before it became a fixed field like company/role.
  for (const row of state.rows) {
    if (!row.link && row.fields && row.fields.link) {
      row.link = row.fields.link;
      delete row.fields.link;
      await putRow(row);
    }
  }
}

async function removeRow(row) {
  await dbDeleteRow(row.id);
  state.rows = state.rows.filter((r) => r.id !== row.id);
  // unlink from any open chats that referenced it (the chat itself stays open)
  for (const c of state.chats) {
    if (c.linkedRowIds && c.linkedRowIds.includes(row.id)) {
      c.linkedRowIds = c.linkedRowIds.filter((id) => id !== row.id);
    }
  }
  renderAll();
}

// The table's one blank "draft" row (shown instead of an empty-state message
// when there are no opportunities yet) isn't a real row in state.rows - it
// only becomes one the moment any of its cells is actually filled in.
async function createRowFromDraft(colKey, value) {
  if (!value) return; // nothing typed - leave the draft row as it was
  const row = { id: newId('r'), company: '', role: '', link: '', fields: {}, createdAt: Date.now() };
  if (colKey === '__company__') row.company = value;
  else if (colKey === '__role__') row.role = value;
  else if (colKey === '__link__') row.link = value;
  else row.fields[colKey] = value;
  await putRow(row);
  state.rows.push(row);
  renderAll();
  flashCellFor(row.id, colKey);
}

async function saveRowField(rowId, colKey, value) {
  const row = state.rows.find((r) => r.id === rowId);
  if (!row) return;
  if (colKey === '__company__') row.company = value;
  else if (colKey === '__role__') row.role = value;
  else if (colKey === '__link__') row.link = value;
  else row.fields[colKey] = value;
  await putRow(row);
  // Company/role/link need the full table re-render anyway - their values
  // also show up elsewhere (chat labels for the first two; the "open link"
  // icon beside the cell for the third, which only a real render adds or
  // removes). Everything else (every dynamic column) is cheaper: just push
  // the new text into that one cell instead of rebuilding the whole table.
  if (colKey === '__company__' || colKey === '__role__' || colKey === '__link__') {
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

// Not persisted anywhere - the checkbox itself already reflects the new
// state the instant the browser toggles it, so this only needs to keep
// state.selectedChatRowIds and the New chat button's label in sync. No
// table re-render here, on purpose: a full re-render would be wasted work
// for every single click, and would also undo the very checkbox toggle the
// browser just did on the person's behalf.
function toggleChatSelect(rowId) {
  if (state.selectedChatRowIds.has(rowId)) state.selectedChatRowIds.delete(rowId);
  else state.selectedChatRowIds.add(rowId);
  syncOpenChatLinks();
  updateNewChatBadge();
}

// The table's checkboxes are the one place rows are linked to a chat: with a
// chat open they ARE its linked rows (checking adds a row, unchecking removes
// it); with none open they're what the next New chat will be about.
function syncOpenChatLinks() {
  const chat = state.chats.find((c) => c.id === state.openChatIds[0]);
  if (!chat) return;
  chat.linkedRowIds = state.rows.filter((r) => state.selectedChatRowIds.has(r.id)).map((r) => r.id);
  refreshPanelLinks(chat, rowsById(), panelHandlers);
}

// Patches the header button that table.js builds, in place - its title and
// count badge - without a full table re-render on every single checkbox
// click. table.js itself sets the same state from scratch on every full
// rebuild (see newChatSelectedCount in renderTable), so the two stay in
// sync whichever one last touched the button.
function updateNewChatBadge() {
  const btn = document.getElementById('newChatBtn');
  if (!btn) return;
  const n = state.selectedChatRowIds.size;
  btn.title =
    n > 0
      ? 'Start a chat linked to the ' + n + ' selected opportunit' + (n === 1 ? 'y' : 'ies')
      : 'Check opportunities in the table, then click to start a chat linked to them';
  let badge = btn.querySelector('.newChatBadge');
  if (n > 0) {
    if (!badge) {
      badge = document.createElement('span');
      badge.className = 'newChatBadge';
      btn.appendChild(badge);
    }
    badge.textContent = String(n);
  } else if (badge) {
    badge.remove();
  }
}

// No modal: click with nothing checked starts a brand-new, unlinked chat
// right away; click with opportunities checked (see .rowChatSelect in
// table.js) starts one linked to exactly those, then clears the selection.
// Wired as tableHandlers.onNewChat, since the button itself now lives
// inside the table's own header row (see table.js) and is rebuilt on every
// full render, rather than being a static element wired once at boot.
function startNewChat() {
  // The boxes stay checked: they're the new chat's linked rows from here on.
  const rowIds = state.rows.filter((r) => state.selectedChatRowIds.has(r.id)).map((r) => r.id);
  createChat(null, rowIds);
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

// kind: 'company' | 'role' | 'link' | 'dyn'. key is the column key, only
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
// columns first, then tabs and their columns in their on-screen order. Each
// non-empty field is the column name and a colon, with the content on the next line; empty fields are skipped so they
// don't cost tokens when the text is pasted into an outside chat. The chat
// conversation is deliberately not included.
async function copyRowAsText(row) {
  const lines = [];
  const add = (label, value) => {
    const v = String(value == null ? '' : value).trim();
    if (v) lines.push(label + ':\n' + v);
  };
  add('Company', row.company);
  add('Role', row.role);
  add('Link', row.link);
  const groupOrder = state.groups.map((g) => g.id);
  const dynamic = state.columns
    .map((c, i) => ({ c, i }))
    .sort((a, b) => {
      const ga = groupOrder.indexOf(a.c.group);
      const gb = groupOrder.indexOf(b.c.group);
      return (ga === -1 ? 1e9 : ga) - (gb === -1 ? 1e9 : gb) || a.i - b.i;
    });
  dynamic.forEach(({ c }) => add(c.label, row.fields && row.fields[c.key]));
  try {
    await navigator.clipboard.writeText(lines.join('\n\n'));
    return true;
  } catch (err) {
    return false;
  }
}

const tableHandlers = {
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
  isChatSelected: (rowId) => state.selectedChatRowIds.has(rowId),
  onToggleChatSelect: toggleChatSelect,
  onNewChat: startNewChat,
  onOpenSettings: openSettingsModal,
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
    if (idx === -1) return;
    state.groups[idx] = { ...state.groups[idx], name };
    persistGroups();
  },
  // The tab menu (table.js) works by id, same as every other table handler -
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
      'It will be removed from any open chats linked to it.'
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

function columnCountIn(groupId, excludeIdx) {
  return state.columns.filter((c, i) => c.group === groupId && i !== excludeIdx).length;
}

// Used by the table's own "+" add-column header. Returns true on success.
function addColumnToGroup(label, groupId) {
  if (columnCountIn(groupId, -1) >= MAX_COLUMNS_PER_GROUP) {
    showGroupMsg('That tab already has 7 columns — the most a tab can hold. Pick another tab or add a new one.');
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
    showGroupMsg('That tab already has 7 columns — the most a tab can hold.');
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

// Called from tableHandlers.onOpenSettings - the settings button now lives
// in the table's own tabs row (see table.js), rebuilt on every render,
// rather than being a static element wired once at boot.
function openSettingsModal() {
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

/* ---------------- chats: in-memory only, never persisted ---------------- */
function createChat(title, linkedRowIds) {
  const chat = {
    id: newId('chat'),
    title: title || autoTitle(linkedRowIds),
    linkedRowIds: linkedRowIds || [],
    messages: [],
    _savedMessageCount: 0, // how many messages were already reflected in the table
    createdAt: Date.now(),
  };
  state.chats.push(chat);
  openPanel(chat.id);
}

function autoTitle(linkedRowIds) {
  const map = rowsById();
  const names = (linkedRowIds || []).map((id) => map[id]).filter(Boolean).map(rowLabel);
  if (names.length === 0) return 'New chat';
  if (names.length === 1) return names[0];
  return 'Comparing: ' + names.join(', ');
}

function discardChat(id) {
  state.chats = state.chats.filter((c) => c.id !== id);
  state.openChatIds = state.openChatIds.filter((x) => x !== id);
  renderAll();
}

/* ---------------- panels (open chats) ---------------- */
// Only one chat open at a time (MAX_OPEN_PANELS). Closing one (explicitly,
// or by making room for a new chat replacing it) discards it - unless it
// still has content that was never applied to the table, in which case we
// confirm first, same message either way.
async function closeChatById(id, { confirmIfUnsaved }) {
  const chat = state.chats.find((c) => c.id === id);
  const unsaved = chat && (chat.messages || []).length > (chat._savedMessageCount || 0);
  if (unsaved && confirmIfUnsaved) {
    const ok = await askConfirm(
      'Close this chat?',
      "This chat hasn't been added to the table yet.",
      "Its content will be lost - it isn't saved anywhere else.",
      'Close anyway'
    );
    if (!ok) return false;
  }
  discardChat(id);
  return true;
}

async function openPanel(id) {
  if (state.openChatIds.includes(id)) {
    renderAll();
    return;
  }
  if (state.openChatIds.length >= MAX_OPEN_PANELS) {
    const previousId = state.openChatIds[0];
    const madeRoom = await closeChatById(previousId, { confirmIfUnsaved: true });
    if (!madeRoom) {
      // Keeping the existing open chat - cancel opening this new one instead
      // of silently discarding either.
      state.chats = state.chats.filter((c) => c.id !== id);
      renderAll();
      return;
    }
  }
  state.openChatIds.push(id);
  renderAll();
}

/* ---------------- messaging ---------------- */
function rowContextSummary(row) {
  const parts = [];
  // The link is deliberately NOT sent: the app never opens it, and giving
  // the model a URL invites it to look the page up on its own.
  state.columns.forEach((c) => {
    const v = row.fields && row.fields[c.key];
    if (v) parts.push(c.label + ': ' + v);
  });
  return parts.length ? ' (' + parts.join('; ') + ')' : '';
}

async function sendMessage(chatId) {
  if (pendingStreams[chatId]) return;
  const ta = document.getElementById('chatInput_' + chatId);
  if (!ta) return;
  const text = ta.value.trim();
  if (!text) return;
  ta.value = '';
  ta.removeAttribute('dir');
  const chat = state.chats.find((c) => c.id === chatId);
  if (!chat) return;

  if (!state.apiKey) {
    openApiKeyModal({ allowCancel: true });
    ta.value = text;
    return;
  }

  const map = rowsById();
  const linkedRows = (chat.linkedRowIds || []).map((id) => map[id]).filter(Boolean);
  const isFirst = (chat.messages || []).length === 0;
  const rowLines = linkedRows.map((r) => '- ' + rowLabel(r) + rowContextSummary(r));
  const contextLine = buildChatContextLine(rowLines);
  const sentContent = isFirst ? contextLine + text : text;

  const userMsg = { role: 'user', content: text, _sentContent: sentContent };
  const pendingMsg = { role: 'assistant', content: '', pending: true };
  const newMessages = (chat.messages || []).concat([userMsg, pendingMsg]);
  chat.messages = newMessages;
  renderPanelsOnly();

  pendingStreams[chatId] = true;
  try {
    const history = (chat.messages || [])
      .slice(0, -1)
      .map((m) => ({ role: m.role, content: m._sentContent || m.content }));

    const result = await geminiChat(state.apiKey, history, {
      onDelta: (t) => updatePendingBubble(chatId, t),
    });
    chat.messages = newMessages
      .slice(0, -1)
      .concat([{ role: 'assistant', content: result.text, sources: result.sources || [] }]);
  } catch (err) {
    console.warn('gemini chat failed', err);
    chat.messages = newMessages.slice(0, -1).concat([{ role: 'assistant', content: fmtErr(err) }]);
  } finally {
    delete pendingStreams[chatId];
    renderPanelsOnly();
  }
}

/* ---------------- update table: build a proposal, review, then apply ---------------- */
async function runTableUpdate(chatId, btn, toastEl) {
  const chat = state.chats.find((c) => c.id === chatId);
  if (!chat) return;
  if (!chat.messages || chat.messages.length === 0) {
    toastEl.textContent = 'No conversation to analyze yet.';
    setTimeout(() => (toastEl.textContent = ''), 3000);
    return;
  }
  const linkedRows = (chat.linkedRowIds || []).map((id) => state.rows.find((r) => r.id === id)).filter(Boolean);
  if (linkedRows.length === 0) {
    toastEl.textContent = 'This chat is not linked to any opportunity yet.';
    setTimeout(() => (toastEl.textContent = ''), 3000);
    return;
  }
  if (!state.apiKey) {
    openApiKeyModal({ allowCancel: true });
    return;
  }

  btn.disabled = true;
  toastEl.textContent = 'Analyzing…';
  try {
    const transcript = chat.messages
      .map((m) => (m.role === 'user' ? 'User: ' : 'Research assistant: ') + (m.content || ''))
      .join('\n\n');
    const fieldList = state.columns.length
      ? state.columns.map((c) => '- ' + c.key + ': ' + c.label).join('\n')
      : '(none yet)';
    const rowsBlock = linkedRows
      .map((r) => {
        const current = {};
        state.columns.forEach((c) => (current[c.key] = (r.fields && r.fields[c.key]) || ''));
        return 'Row id "' + r.id + '" (' + rowLabel(r) + '), current values: ' + JSON.stringify(current);
      })
      .join('\n');

    const prompt = buildTableUpdatePrompt({ fieldList, rowsBlock, transcript });

    const updated = await extractJson(state.apiKey, prompt);
    if (!updated || typeof updated !== 'object' || !updated.rows || typeof updated.rows !== 'object') {
      toastEl.textContent = "Didn't get a valid response.";
      return;
    }

    let suggestionBudget = 5; // soft safety net against a flood of suggestions
    const proposalRows = linkedRows.map((row) => {
      const rowUpdate = updated.rows[row.id] || {};
      const changedFields = [];
      state.columns.forEach((c) => {
        const rawFields = rowUpdate.fields;
        if (!rawFields || !Object.prototype.hasOwnProperty.call(rawFields, c.key)) return;
        const proposed = String(rawFields[c.key] == null ? '' : rawFields[c.key]).trim();
        const current = (row.fields && row.fields[c.key]) || '';
        if (proposed && proposed !== current.trim()) {
          changedFields.push({ key: c.key, label: c.label, current, proposed });
        }
      });

      const suggestionsRaw = Array.isArray(rowUpdate.newColumnSuggestions) ? rowUpdate.newColumnSuggestions : [];
      const suggestions = [];
      suggestionsRaw.forEach((s, idx) => {
        if (suggestionBudget <= 0 || !s || !s.suggestedLabel) return;
        const existingKey =
          s.bestExistingColumnKey && state.columns.some((c) => c.key === s.bestExistingColumnKey)
            ? s.bestExistingColumnKey
            : '';
        const existingCol = state.columns.find((c) => c.key === existingKey);
        const existingCurrent = existingKey ? (row.fields && row.fields[existingKey]) || '' : '';
        const phrasing = s.existingColumnPhrasing ? String(s.existingColumnPhrasing).trim() : '';
        const existingMerged = existingKey ? (existingCurrent ? existingCurrent + '\n' + phrasing : phrasing) : '';
        suggestions.push({
          id: row.id + '_sugg' + idx,
          suggestedLabel: String(s.suggestedLabel).trim(),
          newValue: s.newColumnValue ? String(s.newColumnValue).trim() : '',
          existingKey,
          existingLabel: existingCol ? existingCol.label : '',
          existingMerged,
        });
        suggestionBudget--;
      });

      return { rowId: row.id, rowLabel: rowLabel(row), changedFields, suggestions };
    });

    toastEl.textContent = '';
    openReviewModal({ rows: proposalRows }, state.columns, state.groups, state.activeGroup, {
      onCancel: () => {},
      onApply: (result) => applyReviewResult(chatId, result),
    });
  } catch (err) {
    console.warn('table update failed', err);
    toastEl.textContent = fmtErr(err);
  } finally {
    btn.disabled = false;
  }
}

async function applyReviewResult(chatId, result) {
  const writes = []; // {rowId, colKey}

  result.newColumns.forEach((nc) => {
    if (columnCountIn(nc.group, -1) >= MAX_COLUMNS_PER_GROUP) return; // safety net; UI already blocks this
    const col = { key: newId('col_'), label: nc.label, group: nc.group };
    state.columns.push(col);
    nc.writes.forEach((w) => {
      const row = state.rows.find((r) => r.id === w.rowId);
      if (!row) return;
      row.fields[col.key] = w.value;
      writes.push({ rowId: w.rowId, colKey: col.key });
    });
  });
  if (result.newColumns.length) saveColumns(state.columns);

  result.fieldWrites.forEach((fw) => {
    const row = state.rows.find((r) => r.id === fw.rowId);
    if (!row) return;
    row.fields[fw.colKey] = fw.value;
    writes.push({ rowId: fw.rowId, colKey: fw.colKey });
  });

  const touchedRowIds = new Set(writes.map((w) => w.rowId));
  for (const rowId of touchedRowIds) {
    const row = state.rows.find((r) => r.id === rowId);
    if (row) await putRow(row);
  }

  renderTableOnly();
  writes.forEach((w) => flashCellFor(w.rowId, w.colKey));

  const chat = state.chats.find((c) => c.id === chatId);
  if (chat) chat._savedMessageCount = (chat.messages || []).length;

  if (writes.length) {
    // What matters is in the table now, and a new chat on the same rows
    // starts with those values - so offer a fresh, cheaper conversation
    // (every message re-sends the whole history). An offer, not automatic:
    // the user may want to keep going in this one.
    showPanelToast(chatId, 'Table updated ✓', 20000, { label: 'Start a fresh chat', onClick: startNewChat });
  } else {
    showPanelToast(chatId, 'Nothing was applied.', 4000);
  }
}

const panelHandlers = {
  onRemoveLink: (chatId, rowId) => {
    // Same as unchecking the row's box in the table, which is what it is.
    state.selectedChatRowIds.delete(rowId);
    renderTableOnly();
    syncOpenChatLinks();
  },
  onSend: sendMessage,
  onUpdateTable: runTableUpdate,
};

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