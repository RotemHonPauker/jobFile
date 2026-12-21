// The main table: one row per job opportunity. The leftmost column (a
// chat-select checkbox), "Company", "Role" and "Link" are fixed,
// always-present fields (sticky, first four columns, shown no matter which
// tab is open); everything else is a user-defined column,
// grouped into tabs ("groups", each with its own color) so a wide table
// stays manageable. Columns and rows are manually resizable - column widths
// live on the column/group objects, row height on the row itself - and
// overflowing text clips with an ellipsis rather than growing the row
// (click the cell to see the full value, same popup used to edit it).
// Also handles the floating cell editor and the "manage columns/tabs"
// settings lists. No state lives here - callers pass data in and get
// notified through the handlers object.

import { h } from './utils.js';
import { DEFAULT_COL_WIDTH, DEFAULT_ROW_HEIGHT } from './storage.js';

let activeEditCell = null; // {rowId, colKey}

const MIN_COL_WIDTH = 60;
const MIN_ROW_HEIGHT = 30;
const STAR_COL_WIDTH = 56; // checkbox + the stacked move up/down arrows
const ACTIONS_COL_WIDTH = 140; // wide enough for the star, copy, hide and delete buttons
// Used for the per-row hide/show button (see buildRowTr) to reflect
// whether that row is currently hidden.
const EYE_ICON_SVG =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"></path><circle cx="12" cy="12" r="3"></circle></svg>';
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

// The Link field is free text, not validated on entry - someone might put
// a company name or a note there instead of an actual URL. The "open link"
// icon only makes sense (and only actually works) for something that is
// really a link, so it's gated on this rather than on the field just being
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
// cells is what actually creates the first real row - see app.js.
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

/* ---------------- column headers ---------------- */

// A dedicated sort button, used the same way on every header (fixed and
// dynamic). A dynamic column's header is already mostly taken up by the
// rename button and the kebab menu, so sorting can't live on a plain click
// of the header itself without colliding with rename - a separate icon
// avoids that ambiguity everywhere, fixed headers included, rather than
// having two different click behaviors depending on the column.
function buildSortBtn(key, sort, handlers) {
  const active = sort && sort.key === key;
  const btn = h('button', {
    class: 'colSortBtn' + (active ? ' active' : ''),
    type: 'button',
    title: !active ? 'Sort ascending' : sort.dir === 'asc' ? 'Sort descending' : 'Turn sorting off',
    'aria-label': 'Sort by this column',
  }, [active ? (sort.dir === 'desc' ? '\u2193' : '\u2191') : '\u21c5']);
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    handlers.onSortColumn(key);
  });
  return btn;
}

// Company/Role/Link have no rename or menu - just a label and the sort
// button - but reuse the same flex row class as the dynamic headers so both
// line up the same way.
function buildFixedHeaderLabel(label, key, sort, handlers) {
  const row = h('div', { class: 'colHeaderRow' });
  row.appendChild(h('span', { class: 'colHeaderLabel fixedHeaderLabel', text: label }));
  row.appendChild(buildSortBtn(key, sort, handlers));
  return row;
}

// A column's header: click the label to rename it inline. Tinted with the
// active tab's own color (group), set as a CSS custom property.
function buildColumnHeader(col, handlers, activeGroup, groups, visibleColumns, sort) {
  const th = h('th', { class: 'colHeader' });
  if (activeGroup && activeGroup.color) th.style.setProperty('--group-color', activeGroup.color);

  function showLabel() {
    th.innerHTML = '';
    const row = h('div', { class: 'colHeaderRow' });
    const btn = h('button', { class: 'colHeaderLabel', type: 'button', title: 'Edit title' }, [col.label]);
    btn.addEventListener('click', showInput);
    row.appendChild(btn);

    row.appendChild(buildSortBtn(col.key, sort, handlers));

    const menuBtn = h('button', { class: 'colMenuBtn', type: 'button', title: 'Column options', 'aria-label': 'Column options' });
    menuBtn.innerHTML =
      '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="5" r="1.8"></circle><circle cx="12" cy="12" r="1.8"></circle><circle cx="12" cy="19" r="1.8"></circle></svg>';
    menuBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      openColMenu(menuBtn, col, groups, visibleColumns, handlers);
    });
    row.appendChild(menuBtn);

    th.appendChild(row);
  }

  function showInput() {
    th.innerHTML = '';
    const input = h('input', { type: 'text', class: 'colHeaderInput' });
    input.value = col.label;
    th.appendChild(input);
    input.focus();
    input.select();

    let settled = false;
    const commit = () => {
      if (settled) return;
      settled = true;
      const label = input.value.trim();
      // A full table re-render follows a real rename and replaces this
      // header anyway; reverting here only matters for the no-change case.
      if (label && label !== col.label) handlers.onRenameColumn(col.key, label);
      else showLabel();
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        commit();
      }
      if (e.key === 'Escape') {
        settled = true;
        showLabel();
      }
    });
    input.addEventListener('blur', commit);
  }

  showLabel();
  return th;
}

