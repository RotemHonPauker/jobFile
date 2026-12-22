// The main table: one row per job opportunity. The leftmost column (the
// move up/down arrows), "Company" and "Role" are fixed, always-present
// columns (sticky, first three, shown no matter which tab is open);
// everything else is a user-defined column, grouped into tabs
// ("groups", each with its own color) so a wide table stays manageable.
// Columns and rows are manually resizable - column widths live on the
// column/group objects, row height on the row itself - and overflowing text
// clips with an ellipsis rather than growing the row (click the cell to see
// the full value, same popup used to edit it).
//
// This file: the table body - the resize handles, the fixed leftmost
// columns, single cells, the main render and the floating cell editor.
// The tab bar and column headers are in tableHeader.js; the column, cell
// and tab menus in tableMenus.js. No state lives here - callers pass data
// in and get notified through the handlers object.

import { h } from './utils.js';
import { DEFAULT_COL_WIDTH, DEFAULT_ROW_HEIGHT, MIN_ROW_HEIGHT } from './storage.js';
import { buildFixedHeaderLabel, buildColumnHeader, buildAddColumnHeader, buildGroupTab, buildColSpecs, buildColgroup } from './tableHeader.js';
import { openCellContextMenu } from './tableMenus.js';
import { openSuggestionPopup } from './autoFill.js';
import { hasPosting, hasTailoring } from './resume.js';

let activeEditCell = null; // {rowId, colKey}

const MIN_COL_WIDTH = 60;
export const STAR_COL_WIDTH = 64; // the stacked move up/down arrows + the auto-fill button
export const ACTIONS_COL_WIDTH = 84; // two buttons wide - see buildActionsCell
// Used for the per-row hide/show button (see buildRowTr) to reflect
// whether that row is currently hidden.
const EYE_ICON_SVG =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"></path><circle cx="12" cy="12" r="3"></circle></svg>';
// A page with a person on it - the resume.
const RESUME_ICON_SVG =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"></path><path d="M14 3v5h5"></path><circle cx="11.5" cy="12.5" r="1.8"></circle><path d="M8.6 18c.3-1.6 1.4-2.5 2.9-2.5s2.6.9 2.9 2.5"></path></svg>';

// A cloud - the connections window (Gemini key and Google backup).
const CONNECTIONS_ICON_SVG =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.5 19H7a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 9.5a4.7 4.7 0 0 1-.5 9.5z"></path></svg>';
const AUTOFILL_ICON_SVG =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"></path><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"></path></svg>';
const POSTING_ICON_SVG =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"></path><path d="M14 3v5h5"></path><path d="M9 13h6M9 17h6"></path></svg>';
const COPY_ICON_SVG =
  '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="12" height="12" rx="2"></rect><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"></path></svg>';
const CHECK_ICON_SVG =
  '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"></path></svg>';
const EYE_OFF_ICON_SVG =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3l18 18"></path><path d="M10.6 5.2A10.6 10.6 0 0 1 12 5c6.5 0 10 7 10 7a16.3 16.3 0 0 1-3.2 4.1M6.6 6.6C3.9 8.3 2 12 2 12s3.5 7 10 7a9.8 9.8 0 0 0 4-.8"></path><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"></path></svg>';
// Must match the CSS line-height set on .cell, and its own vertical padding
// (11px top + 11px bottom) - used to translate a row's pixel height into a
// number of lines for the text-clamping (ellipsis) effect.
const LINE_HEIGHT_PX = 20;
const CELL_V_PADDING = 22;

function clampLinesFor(rowHeightPx) {
  return Math.max(1, Math.floor((rowHeightPx - CELL_V_PADDING) / LINE_HEIGHT_PX));
}

// A link column is free text, not validated on entry - someone might put a
// company name or a note there instead of an actual URL. The "open link"
// icon only makes sense (and only actually works) for something that is
// really a link, so it's gated on this rather than on the cell just being
// non-empty.
function looksLikeUrl(val) {
  return /^https?:\/\//i.test(val.trim());
}

function linkOpenIcon() {
  const span = document.createElement('span');
  span.className = 'cellLinkOpen';
  span.innerHTML =
    '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path><polyline points="15 3 21 3 21 9"></polyline><line x1="10" y1="14" x2="21" y2="3"></line></svg>';
  return span;
}

