// localStorage-backed config: Gemini API key, the table's custom-column
// schema, the tab/group each column belongs to, text direction, and which
// side the chat panels dock to.
// All small, so (unlike rows/chats/documents in js/db.js) they don't need
// async storage.

const LS_API_KEY = 'jobfile.geminiApiKey';
const LS_COLUMNS = 'jobfile.columns';
const LS_GROUPS = 'jobfile.groups';
const LS_ACTIVE_GROUP = 'jobfile.activeGroup';
const LS_DIRECTION = 'jobfile.direction'; // 'ltr' | 'rtl'
const LS_PANEL_SIDE = 'jobfile.panelSide'; // 'left' | 'right'
const LS_FIXED_WIDTHS = 'jobfile.fixedColWidths';
const LS_SORT = 'jobfile.sort';
const LS_PANEL_WIDTH = 'jobfile.panelWidth';

// How many columns a single tab/group may hold, enforced in the UI.
export const MAX_COLUMNS_PER_GROUP = 7;

// How a dynamic column's values are compared when sorting (table.js). Fixed
// fields (company/role/link) are always 'text' - only user-defined columns
// get to pick a type, via the column header menu.
export const COLUMN_TYPES = ['text', 'date', 'number'];
export const DEFAULT_COLUMN_TYPE = 'text';

// A column's/row's size when the user hasn't dragged it to something else
// yet (see table.js's column/row resize handles).
export const DEFAULT_COL_WIDTH = 170;
export const DEFAULT_ROW_HEIGHT = 44;

// Muted hues used to tint a tab's own button and its columns' headers (only
// there - the table body itself stays neutral). Cycled in creation order;
// color-mix() in the CSS blends these lightly over the real surface color,
// so the same hue list reads fine in both the light and dark themes.
// Order matters: tabs take these in creation order, so neighbors are picked to
// look different from each other. First is the site's own blue; no amber or
// yellow, since those belong to the starred-row tint.
export const GROUP_COLOR_PALETTE = [
  '#0a66c2', '#d9642b', '#0e8f86', '#7a5bc2',
  '#c2446e', '#4a8f3c', '#64748b', '#8a6d4b',
];

// "company", "role" and "link" are fixed fields on every row (always shown,
// not part of this list, not assigned to a group). These are the free-form
// extra columns, each one assigned to a tab via its "group" id.
const DEFAULT_GROUP_ID = 'general';
export const DEFAULT_GROUPS = [{ id: DEFAULT_GROUP_ID, name: 'General', color: GROUP_COLOR_PALETTE[0] }];
// Empty on purpose: a brand-new table starts with no columns at all. The
// table itself invites you to add some (the "+" at the end of its header
// row) instead of greeting you with a pre-picked, possibly-wrong set.
export const DEFAULT_COLUMNS = [];

export function getApiKey() {
  try {
    return localStorage.getItem(LS_API_KEY) || '';
  } catch {
    return '';
  }
}

export function setApiKey(key) {
  try {
    localStorage.setItem(LS_API_KEY, key);
  } catch {
    /* ignore (private browsing, quota, etc.) */
  }
}

// Self-healing like getColumns() below: assigns a palette color to any
// group saved before per-tab coloring existed, cycling the palette by
// position so existing groups get stable, distinct colors.
export function getGroups() {
  let groups;
  try {
    const raw = localStorage.getItem(LS_GROUPS);
    if (!raw) {
      saveGroups(DEFAULT_GROUPS);
      return DEFAULT_GROUPS.slice();
    }
    const parsed = JSON.parse(raw);
    groups = Array.isArray(parsed) && parsed.length ? parsed : DEFAULT_GROUPS.slice();
  } catch {
    return DEFAULT_GROUPS.slice();
  }

  let migrated = false;
  const fixed = groups.map((g, idx) => {
    if (g.color) return g;
    migrated = true;
    return { ...g, color: GROUP_COLOR_PALETTE[idx % GROUP_COLOR_PALETTE.length] };
  });
  if (migrated) saveGroups(fixed);
  return fixed;
}

export function saveGroups(list) {
  try {
    localStorage.setItem(LS_GROUPS, JSON.stringify(list));
  } catch {
    /* ignore */
  }
}