// The "add a column" header: just a small "+" at the edge of the table (no
// wide placeholder columns, no inline typing) - it creates an auto-named
// column straight away, same as the "+" next to the tabs creates an
// auto-named tab. Rename it afterward the same way as any other column.
function buildAddColumnHeader(handlers) {
  const th = h('th', { class: 'colAddCell' });
  const btn = h('button', { class: 'colAddBtn', type: 'button', title: 'Add a column' }, ['+']);
  btn.addEventListener('click', () => handlers.onAddColumn());
  th.appendChild(btn);
  return th;
}

/* ---------------- tabs (groups) ---------------- */

// One tab button: click selects it, double-click renames it inline. Tinted
// with its own color (a muted tint when inactive, a stronger one - via the
// .active class in CSS - when it's the one being shown).
function buildGroupTab(g, isActive, groups, handlers) {
  const wrap = h('div', { class: 'groupTab' + (isActive ? ' active' : '') });
  if (g.color) wrap.style.setProperty('--group-color', g.color);

  function showLabel() {
    wrap.innerHTML = '';
    const row = h('div', { class: 'groupTabRow' });
    const btn = h('button', { class: 'groupTabLabel', type: 'button' }, [g.name]);
    btn.addEventListener('click', () => handlers.onSelectGroup(g.id));
    row.appendChild(btn);

    const menuBtn = h('button', { class: 'groupTabMenuBtn', type: 'button', title: 'Tab options', 'aria-label': 'Tab options' });
    menuBtn.innerHTML =
      '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="5" r="1.8"></circle><circle cx="12" cy="12" r="1.8"></circle><circle cx="12" cy="19" r="1.8"></circle></svg>';
    menuBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      // Rename used to be a double-click on the label, but selecting a tab
      // re-renders the whole tab bar (new elements), which broke the
      // browser's double-click detection partway through - renaming now
      // goes through this same menu instead, which doesn't have that race.
      openTabMenu(menuBtn, g, groups, handlers, showInput);
    });
    row.appendChild(menuBtn);

    wrap.appendChild(row);
  }

  function showInput() {
    wrap.innerHTML = '';
    const input = h('input', { type: 'text', class: 'groupTabInput' });
    input.value = g.name;
    wrap.appendChild(input);
    input.focus();
    input.select();

    let settled = false;
    const commit = () => {
      if (settled) return;
      settled = true;
      const name = input.value.trim();
      if (name && name !== g.name) handlers.onRenameGroup(g.id, name);
      else showLabel();
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        commit();
      }
      if (e.key === 'Escape') {
        settled = true;
        showLabel();
      }
    });
    input.addEventListener('blur', commit);
  }

  showLabel();
  return wrap;
}

/* ---------------- columns layout (<colgroup>, table-layout:fixed) ---------------- */

function buildColSpecs(fixedWidths, visibleColumns) {
  const specs = [
    { kind: 'star', width: STAR_COL_WIDTH },
    { kind: 'company', width: fixedWidths.company || 150 },
    { kind: 'role', width: fixedWidths.role || 160 },
    { kind: 'link', width: fixedWidths.link || 170 },
  ];
  visibleColumns.forEach((c) => specs.push({ kind: 'dyn', key: c.key, width: c.width || DEFAULT_COL_WIDTH }));
  // One trailing column, not two: the "+" lives directly above each row's
  // own delete icon, instead of a separate always-blank column next to it.
  specs.push({ kind: 'actions', width: ACTIONS_COL_WIDTH });
  return specs;
}