const STAR_PATH = '<polygon points="12 2.5 15.1 9 22 10 16.8 14.8 18.2 21.5 12 18 5.8 21.5 7.2 14.8 2 10 8.9 9"></polygon>';

// Id of the single placeholder row shown (instead of a table-replacing empty
// message) when there are no real opportunities yet. Filling in any of its
// cells is what actually creates the first real row - see rowsAndColumns.js.
export const DRAFT_ROW_ID = '__draft__';

/* ---------------- resize handles (shared by columns and rows) ---------------- */

// A full-viewport layer shown only while a column/row is being dragged, so
// the resize cursor (and suppressed text selection) is simply the property
// of whatever's under the pointer - the overlay itself - rather than a
// cascade fight against every element's own `cursor` rule underneath it.
// Call the returned function to remove it when the drag ends.
function dragOverlay(cursor) {
  const el = document.createElement('div');
  el.style.position = 'fixed';
  el.style.inset = '0';
  el.style.zIndex = '9999';
  el.style.cursor = cursor;
  document.body.appendChild(el);
  return () => el.remove();
}

// A draggable strip on a column header's trailing edge. colEl is this
// column's <col> element (table-layout:fixed means its width is what
// actually governs every cell in the column). onLive fires on every
// mousemove (for keeping sticky offsets in sync while dragging); onCommit
// fires once, on mouseup, with the final width to persist.
// Every cell along a column (or a row) gets its own resize handle, all
// driving the same shared <col> (or <tr>) - but they should visually read
// as ONE continuous draggable line, not as separate little hover targets.
// Stashing each column's/row's handles on the shared element they drive
// lets any one of them light up every other one together, on hover and for
// the whole length of a drag.
function highlightGroup(sharedEl, handle, activeClass) {
  sharedEl._resizeHandles = sharedEl._resizeHandles || [];
  sharedEl._resizeHandles.push(handle);
  function setActive(active) {
    sharedEl._resizeHandles.forEach((h2) => h2.classList.toggle(activeClass, active));
  }
  handle.addEventListener('mouseenter', () => setActive(true));
  handle.addEventListener('mouseleave', () => {
    if (!handle.classList.contains('dragging')) setActive(false);
  });
  return setActive;
}

function attachColResize(th, colEl, { onLive, onCommit } = {}) {
  const handle = h('div', { class: 'colResizeHandle' });
  const setGroupActive = highlightGroup(colEl, handle, 'colResizeHandleActive');
  handle.addEventListener('mousedown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const isRtl = document.documentElement.getAttribute('dir') === 'rtl';
    const startX = e.clientX;
    const startWidth = parseInt(colEl.style.width, 10) || DEFAULT_COL_WIDTH;
    handle.classList.add('dragging');
    setGroupActive(true);

    function widthAt(ev) {
      const raw = ev.clientX - startX;
      const delta = isRtl ? -raw : raw;
      return Math.max(MIN_COL_WIDTH, Math.round(startWidth + delta));
    }
    function onMove(ev) {
      const next = widthAt(ev);
      colEl.style.width = next + 'px';
      if (onLive) onLive(next);
    }
    const removeOverlay = dragOverlay('col-resize');
    function onUp(ev) {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      removeOverlay();
      handle.classList.remove('dragging');
      setGroupActive(false);
      if (onCommit) onCommit(widthAt(ev));
    }
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  });
  th.appendChild(handle);
  th.classList.add('resizableCol');
}

