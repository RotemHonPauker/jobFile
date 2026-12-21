// The table's header area: the tab (group) bar with its colored tabs, the
// column headers (sort button, menu button, resize handle) and the
// <colgroup> that sets column widths. Called from renderTable in table.js.

import { h } from './utils.js';
import { DEFAULT_COL_WIDTH } from './storage.js';
import { STAR_COL_WIDTH, ACTIONS_COL_WIDTH } from './table.js';
import { openColMenu, openTabMenu } from './tableMenus.js';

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
export function buildFixedHeaderLabel(label, key, sort, handlers) {
  const row = h('div', { class: 'colHeaderRow' });
  row.appendChild(h('span', { class: 'colHeaderLabel fixedHeaderLabel', text: label }));
  row.appendChild(buildSortBtn(key, sort, handlers));
  return row;
}

// A column's header: click the label to rename it inline. Tinted with the
// active tab's own color (group), set as a CSS custom property.
export function buildColumnHeader(col, handlers, activeGroup, groups, visibleColumns, sort) {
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
export function buildAddColumnHeader(handlers) {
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
export function buildGroupTab(g, isActive, groups, handlers) {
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

export function buildColSpecs(fixedWidths, visibleColumns) {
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

export function buildColgroup(specs) {
  const cg = document.createElement('colgroup');
  specs.forEach((spec) => {
    const col = document.createElement('col');
    col.style.width = spec.width + 'px';
    cg.appendChild(col);
  });
  return cg;
}