function buildColgroup(specs) {
  const cg = document.createElement('colgroup');
  specs.forEach((spec) => {
    const col = document.createElement('col');
    col.style.width = spec.width + 'px';
    cg.appendChild(col);
  });
  return cg;
}

/* ---------------- leftmost fixed column: chat-select checkbox ---------------- */
// Kept as its own dedicated sticky column (same spot the star button used
// to occupy - see buildColSpecs/STAR_COL_WIDTH) since it's the thing
// checked most often, row by row, right before starting a chat. The star
// toggle itself now lives in the actions cell instead (see buildActionsCell
// below).
function buildChatSelectCell(row, handlers, isDraft) {
  const td = h('td', { class: 'fixedCol star' });
  if (isDraft) return td; // nothing to select for a chat until the row is real
  const cb = h('input', {
    type: 'checkbox',
    class: 'rowChatSelect',
    title: 'Select for chat',
    'aria-label': 'Select for chat',
  });
  cb.checked = handlers.isChatSelected(row.id);
  cb.addEventListener('change', () => handlers.onToggleChatSelect(row.id));
  const box = h('div', { class: 'rowSelectBox' });
  // Arrows first = on the outer (start) edge of the cell, checkbox inside.
  box.appendChild(buildMoveArrows(row, handlers));
  box.appendChild(cb);
  td.appendChild(box);
  return td;
}

// Stacked up/down arrows beside the checkbox. Disabled (not hidden) when the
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

function buildTextCell(rowId, colKey, val, clampLines, handlers) {
  // .cell (the click target, with its own padding) and .cellText (the
  // actual line-clamped text) are two separate elements on purpose: Chrome
  // doesn't correctly clip a -webkit-line-clamp element's own last line once
  // it carries padding - the truncated line still paints past the box,
  // bleeding into whatever sits below it. Keeping .cellText padding-free and
  // putting the padding on its (unclamped) wrapper avoids that entirely.
  const cell = h('span', { class: 'cell' + (val ? '' : ' empty') });
  cell.dataset.row = rowId;
  cell.dataset.col = colKey;
  // A plain title attribute - the browser's own tooltip - so a truncated
  // value is never actually lost: hovering a clipped cell shows the whole
  // thing, no click needed.
  if (val) cell.title = val;
  const text = h('span', { class: 'cellText' }, [val || '—']);
  text.style.webkitLineClamp = String(clampLines);
  cell.appendChild(text);
  cell.addEventListener('click', (e) => openCellEditor(e.currentTarget, rowId, colKey, val, handlers));
  // Right-click for a quick, edit-free copy - left-click already opens the
  // editor (see above), so this doesn't collide with it. Suppresses the
  // browser's own right-click menu only on cells, not the rest of the page.
  cell.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    openCellContextMenu(e, val);
  });
  return cell;
}

/* ---------------- main render ---------------- */