// A draggable strip on a row's bottom edge (lives in the actions cell).
// Dragging updates the row's own pixel height and re-clamps every cell in
// it live, so you can watch the text reflow as you resize.
function attachRowResize(td, tr, rowId, handlers) {
  const handle = h('div', { class: 'rowResizeHandle' });
  const setGroupActive = highlightGroup(tr, handle, 'rowResizeHandleActive');
  handle.addEventListener('mousedown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const startY = e.clientY;
    const startHeight = tr.getBoundingClientRect().height || DEFAULT_ROW_HEIGHT;
    handle.classList.add('dragging');
    setGroupActive(true);

    function heightAt(ev) {
      return Math.max(MIN_ROW_HEIGHT, Math.round(startHeight + (ev.clientY - startY)));
    }
    function applyLive(heightPx) {
      tr.style.height = heightPx + 'px';
      const lines = clampLinesFor(heightPx);
      // .cellText, not .cell, is the element that actually carries the
      // line-clamp (see buildTextCell) - this used to target .cell itself,
      // which silently stopped reclamping live once the two were split.
      tr.querySelectorAll('.cellText').forEach((text) => {
        text.style.webkitLineClamp = String(lines);
      });
    }
    function onMove(ev) {
      applyLive(heightAt(ev));
    }
    const removeOverlay = dragOverlay('row-resize');
    function onUp(ev) {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      removeOverlay();
      handle.classList.remove('dragging');
      setGroupActive(false);
      handlers.onResizeRow(rowId, heightAt(ev));
    }
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  });
  td.appendChild(handle);
}

/* ---------------- leftmost fixed column: move up / down ---------------- */
// Its own dedicated sticky column: the move arrows, and the auto-fill button
// beside them. The star, copy, hide and delete buttons live in the actions
// cell instead (see buildActionsGrid below).
function buildMoveCell(row, handlers, isDraft) {
  const td = h('td', { class: 'fixedCol star' });
  if (isDraft) return td; // nothing to move until the row is real
  const box = h('div', { class: 'rowSelectBox' });
  box.appendChild(buildMoveArrows(row, handlers));
  // The two row tools, stacked: auto-fill above, job posting below.
  const tools = h('div', { class: 'rowToolsCol' });
  tools.appendChild(buildAutoFillButton(row, handlers));
  tools.appendChild(buildPostingButton(row, handlers));
  box.appendChild(tools);
  td.appendChild(box);
  return td;
}

// Runs auto-fill for this row. While ANY row is being filled every button is
// disabled (one run at a time); the running row's button spins. A small dot
// means suggestions are waiting somewhere in the row (maybe on another tab).
function buildAutoFillButton(row, handlers) {
  const busyId = handlers.autoFillBusyRowId();
  const pending = row.suggestions ? Object.keys(row.suggestions).length : 0;
  const btn = h('button', {
    class: 'rowAutoFillBtn' + (busyId === row.id ? ' running' : '') + (pending ? ' hasPending' : ''),
    type: 'button',
    'aria-label': 'Auto-fill this row',
  });
  btn.title = busyId === row.id
    ? 'Filling in this row…'
    : busyId
    ? 'Another row is being filled in'
    : pending
    ? 'Auto-fill this row (' + pending + ' suggestion' + (pending === 1 ? '' : 's') + ' waiting for review)'
    : 'Auto-fill this row';
  btn.innerHTML = AUTOFILL_ICON_SVG;
  btn.disabled = !!busyId;
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    handlers.onAutoFillRow(row);
  });
  return btn;
}

// Opens the job-posting window for this row. A blue dot means a posting is
// saved; a green dot below it means the resume was already tailored for it.
function buildPostingButton(row, handlers) {
  const has = hasPosting(row);
  const tailored = hasTailoring(row);
  const label = has ? (tailored ? 'Job posting (saved) - resume tailored' : 'Job posting (saved)') : 'Add the job posting';
  const btn = h('button', {
    class: 'rowPostingBtn' + (has ? ' has' : '') + (tailored ? ' tailored' : ''),
    type: 'button',
    title: label,
    'aria-label': label,
  });
  btn.innerHTML = POSTING_ICON_SVG;
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    handlers.onOpenPosting(row);
  });
  return btn;
}

// Stacked up/down arrows. Disabled (not hidden) when the
// move isn't possible - first/last visible row or a hidden row - so the
// column never shifts. With a column sort active a move turns the sort off,
// keeping the order as currently displayed.
function buildMoveArrows(row, handlers) {
  const wrap = h('div', { class: 'rowMoveArrows' });
  const sorted = handlers.isSortActive();
  const make = (dir, d, label) => {
    const btn = h('button', { class: 'rowMoveBtn', type: 'button', 'aria-label': label });
    btn.innerHTML =
      '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="' + d + '"></path></svg>';
    const ok = handlers.canMoveRow(row.id, dir);
    btn.disabled = !ok;
    btn.title = sorted ? label + ' (turns the column sort off and keeps the current order)' : label;
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      handlers.onMoveRow(row.id, dir);
    });
    return btn;
  };
  wrap.appendChild(make(-1, 'M6 15l6-6 6 6', 'Move up'));
  wrap.appendChild(make(1, 'M6 9l6 6 6-6', 'Move down'));
  return wrap;
}

