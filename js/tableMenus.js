// The table's small floating menus: the column header menu (rename, move,
// delete...), the cell right-click "Copy" menu and the tab (group) menu.
// Each has an init function (called once at boot) that wires the document-
// level listeners, and an open function the table UI calls.

import { h } from './utils.js';

// The left/right arrows in the column and tab menus are screen directions,
// but columns and tabs are ordered start-to-end. In a right-to-left table
// the two are opposite, so a step on screen is a step the other way in the
// list.
function isRtl() {
  return document.documentElement.getAttribute('dir') === 'rtl';
}
function screenStep(dir) {
  return isRtl() ? -dir : dir;
}

/* ---------------- column header menu ---------------- */
// Opens next to the "..." button, same positioning idea as the cell editor.
// Its own buttons are wired once (initColMenu) and read which column/
// handlers to act on off the menu element itself (menu._col/_handlers),
// same convention openCellEditor/saveCellEditor use.
export function openColMenu(anchorEl, col, groups, visibleColumns, handlers) {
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
  document.getElementById('colMenuTypeLink').classList.toggle('active', type === 'link');

  const idxInGroup = visibleColumns.findIndex((c) => c.key === col.key);
  const atStart = idxInGroup <= 0;
  const atEnd = idxInGroup === -1 || idxInGroup >= visibleColumns.length - 1;
  // The arrows point left/right on screen; in a right-to-left table the
  // first column is at the right, so "left" means one step later.
  document.getElementById('colMenuMoveLeft').disabled = isRtl() ? atEnd : atStart;
  document.getElementById('colMenuMoveRight').disabled = isRtl() ? atStart : atEnd;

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
    if (menu._col && menu._handlers) menu._handlers.onMoveColumnInGroup(menu._col.key, screenStep(-1));
    closeColMenu();
  });
  document.getElementById('colMenuMoveRight').addEventListener('click', () => {
    const menu = document.getElementById('colMenu');
    if (menu._col && menu._handlers) menu._handlers.onMoveColumnInGroup(menu._col.key, screenStep(1));
    closeColMenu();
  });
  document.getElementById('colMenuMoveGroup').addEventListener('click', () => {
    document.getElementById('colMenuTypeRow').style.display = 'none';
    document.getElementById('colMenuMain').style.display = 'none';
    document.getElementById('colMenuGroupList').style.display = '';
  });
  ['Text', 'Date', 'Number', 'Link'].forEach((label) => {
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
export function openCellContextMenu(e, val) {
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
export function openTabMenu(anchorEl, group, groups, handlers, startRename) {
  const menu = document.getElementById('tabMenu');
  const idx = groups.findIndex((g) => g.id === group.id);
  const tabAtStart = idx <= 0;
  const tabAtEnd = idx === -1 || idx >= groups.length - 1;
  document.getElementById('tabMenuMoveLeft').disabled = isRtl() ? tabAtEnd : tabAtStart;
  document.getElementById('tabMenuMoveRight').disabled = isRtl() ? tabAtStart : tabAtEnd;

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
    if (menu._group && menu._handlers) menu._handlers.onMoveGroup(menu._group.id, screenStep(-1));
    closeTabMenu();
  });
  document.getElementById('tabMenuMoveRight').addEventListener('click', () => {
    const menu = document.getElementById('tabMenu');
    if (menu._group && menu._handlers) menu._handlers.onMoveGroup(menu._group.id, screenStep(1));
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