export function renderTable(wrapEl, rows, columns, groups, activeGroupId, fixedWidths, sort, newChatSelectedCount, handlers) {
  wrapEl.innerHTML = '';

  const activeGroup = groups.find((g) => g.id === activeGroupId) || groups[0];
  const visibleColumns = columns.filter((c) => c.group === (activeGroup && activeGroup.id));

  // Tabs - one per group, tinted with that group's own color, with the
  // settings button first (there's no header bar anymore, so this is its
  // home) and the "+" to open a brand-new, empty tab last. Company/Role/
  // Link/Star stay visible no matter which tab is active; only the dynamic
  // columns switch.
  const tabs = h('div', { class: 'groupTabs' });
  const settingsBtn = h('button', { class: 'settingsTabBtn', type: 'button', id: 'settingsBtn', title: 'Settings', 'aria-label': 'Settings' });
  settingsBtn.innerHTML =
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.863 1.002 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"></path></svg>';
  settingsBtn.addEventListener('click', () => handlers.onOpenSettings());
  tabs.appendChild(settingsBtn);
  groups.forEach((g) => tabs.appendChild(buildGroupTab(g, g.id === activeGroupId, groups, handlers)));
  const addTabBtn = h('button', { class: 'groupTabAdd', type: 'button', title: 'Add tab' }, ['+']);
  addTabBtn.addEventListener('click', () => handlers.onAddGroup());
  tabs.appendChild(addTabBtn);
  wrapEl.appendChild(tabs);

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
  // whenever an earlier sticky column's width changes. Star never resizes;
  // link has nothing sticky after it, so these two lists are all we need.
  const roleCells = [];
  const linkCells = [];
  function applyStickyOffsets() {
    const companyW = parseInt(colEls[1].style.width, 10) || 150;
    const roleW = parseInt(colEls[2].style.width, 10) || 160;
    const roleOffset = STAR_COL_WIDTH + companyW;
    const linkOffset = roleOffset + roleW;
    roleCells.forEach((el) => {
      el.style.insetInlineStart = roleOffset + 'px';
    });
    linkCells.forEach((el) => {
      el.style.insetInlineStart = linkOffset + 'px';
    });
  }

  // What every row needs to attach its own column-resize handles, exactly
  // like the header's.
  const resizeCtx = { colEls, applyTableWidth, applyStickyOffsets };

  const thead = h('thead');
  const trh = h('tr');

  // The checkbox column's header: starting a chat (icon-only - the column
  // is only as wide as the checkboxes below it) rather than a blank cell.
  // There's no header bar anymore (see index.html), so this is its home.
  const newChatTh = h('th', { class: 'fixedCol star' });
  const newChatBtn = h('button', { class: 'newChatHeaderBtn', type: 'button', id: 'newChatBtn' });
  newChatBtn.title =
    newChatSelectedCount > 0
      ? 'Start a chat linked to the ' + newChatSelectedCount + ' selected opportunit' + (newChatSelectedCount === 1 ? 'y' : 'ies')
      : 'Check opportunities in the table, then click to start a chat linked to them';
  newChatBtn.innerHTML =
    '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path></svg>';
  if (newChatSelectedCount > 0) {
    newChatBtn.appendChild(h('span', { class: 'newChatBadge' }, [String(newChatSelectedCount)]));
  }
  newChatBtn.addEventListener('click', () => handlers.onNewChat());
  newChatTh.appendChild(newChatBtn);
  trh.appendChild(newChatTh);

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

  const linkTh = h('th', { class: 'fixedCol link' });
  linkTh.appendChild(buildFixedHeaderLabel('Link', '__link__', sort, handlers));
  attachColResize(linkTh, colEls[3], { onLive: applyTableWidth, onCommit: (w) => handlers.onResizeColumn('link', null, w) });
  trh.appendChild(linkTh);
  linkCells.push(linkTh);

  visibleColumns.forEach((c, i) => {
    const th = buildColumnHeader(c, handlers, activeGroup, groups, visibleColumns, sort);
    attachColResize(th, colEls[4 + i], { onLive: applyTableWidth, onCommit: (w) => handlers.onResizeColumn('dyn', c.key, w) });
    trh.appendChild(th);
  });

  trh.appendChild(buildAddColumnHeader(handlers));
  thead.appendChild(trh);
  table.appendChild(thead);

  const tbody = h('tbody');

  // Always one blank, directly-fillable row at the top - typing into it
  // creates a real row (createRowFromDraft in app.js) and a fresh draft row
  // takes its place on the next render, so there's always somewhere to add
  // the next opportunity without an explicit "+ add row" step.
  const draft = buildRowTr({ id: DRAFT_ROW_ID }, visibleColumns, handlers, true, resizeCtx);
  tbody.appendChild(draft.el);
  roleCells.push(draft.roleCell);
  linkCells.push(draft.linkCell);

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
    linkCells.push(built.linkCell);
  });

  table.appendChild(tbody);
  wrapEl.appendChild(table);
  applyStickyOffsets();
}