function buildStarButton(row, handlers) {
  const btn = h('button', {
    class: 'starBtn' + (row.starred ? ' starred' : ''),
    type: 'button',
    title: row.starred ? 'Unstar this opportunity' : 'Star this opportunity',
    'aria-label': 'Star',
  });
  btn.innerHTML =
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="' +
    (row.starred ? 'currentColor' : 'none') +
    '" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round">' +
    STAR_PATH +
    '</svg>';
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    handlers.onToggleStar(row.id);
  });
  return btn;
}

/* ---------------- a single text cell ---------------- */

// meta (optional, dynamic columns only): { auto: true } when auto-fill wrote
// this value and it hasn't been touched yet (shows a dot), and
// { suggestion, pendingInRow } when an auto-fill suggestion is waiting.
function buildTextCell(rowId, colKey, val, clampLines, handlers, meta) {
  // .cell (the click target, with its own padding) and .cellText (the
  // actual line-clamped text) are two separate elements on purpose: Chrome
  // doesn't correctly clip a -webkit-line-clamp element's own last line once
  // it carries padding - the truncated line still paints past the box,
  // bleeding into whatever sits below it. Keeping .cellText padding-free and
  // putting the padding on its (unclamped) wrapper avoids that entirely.
  const m = meta || {};
  const cell = h('span', { class: 'cell' + (val ? '' : ' empty') + (m.auto ? ' autoFilled' : '') + (m.suggestion ? ' hasSuggestion' : '') });
  cell.dataset.row = rowId;
  cell.dataset.col = colKey;
  // A plain title attribute - the browser's own tooltip - so a truncated
  // value is never actually lost: hovering a clipped cell shows the whole
  // thing, no click needed.
  if (val) cell.title = val;
  const text = h('span', { class: 'cellText', dir: textDirection() }, [val || '—']);
  text.style.webkitLineClamp = String(clampLines);
  cell.appendChild(text);
  cell.addEventListener('click', (e) => {
    const anchor = e.currentTarget;
    if (m.suggestion) {
      openSuggestionPopup(anchor, { rowId, colKey, current: val, suggestion: m.suggestion, pendingInRow: m.pendingInRow }, handlers, () =>
        openCellEditor(anchor, rowId, colKey, m.suggestion, handlers)
      );
      return;
    }
    if (m.auto) {
      // Looking at it counts as touching it: the dot goes.
      anchor.classList.remove('autoFilled');
      handlers.onTouchAutoFilled(rowId, colKey);
    }
    openCellEditor(anchor, rowId, colKey, val, handlers);
  });
  // Right-click for a quick, edit-free copy - left-click already opens the
  // editor (see above), so this doesn't collide with it. Suppresses the
  // browser's own right-click menu only on cells, not the rest of the page.
  cell.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    openCellContextMenu(e, val);
  });
  return cell;
}

// A link column's cell: the normal text cell, plus an "open link" icon beside
// it when the text really is a URL.
function buildLinkCell(rowId, colKey, val, clampLines, handlers, meta) {
  // The icon sits beside the text, so THIS wrapper is the flex row - not the
  // td itself. .cell needs to stay display:-webkit-box, untouched, for its
  // own line-clamp truncation to work; making the td a flex container would
  // turn .cell into a flex item instead, which silently breaks line-clamp
  // (the text then overflows past the clamped height instead of truncating).
  const wrap = h('div', { class: 'linkCellRow' });
  const cell = buildTextCell(rowId, colKey, val, clampLines, handlers, meta);
  wrap.appendChild(cell);
  if (looksLikeUrl(val)) {
    const open = linkOpenIcon();
    open.title = 'Open link';
    open.addEventListener('click', (e) => {
      e.stopPropagation();
      window.open(val, '_blank', 'noopener,noreferrer');
    });
    wrap.appendChild(open);
  }
  return wrap;
}