// Reads the saved columns and makes sure every one of them points at a group
// that actually exists - self-healing for data saved before tabs/groups
// existed (old columns have no "group" field at all). Writes back once if a
// migration was needed, so this only runs once per browser.
export function getColumns() {
  let columns;
  try {
    const raw = localStorage.getItem(LS_COLUMNS);
    if (!raw) {
      saveColumns(DEFAULT_COLUMNS);
      return DEFAULT_COLUMNS.slice();
    }
    const parsed = JSON.parse(raw);
    columns = Array.isArray(parsed) ? parsed : DEFAULT_COLUMNS.slice();
  } catch {
    return DEFAULT_COLUMNS.slice();
  }

  const groups = getGroups();
  const groupIds = new Set(groups.map((g) => g.id));
  const fallbackGroupId = groups[0] ? groups[0].id : DEFAULT_GROUP_ID;
  let migrated = false;
  const fixed = columns.map((c) => {
    let next = c;
    if (!(next.group && groupIds.has(next.group))) {
      migrated = true;
      next = { ...next, group: fallbackGroupId };
    }
    if (!next.width) {
      migrated = true;
      next = { ...next, width: DEFAULT_COL_WIDTH };
    }
    if (!COLUMN_TYPES.includes(next.type)) {
      migrated = true;
      next = { ...next, type: DEFAULT_COLUMN_TYPE };
    }
    return next;
  });
  if (migrated) saveColumns(fixed);
  return fixed;
}

export function saveColumns(list) {
  try {
    localStorage.setItem(LS_COLUMNS, JSON.stringify(list));
  } catch {
    /* ignore */
  }
}

export function getActiveGroup() {
  try {
    return localStorage.getItem(LS_ACTIVE_GROUP) || '';
  } catch {
    return '';
  }
}

export function setActiveGroup(groupId) {
  try {
    localStorage.setItem(LS_ACTIVE_GROUP, groupId || '');
  } catch {
    /* ignore */
  }
}

// Widths of the columns that aren't part of the group system: the star
// toggle and the three always-visible fixed fields. Resizable the same way
// as any other column (see table.js) but stored separately since they're
// not entries in the columns array.
const DEFAULT_FIXED_WIDTHS = { star: 36, company: 150, role: 160, link: 170 };

export function getFixedColWidths() {
  try {
    const raw = localStorage.getItem(LS_FIXED_WIDTHS);
    if (!raw) return { ...DEFAULT_FIXED_WIDTHS };
    const parsed = JSON.parse(raw);
    return { ...DEFAULT_FIXED_WIDTHS, ...(parsed && typeof parsed === 'object' ? parsed : {}) };
  } catch {
    return { ...DEFAULT_FIXED_WIDTHS };
  }
}

export function saveFixedColWidths(widths) {
  try {
    localStorage.setItem(LS_FIXED_WIDTHS, JSON.stringify(widths));
  } catch {
    /* ignore */
  }
}

// Which field the table is sorted by (a column key, or one of the fixed
// '__company__'/'__role__'/'__link__' field keys) and which direction - one
// sort for the whole table, independent of which tab is active, since tabs
// only switch which dynamic columns show, not which rows exist.
const DEFAULT_SORT = { key: null, dir: 'asc' };

export function getSort() {
  try {
    const raw = localStorage.getItem(LS_SORT);
    if (!raw) return { ...DEFAULT_SORT };
    const parsed = JSON.parse(raw);
    return {
      key: typeof parsed.key === 'string' ? parsed.key : null,
      dir: parsed.dir === 'desc' ? 'desc' : 'asc',
    };
  } catch {
    return { ...DEFAULT_SORT };
  }
}

export function saveSort(sort) {
  try {
    localStorage.setItem(LS_SORT, JSON.stringify(sort));
  } catch {
    /* ignore */
  }
}

export function getDirection() {
  try {
    return localStorage.getItem(LS_DIRECTION) || 'ltr';
  } catch {
    return 'ltr';
  }
}

export function setDirection(dir) {
  try {
    localStorage.setItem(LS_DIRECTION, dir === 'rtl' ? 'rtl' : 'ltr');
  } catch {
    /* ignore */
  }
}

export function getPanelSide() {
  try {
    return localStorage.getItem(LS_PANEL_SIDE) || 'right';
  } catch {
    return 'right';
  }
}

export function setPanelSide(side) {
  try {
    localStorage.setItem(LS_PANEL_SIDE, side === 'left' ? 'left' : 'right');
  } catch {
    /* ignore */
  }
}

// The chat panel column's width, dragged via the splitter between it and
// the table (see initPanelResize in chat.js) - independent of panel side.
export const DEFAULT_PANEL_WIDTH = 340;
export const MIN_PANEL_WIDTH = 280;
export const MAX_PANEL_WIDTH = 720;

export function getPanelWidth() {
  try {
    const raw = parseInt(localStorage.getItem(LS_PANEL_WIDTH), 10);
    if (!raw || Number.isNaN(raw)) return DEFAULT_PANEL_WIDTH;
    return Math.min(MAX_PANEL_WIDTH, Math.max(MIN_PANEL_WIDTH, raw));
  } catch {
    return DEFAULT_PANEL_WIDTH;
  }
}

export function savePanelWidth(widthPx) {
  try {
    localStorage.setItem(LS_PANEL_WIDTH, String(Math.round(widthPx)));
  } catch {
    /* ignore */
  }
}