// resizeCtx carries what every row needs to resize columns exactly the same
// way the header does: the shared <col> elements and the two live-update
// callbacks (applyStickyOffsets, applyTableWidth) from renderTable's own
// closure. Every cell - not just the header, not just the actions cell -
// gets its own resize handle, all driving the same <col>/<tr>, so you can
// drag a column's width or a row's height from anywhere along it.
function buildRowTr(row, visibleColumns, handlers, isDraft, resizeCtx) {
  const rowHeight = row.rowHeight || DEFAULT_ROW_HEIGHT;
  const clampLines = clampLinesFor(rowHeight);
  const tr = h('tr', { class: (isDraft ? 'draftRow' : '') + (!isDraft && row.hidden ? ' rowHidden' : '') + (!isDraft && row.starred ? ' rowStarred' : '') });
  tr.style.height = rowHeight + 'px';

  const rowCells = []; // every <td> in this row, for the row-resize pass below

  const chatSelectTd = buildChatSelectCell(row, handlers, isDraft);
  tr.appendChild(chatSelectTd);
  rowCells.push(chatSelectTd);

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

  const linkTd = h('td', { class: 'fixedCol link' });
  const linkVal = row.link || '';
  // The icon sits beside the text, so THIS wrapper is the flex row - not the
  // td itself. .cell needs to stay display:-webkit-box, untouched, for its
  // own line-clamp truncation to work; making the td a flex container would
  // turn .cell into a flex item instead, which silently breaks line-clamp
  // (the text then overflows past the clamped height instead of truncating).
  const linkRow = h('div', { class: 'linkCellRow' });
  linkRow.appendChild(buildTextCell(row.id, '__link__', linkVal, clampLines, handlers));
  if (looksLikeUrl(linkVal)) {
    const open = linkOpenIcon();
    open.title = 'Open link';
    open.addEventListener('click', (e) => {
      e.stopPropagation();
      window.open(linkVal, '_blank', 'noopener,noreferrer');
    });
    linkRow.appendChild(open);
  }
  linkTd.appendChild(linkRow);
  attachColResize(linkTd, resizeCtx.colEls[3], { onLive: resizeCtx.applyTableWidth, onCommit: (w) => handlers.onResizeColumn('link', null, w) });
  tr.appendChild(linkTd);
  rowCells.push(linkTd);

  visibleColumns.forEach((c, i) => {
    const val = (row.fields && row.fields[c.key]) || '';
    const td = h('td');
    td.appendChild(buildTextCell(row.id, c.key, val, clampLines, handlers));
    attachColResize(td, resizeCtx.colEls[4 + i], {
      onLive: resizeCtx.applyTableWidth,
      onCommit: (w) => handlers.onResizeColumn('dyn', c.key, w),
    });
    tr.appendChild(td);
    rowCells.push(td);
  });

  const actTd = h('td', { class: 'colActions' });
  if (!isDraft) {
    actTd.appendChild(buildStarButton(row, handlers));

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
    actTd.appendChild(copyBtn);

    const hideBtn = h('button', {
      class: 'rowHideBtn' + (row.hidden ? ' active' : ''),
      title: row.hidden ? 'Show opportunity' : 'Hide opportunity',
      'aria-label': row.hidden ? 'Show opportunity' : 'Hide opportunity',
    });
    hideBtn.innerHTML = row.hidden ? EYE_OFF_ICON_SVG : EYE_ICON_SVG;
    hideBtn.addEventListener('click', () => handlers.onToggleRowHidden(row.id));
    actTd.appendChild(hideBtn);

    const delBtn = h('button', { class: 'rowMenuBtn', title: 'Delete opportunity', 'aria-label': 'Delete opportunity' });
    delBtn.innerHTML =
      '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m3 0-1 14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2L4 6"/></svg>';
    delBtn.addEventListener('click', () => handlers.onDeleteRow(row));
    actTd.appendChild(delBtn);
  }
  tr.appendChild(actTd);
  rowCells.push(actTd);

  // The draft row keeps a fixed default height - there's no real row yet
  // for a custom height to live on, so it isn't resizable until it becomes
  // one (see createRowFromDraft in app.js).
  if (!isDraft) rowCells.forEach((td) => attachRowResize(td, tr, row.id, handlers));

  return { el: tr, roleCell: roleTd, linkCell: linkTd };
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

function openCellEditor(anchorEl, rowId, colKey, currentValue, handlers) {
  const editor = document.getElementById('cellEditor');
  const input = document.getElementById('cellEditorInput');
  const rect = anchorEl.getBoundingClientRect();
  input.value = currentValue;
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

/* ---------------- column header menu ---------------- */
// Opens next to the "..." button, same positioning idea as the cell editor.
// Its own buttons are wired once (initColMenu) and read which column/
// handlers to act on off the menu element itself (menu._col/_handlers),
// same convention openCellEditor/saveCellEditor use.
function openColMenu(anchorEl, col, groups, visibleColumns, handlers) {
  const menu = document.getElementById('colMenu');
  const typeRow = document.getElementById('colMenuTypeRow');
  const main = document.getElementById('colMenuMain');
  const groupList = document.getElementById('colMenuGroupList');
  typeRow.style.display = '';
  main.style.display = '';
  groupList.style.display = 'none';
  groupList.innerHTML = '';

  const type = col.type || 'text';
  document.getElementById('colMenuTypeText').classList.toggle('active', type === 'text');
  document.getElementById('colMenuTypeDate').classList.toggle('active', type === 'date');
  document.getElementById('colMenuTypeNumber').classList.toggle('active', type === 'number');

  const idxInGroup = visibleColumns.findIndex((c) => c.key === col.key);
  document.getElementById('colMenuMoveLeft').disabled = idxInGroup <= 0;
  document.getElementById('colMenuMoveRight').disabled = idxInGroup === -1 || idxInGroup >= visibleColumns.length - 1;

  const otherGroups = groups.filter((g) => g.id !== col.group);
  document.getElementById('colMenuMoveGroup').disabled = otherGroups.length === 0;
  otherGroups.forEach((g) => {
    const item = h('button', { class: 'colMenuItem', type: 'button' }, [g.name]);
    item.addEventListener('click', () => {
      handlers.onMoveColumnToGroup(col.key, g.id);
      closeColMenu();
    });
    groupList.appendChild(item);
  });

  menu._col = col;
  menu._handlers = handlers;

  const rect = anchorEl.getBoundingClientRect();
  menu.style.display = 'block';
  let top = rect.bottom + 6;
  let left = rect.left;
  const maxLeft = window.innerWidth - 190;
  if (left > maxLeft) left = Math.max(10, maxLeft);
  const estHeight = 240; // a bit taller now that the menu also has the type row
  if (top + estHeight > window.innerHeight) top = Math.max(10, rect.top - estHeight - 6);
  menu.style.top = top + 'px';
  menu.style.left = left + 'px';
}

function closeColMenu() {
  const menu = document.getElementById('colMenu');
  menu.style.display = 'none';
  menu._col = null;
  menu._handlers = null;
}

export function initColMenu() {
  document.getElementById('colMenuMoveLeft').addEventListener('click', () => {
    const menu = document.getElementById('colMenu');
    if (menu._col && menu._handlers) menu._handlers.onMoveColumnInGroup(menu._col.key, -1);
    closeColMenu();
  });
  document.getElementById('colMenuMoveRight').addEventListener('click', () => {
    const menu = document.getElementById('colMenu');
    if (menu._col && menu._handlers) menu._handlers.onMoveColumnInGroup(menu._col.key, 1);
    closeColMenu();
  });
  document.getElementById('colMenuMoveGroup').addEventListener('click', () => {
    document.getElementById('colMenuTypeRow').style.display = 'none';
    document.getElementById('colMenuMain').style.display = 'none';
    document.getElementById('colMenuGroupList').style.display = '';
  });
  ['Text', 'Date', 'Number'].forEach((label) => {
    const type = label.toLowerCase();
    document.getElementById('colMenuType' + label).addEventListener('click', () => {
      const menu = document.getElementById('colMenu');
      if (menu._col && menu._handlers) menu._handlers.onChangeColumnType(menu._col.key, type);
      closeColMenu();
    });
  });
  document.getElementById('colMenuDelete').addEventListener('click', () => {
    const menu = document.getElementById('colMenu');
    if (menu._col && menu._handlers) menu._handlers.onDeleteColumn(menu._col.key);
    closeColMenu();
  });
  document.addEventListener('mousedown', (e) => {
    const menu = document.getElementById('colMenu');
    if (menu.style.display === 'block' && !menu.contains(e.target)) {
      closeColMenu();
    }
  });
}

/* ---------------- cell right-click menu (copy) ---------------- */
// One item today (Copy), positioned at the cursor rather than the cell
// itself - a right-click can land anywhere in a wide cell, and following
// the click point (like a native context menu) reads more naturally than
// anchoring to the cell's own corner.
function openCellContextMenu(e, val) {
  const menu = document.getElementById('cellContextMenu');
  const copyBtn = document.getElementById('cellContextMenuCopy');
  copyBtn.textContent = 'Copy';
  copyBtn.onclick = () => {
    navigator.clipboard.writeText(val || '').then(
      () => {
        copyBtn.textContent = 'Copied!';
        setTimeout(closeCellContextMenu, 500);
      },
      () => {
        copyBtn.textContent = "Couldn't copy";
        setTimeout(closeCellContextMenu, 900);
      }
    );
  };

  menu.style.display = 'block';
  let top = e.clientY;
  let left = e.clientX;
  const maxLeft = window.innerWidth - 160;
  const maxTop = window.innerHeight - 50;
  if (left > maxLeft) left = Math.max(10, maxLeft);
  if (top > maxTop) top = Math.max(10, maxTop);
  menu.style.top = top + 'px';
  menu.style.left = left + 'px';
}

function closeCellContextMenu() {
  document.getElementById('cellContextMenu').style.display = 'none';
}

export function initCellContextMenu() {
  document.addEventListener('mousedown', (e) => {
    const menu = document.getElementById('cellContextMenu');
    if (menu.style.display === 'block' && !menu.contains(e.target)) {
      closeCellContextMenu();
    }
  });
  // A right-click anywhere outside a cell (including on the menu's own
  // backdrop) should close whatever copy menu is open, so the browser's
  // own context menu can show there as usual next time. Right-clicking
  // another cell needs no help here - its own handler (above) already
  // repositions this same singleton menu, which replaces whatever was
  // open; closing it again here first would just make it flash.
  document.addEventListener('contextmenu', (e) => {
    if (e.target.closest('.cell')) return;
    const menu = document.getElementById('cellContextMenu');
    if (menu.style.display === 'block') closeCellContextMenu();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeCellContextMenu();
  });
}

/* ---------------- tab (group) menu ---------------- */
// Same move-left/move-right/delete pattern as the column menu above, plus a
// Rename entry. Rename used to be a double-click on the label, but selecting
// a tab re-renders the whole tab bar (new elements), which broke the
// browser's double-click detection partway through - renaming goes through
// this menu instead (see buildGroupTab), which doesn't have that race.
function openTabMenu(anchorEl, group, groups, handlers, startRename) {
  const menu = document.getElementById('tabMenu');
  const idx = groups.findIndex((g) => g.id === group.id);
  document.getElementById('tabMenuMoveLeft').disabled = idx <= 0;
  document.getElementById('tabMenuMoveRight').disabled = idx === -1 || idx >= groups.length - 1;

  menu._group = group;
  menu._handlers = handlers;
  menu._startRename = startRename;

  const rect = anchorEl.getBoundingClientRect();
  menu.style.display = 'block';
  let top = rect.bottom + 6;
  let left = rect.left;
  const maxLeft = window.innerWidth - 190;
  if (left > maxLeft) left = Math.max(10, maxLeft);
  const estHeight = 120;
  if (top + estHeight > window.innerHeight) top = Math.max(10, rect.top - estHeight - 6);
  menu.style.top = top + 'px';
  menu.style.left = left + 'px';
}

function closeTabMenu() {
  const menu = document.getElementById('tabMenu');
  menu.style.display = 'none';
  menu._group = null;
  menu._handlers = null;
  menu._startRename = null;
}

export function initTabMenu() {
  document.getElementById('tabMenuRename').addEventListener('click', () => {
    const menu = document.getElementById('tabMenu');
    const startRename = menu._startRename;
    closeTabMenu();
    if (startRename) startRename();
  });
  document.getElementById('tabMenuMoveLeft').addEventListener('click', () => {
    const menu = document.getElementById('tabMenu');
    if (menu._group && menu._handlers) menu._handlers.onMoveGroup(menu._group.id, -1);
    closeTabMenu();
  });
  document.getElementById('tabMenuMoveRight').addEventListener('click', () => {
    const menu = document.getElementById('tabMenu');
    if (menu._group && menu._handlers) menu._handlers.onMoveGroup(menu._group.id, 1);
    closeTabMenu();
  });
  document.getElementById('tabMenuDelete').addEventListener('click', () => {
    const menu = document.getElementById('tabMenu');
    if (menu._group && menu._handlers) menu._handlers.onDeleteGroup(menu._group.id);
    closeTabMenu();
  });
  document.addEventListener('mousedown', (e) => {
    const menu = document.getElementById('tabMenu');
    if (menu.style.display === 'block' && !menu.contains(e.target)) {
      closeTabMenu();
    }
  });
}