/* ---------------- main render ---------------- */

export function renderTable(wrapEl, rows, columns, groups, activeGroupId, fixedWidths, sort, handlers) {
  wrapEl.innerHTML = '';

  const activeGroup = groups.find((g) => g.id === activeGroupId) || groups[0];
  const visibleColumns = columns.filter((c) => c.group === (activeGroup && activeGroup.id));

  // Tabs - one per group, tinted with that group's own color, with the
  // settings button first (the top bar only holds the brand, so this is
  // its home) and the "+" to open a brand-new, empty tab last. Company and
  // Role stay visible no matter which tab is active; only the dynamic
  // columns switch.
  const tabs = h('div', { class: 'groupTabs' });
  const settingsBtn = h('button', { class: 'settingsTabBtn', type: 'button', id: 'settingsBtn', title: 'Settings', 'aria-label': 'Settings' });
  settingsBtn.innerHTML =
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.863 1.002 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"></path></svg>';
  settingsBtn.addEventListener('click', () => handlers.onOpenSettings());
  tabs.appendChild(settingsBtn);
  const connectionsBtn = h('button', { class: 'settingsTabBtn', type: 'button', id: 'connectionsBtn', title: 'Connections: Gemini key and Google backup', 'aria-label': 'Connections' });
  connectionsBtn.innerHTML = CONNECTIONS_ICON_SVG;
  connectionsBtn.addEventListener('click', () => handlers.onOpenConnections());
  tabs.appendChild(connectionsBtn);
  const autoFillBtn = h('button', { class: 'settingsTabBtn', type: 'button', id: 'autoFillSettingsBtn', title: 'Auto-fill settings', 'aria-label': 'Auto-fill settings' });
  autoFillBtn.innerHTML =
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"></path><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"></path></svg>';
  autoFillBtn.addEventListener('click', () => handlers.onOpenAutoFillSettings());
  tabs.appendChild(autoFillBtn);
  const resumeBtn = h('button', { class: 'settingsTabBtn', type: 'button', id: 'resumeBtn', title: 'My resume', 'aria-label': 'My resume' });
  resumeBtn.innerHTML = RESUME_ICON_SVG;
  resumeBtn.addEventListener('click', () => handlers.onOpenResume());
  tabs.appendChild(resumeBtn);
  tabs.appendChild(h('span', { class: 'headerDivider', 'aria-hidden': 'true' }));
  // Only the tabs scroll sideways (when there are many); the buttons before
  // them and the "+" after them stay where they are.
  const tabScroll = h('div', { class: 'groupTabScroll' });
  groups.forEach((g) => tabScroll.appendChild(buildGroupTab(g, g.id === activeGroupId, groups, handlers)));
  tabs.appendChild(tabScroll);
  const addTabBtn = h('button', { class: 'groupTabAdd', type: 'button', title: 'Add tab' }, ['+']);
  addTabBtn.addEventListener('click', () => handlers.onAddGroup());
  tabs.appendChild(addTabBtn);
  // The tabs live in the top bar, beside the brand, not above the table.
  const slot = document.getElementById('headerTabs');
  if (slot) {
    slot.innerHTML = '';
    slot.appendChild(tabs);
    // The row scrolls sideways when there are many tabs; keep the open one in view.
    const open = tabScroll.querySelector('.groupTab.active');
    if (open) open.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  } else {
    wrapEl.appendChild(tabs);
  }

  const colSpecs = buildColSpecs(fixedWidths, visibleColumns);
  const table = h('table', { class: 'track' });
  const colgroup = buildColgroup(colSpecs);
  table.appendChild(colgroup);
  const colEls = Array.from(colgroup.children);

  // table-layout:fixed still stretches already-explicitly-sized <col>s to
  // fill a wider table element, proportionally shrinking/growing every one
  // of them - the exact "all columns resize together" behavior that must
  // NOT happen here. Giving the table itself an explicit width (the sum of
  // its columns, kept in sync on every live drag) removes that extra space
  // entirely, so changing one column never touches any other column.
  function applyTableWidth() {
    const total = colEls.reduce((sum, col) => sum + (parseInt(col.style.width, 10) || 0), 0);
    table.style.width = total + 'px';
  }
  applyTableWidth(); // set it up front too, not just while dragging

  // Sticky cells (header + body) whose inset-inline-start must be recomputed
  // whenever an earlier sticky column's width changes. The move column never
  // resizes and company sits right after it, so only role's offset moves.
  const roleCells = [];
  function applyStickyOffsets() {
    const companyW = parseInt(colEls[1].style.width, 10) || 150;
    const roleOffset = STAR_COL_WIDTH + companyW;
    roleCells.forEach((el) => {
      el.style.insetInlineStart = roleOffset + 'px';
    });
  }

  // What every row needs to attach its own column-resize handles, exactly
  // like the header's.
  const resizeCtx = { colEls, applyTableWidth, applyStickyOffsets };

  const thead = h('thead');
  const trh = h('tr');

  // The leftmost column has no header content of its own.
  trh.appendChild(h('th', { class: 'fixedCol star' }));

  const companyTh = h('th', { class: 'fixedCol company' });
  companyTh.appendChild(buildFixedHeaderLabel('Company', '__company__', sort, handlers));
  attachColResize(companyTh, colEls[1], {
    onLive: () => { applyStickyOffsets(); applyTableWidth(); },
    onCommit: (w) => handlers.onResizeColumn('company', null, w),
  });
  trh.appendChild(companyTh);

  const roleTh = h('th', { class: 'fixedCol role' });
  roleTh.appendChild(buildFixedHeaderLabel('Role', '__role__', sort, handlers));
  attachColResize(roleTh, colEls[2], {
    onLive: () => { applyStickyOffsets(); applyTableWidth(); },
    onCommit: (w) => handlers.onResizeColumn('role', null, w),
  });
  trh.appendChild(roleTh);
  roleCells.push(roleTh);

  visibleColumns.forEach((c, i) => {
    const th = buildColumnHeader(c, handlers, activeGroup, groups, visibleColumns, sort);
    attachColResize(th, colEls[3 + i], { onLive: applyTableWidth, onCommit: (w) => handlers.onResizeColumn('dyn', c.key, w) });
    trh.appendChild(th);
  });

  trh.appendChild(buildAddColumnHeader(handlers));
  thead.appendChild(trh);
  table.appendChild(thead);

  const tbody = h('tbody');

  // Always one blank, directly-fillable row at the top - typing into it
  // creates a real row (createRowFromDraft in rowsAndColumns.js) and a fresh draft row
  // takes its place on the next render, so there's always somewhere to add
  // the next opportunity without an explicit "+ add row" step.
  const draft = buildRowTr({ id: DRAFT_ROW_ID }, visibleColumns, handlers, true, resizeCtx);
  tbody.appendChild(draft.el);
  roleCells.push(draft.roleCell);

  if (rows.length === 0) {
    // A one-time nudge under the draft row, the first time the table is
    // truly empty. Once there's at least one real row, the draft row above
    // speaks for itself and this goes away.
    const hint = h('tr', { class: 'emptyHintRow' });
    const hintTd = h('td');
    hintTd.colSpan = colSpecs.length;
    hintTd.appendChild(
      h('div', { class: 'emptyHint', text: 'Click a cell above to add your first opportunity.' })
    );
    hint.appendChild(hintTd);
    tbody.appendChild(hint);
  }

  rows.forEach((row) => {
    const built = buildRowTr(row, visibleColumns, handlers, false, resizeCtx);
    tbody.appendChild(built.el);
    roleCells.push(built.roleCell);
  });

  table.appendChild(tbody);
  wrapEl.appendChild(table);
  applyStickyOffsets();
}

// The row's buttons as a 2x2 grid: star and copy on the first line, hide and
// delete on the second. MIN_ROW_HEIGHT (storage.js) is what keeps both lines
// from being clipped.
function buildActionsGrid(row, handlers) {
  const grid = h('div', { class: 'rowActionsGrid' });
  grid.appendChild(buildStarButton(row, handlers));

  const copyBtn = h('button', {
    class: 'rowCopyBtn',
    title: 'Copy opportunity as text',
    'aria-label': 'Copy opportunity as text',
  });
  copyBtn.innerHTML = COPY_ICON_SVG;
  copyBtn.addEventListener('click', async () => {
    const ok = await handlers.onCopyRow(row);
    // Swap the icon for a check (or leave a failure hint in the tooltip)
    // for a moment, instead of a popup.
    copyBtn.innerHTML = ok ? CHECK_ICON_SVG : COPY_ICON_SVG;
    copyBtn.classList.toggle('done', ok);
    copyBtn.title = ok ? 'Copied!' : "Couldn't copy";
    setTimeout(() => {
      copyBtn.innerHTML = COPY_ICON_SVG;
      copyBtn.classList.remove('done');
      copyBtn.title = 'Copy opportunity as text';
    }, 1500);
  });
  grid.appendChild(copyBtn);

  const hideBtn = h('button', {
    class: 'rowHideBtn' + (row.hidden ? ' active' : ''),
    title: row.hidden ? 'Show opportunity' : 'Hide opportunity',
    'aria-label': row.hidden ? 'Show opportunity' : 'Hide opportunity',
  });
  hideBtn.innerHTML = row.hidden ? EYE_OFF_ICON_SVG : EYE_ICON_SVG;
  hideBtn.addEventListener('click', () => handlers.onToggleRowHidden(row.id));
  grid.appendChild(hideBtn);

  const delBtn = h('button', { class: 'rowMenuBtn', title: 'Delete opportunity', 'aria-label': 'Delete opportunity' });
  delBtn.innerHTML =
    '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m3 0-1 14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2L4 6"/></svg>';
  delBtn.addEventListener('click', () => handlers.onDeleteRow(row));
  grid.appendChild(delBtn);
  return grid;
}

// resizeCtx carries what every row needs to resize columns exactly the same
// way the header does: the shared <col> elements and the two live-update
// callbacks (applyStickyOffsets, applyTableWidth) from renderTable's own
// closure. Every cell - not just the header, not just the actions cell -
// gets its own resize handle, all driving the same <col>/<tr>, so you can
// drag a column's width or a row's height from anywhere along it.
function buildRowTr(row, visibleColumns, handlers, isDraft, resizeCtx) {
  // Never shorter than the action buttons need, whatever height was saved.
  const rowHeight = Math.max(MIN_ROW_HEIGHT, row.rowHeight || DEFAULT_ROW_HEIGHT);
  const clampLines = clampLinesFor(rowHeight);
  const tr = h('tr', { class: (isDraft ? 'draftRow' : '') + (!isDraft && row.hidden ? ' rowHidden' : '') + (!isDraft && row.starred ? ' rowStarred' : '') });
  tr.style.height = rowHeight + 'px';

  const rowCells = []; // every <td> in this row, for the row-resize pass below

  const moveTd = buildMoveCell(row, handlers, isDraft);
  tr.appendChild(moveTd);
  rowCells.push(moveTd);

  const companyTd = h('td', { class: 'fixedCol company' });
  companyTd.appendChild(buildTextCell(row.id, '__company__', row.company || '', clampLines, handlers));
  attachColResize(companyTd, resizeCtx.colEls[1], {
    onLive: () => { resizeCtx.applyStickyOffsets(); resizeCtx.applyTableWidth(); },
    onCommit: (w) => handlers.onResizeColumn('company', null, w),
  });
  tr.appendChild(companyTd);
  rowCells.push(companyTd);

  const roleTd = h('td', { class: 'fixedCol role' });
  roleTd.appendChild(buildTextCell(row.id, '__role__', row.role || '', clampLines, handlers));
  attachColResize(roleTd, resizeCtx.colEls[2], {
    onLive: () => { resizeCtx.applyStickyOffsets(); resizeCtx.applyTableWidth(); },
    onCommit: (w) => handlers.onResizeColumn('role', null, w),
  });
  tr.appendChild(roleTd);
  rowCells.push(roleTd);

  visibleColumns.forEach((c, i) => {
    const val = (row.fields && row.fields[c.key]) || '';
    const td = h('td');
    const sug = row.suggestions && row.suggestions[c.key];
    const meta = {
      auto: !!(row.autoFilled && row.autoFilled[c.key]),
      suggestion: sug || null,
      pendingInRow: row.suggestions ? Object.keys(row.suggestions).length : 0,
    };
    td.appendChild(c.type === 'link' ? buildLinkCell(row.id, c.key, val, clampLines, handlers, meta) : buildTextCell(row.id, c.key, val, clampLines, handlers, meta));
    attachColResize(td, resizeCtx.colEls[3 + i], {
      onLive: resizeCtx.applyTableWidth,
      onCommit: (w) => handlers.onResizeColumn('dyn', c.key, w),
    });
    tr.appendChild(td);
    rowCells.push(td);
  });

  const actTd = h('td', { class: 'colActions' });
  if (!isDraft) actTd.appendChild(buildActionsGrid(row, handlers));
  tr.appendChild(actTd);
  rowCells.push(actTd);

  // The draft row keeps a fixed default height - there's no real row yet
  // for a custom height to live on, so it isn't resizable until it becomes
  // one (see createRowFromDraft in rowsAndColumns.js).
  if (!isDraft) rowCells.forEach((td) => attachRowResize(td, tr, row.id, handlers));

  return { el: tr, roleCell: roleTd };
}

// value is optional: pass it when the cell's own text needs to catch up
// with what was just saved (saveRowField doesn't re-render the whole table
// for a plain field edit, so without this the cell kept showing its old
// text - or the empty-state dash - even though the save itself worked).
// Leave it out where a render already happened first and only the flash
// animation is still needed.
export function flashCellFor(rowId, colKey, value) {
  requestAnimationFrame(() => {
    const el = document.querySelector(`.cell[data-row="${CSS.escape(rowId)}"][data-col="${CSS.escape(colKey)}"]`);
    if (el) {
      if (value !== undefined) {
        const text = el.querySelector('.cellText');
        if (text) text.textContent = value || '—';
        el.classList.toggle('empty', !value);
        if (value) el.title = value;
        else el.removeAttribute('title');
      }
      el.classList.remove('flash');
      void el.offsetWidth;
      el.classList.add('flash');
    }
  });
}

// The text direction setting ('auto' | 'ltr' | 'rtl'), kept on <html> by app.js
// the same way the table's own direction is.
function textDirection() {
  return document.documentElement.getAttribute('data-text-dir') || 'auto';
}

function openCellEditor(anchorEl, rowId, colKey, currentValue, handlers) {
  const editor = document.getElementById('cellEditor');
  const input = document.getElementById('cellEditorInput');
  const rect = anchorEl.getBoundingClientRect();
  input.value = currentValue;
  input.setAttribute('dir', textDirection());
  activeEditCell = { rowId, colKey };
  editor.style.display = 'block';
  let top = rect.bottom + 6;
  let left = rect.left;
  const maxLeft = window.innerWidth - 300;
  if (left > maxLeft) left = Math.max(10, maxLeft);
  if (top + 160 > window.innerHeight) top = Math.max(10, rect.top - 166);
  editor.style.top = top + 'px';
  editor.style.left = left + 'px';
  input.focus();
  // Caret at the end (not select-all), so a click lets you keep typing
  // instead of risking overwriting the whole value.
  const end = input.value.length;
  input.setSelectionRange(end, end);
  input.scrollTop = input.scrollHeight;
  editor._handlers = handlers;
}

function closeCellEditor() {
  document.getElementById('cellEditor').style.display = 'none';
  activeEditCell = null;
}

function saveCellEditor() {
  if (!activeEditCell) return;
  const { rowId, colKey } = activeEditCell;
  const editor = document.getElementById('cellEditor');
  const val = document.getElementById('cellEditorInput').value;
  const handlers = editor._handlers;
  closeCellEditor();
  if (handlers) handlers.onCellSave(rowId, colKey, val);
}

export function initCellEditor() {
  document.getElementById('cellEditorInput').addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeCellEditor();
    // Plain Enter saves; Shift+Enter is left alone, so the textarea's own
    // default behavior (a newline) still happens.
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      saveCellEditor();
    }
  });
  document.addEventListener('mousedown', (e) => {
    const editor = document.getElementById('cellEditor');
    if (editor.style.display === 'block' && !editor.contains(e.target)) {
      saveCellEditor();
    }
  });
}