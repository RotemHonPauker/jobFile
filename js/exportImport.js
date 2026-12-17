// Export the whole table to a real .xlsx file, one worksheet per tab
// (group), and import one back, overwriting everything currently in the
// table. Uses SheetJS (the global window.XLSX, vendored in
// js/vendor/xlsx.full.min.js) - a real spreadsheet file, so opening it in
// Google Sheets turns each worksheet into its own sheet automatically,
// instead of one flat CSV with awkward "Tab: Column" headers.
//
// A row (opportunity) isn't owned by any one tab - Company/Role/Link are
// shared fixed fields, and each tab just shows its own extra columns for
// the same list of rows. So every sheet repeats Company/Role/Link (plus a
// trailing Hidden column) and then that tab's own columns - on import, the
// same row position on every sheet is assumed to be the same opportunity
// (see planImport below).

import { newId } from './utils.js';
import { GROUP_COLOR_PALETTE, DEFAULT_COL_WIDTH, DEFAULT_COLUMN_TYPE, MAX_COLUMNS_PER_GROUP } from './storage.js';

const EXCEL_SHEET_NAME_MAX = 31;
const EXCEL_SHEET_NAME_INVALID = /[\\/?*[\]:]/g;

function sanitizeSheetName(name, used) {
  let base = String(name || 'Tab').replace(EXCEL_SHEET_NAME_INVALID, ' ').trim() || 'Tab';
  base = base.slice(0, EXCEL_SHEET_NAME_MAX);
  let candidate = base;
  let n = 2;
  while (used.has(candidate.toLowerCase())) {
    const suffix = ' ' + n;
    candidate = base.slice(0, EXCEL_SHEET_NAME_MAX - suffix.length) + suffix;
    n++;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

/* ---------------- export ---------------- */

export function exportToExcel(rows, columns, groups) {
  const wb = XLSX.utils.book_new();
  const used = new Set();

  groups.forEach((group) => {
    const groupColumns = columns.filter((c) => c.group === group.id);
    const header = ['Company', 'Role', 'Link', ...groupColumns.map((c) => c.label), 'Hidden'];
    const data = rows.map((row) => {
      const line = [row.company || '', row.role || '', row.link || ''];
      groupColumns.forEach((c) => line.push((row.fields && row.fields[c.key]) || ''));
      line.push(row.hidden ? 'Yes' : 'No');
      return line;
    });
    const sheet = XLSX.utils.aoa_to_sheet([header, ...data]);
    XLSX.utils.book_append_sheet(wb, sheet, sanitizeSheetName(group.name, used));
  });

  const stamp = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, 'Job File ' + stamp + '.xlsx');
}

/* ---------------- import: read ---------------- */

export function readWorkbookFile(file) {
  return file.arrayBuffer().then((buf) => {
    const wb = XLSX.read(buf, { type: 'array' });
    return wb.SheetNames.map((name) => {
      const ws = wb.Sheets[name];
      const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: false });
      const headers = (aoa[0] || []).map((v) => (v === undefined || v === null ? '' : v));
      return { name, headers, dataRows: aoa.slice(1) };
    });
  });
}

// Fixed columns are matched by header name (case-insensitive), not
// position, so reordering columns in Excel before re-importing still works.
// Anything else on the sheet is one of that tab's own custom columns.
function classifyHeaders(headers) {
  const map = { company: -1, role: -1, link: -1, hidden: -1 };
  const customIdx = [];
  headers.forEach((raw, i) => {
    const h = String(raw || '').trim().toLowerCase();
    if (h === 'company' && map.company === -1) map.company = i;
    else if (h === 'role' && map.role === -1) map.role = i;
    else if (h === 'link' && map.link === -1) map.link = i;
    else if (h === 'hidden' && map.hidden === -1) map.hidden = i;
    else customIdx.push(i);
  });
  return { map, customIdx };
}

/* ---------------- import: plan ---------------- */

// Builds the proposed import without touching any state: which sheets map
// to which tabs, which column goes where (default: stays in its own
// sheet's tab), and whether the file can even be read as opportunity rows
// at all. The caller decides from here whether a column-reassignment step
// is needed (see countsByDestination/hasOverflow) before finalizeImport.
export function planImport(sheets) {
  if (!sheets.length) return { error: "That file has no sheets to import." };

  const parsedSheets = sheets.map((s) => {
    const { map, customIdx } = classifyHeaders(s.headers);
    return {
      name: s.name,
      map,
      customIdx,
      customLabels: customIdx.map((i) => String(s.headers[i] || '').trim() || 'Column'),
      dataRows: s.dataRows,
    };
  });

  const counts = parsedSheets.map((s) => s.dataRows.length);
  const primaryCount = counts[0];
  if (counts.some((c) => c !== primaryCount)) {
    return {
      error:
        "The sheets in this file don't all list the same number of rows (" +
        parsedSheets.map((s, i) => s.name + ': ' + counts[i]).join(', ') +
        "). Job File assumes row N is the same opportunity on every sheet, so it can only import a file where every sheet has the same number of rows, in the same order.",
    };
  }

  const assignments = [];
  parsedSheets.forEach((s) => {
    s.customLabels.forEach((label, j) => {
      assignments.push({ sheet: s.name, label, colIdxInSheet: s.customIdx[j], destination: s.name });
    });
  });

  return { parsedSheets, rowCount: primaryCount, assignments };
}

export function countsByDestination(assignments) {
  const counts = {};
  assignments.forEach((a) => {
    counts[a.destination] = (counts[a.destination] || 0) + 1;
  });
  return counts;
}

export function hasOverflow(assignments) {
  const counts = countsByDestination(assignments);
  return Object.values(counts).some((n) => n > MAX_COLUMNS_PER_GROUP);
}

/* ---------------- import: finalize ---------------- */

// Turns a plan (with the assignments possibly edited by the user, in the
// overflow-resolution step) into real groups/columns/rows, ready to save.
export function finalizeImport(parsedSheets, assignments, rowCount) {
  const destOrder = [];
  assignments.forEach((a) => {
    if (!destOrder.includes(a.destination)) destOrder.push(a.destination);
  });
  // A sheet that ends up with none of its own columns (every one of them
  // reassigned elsewhere) still becomes its own (empty) tab, so it doesn't
  // just vanish without explanation.
  parsedSheets.forEach((s) => {
    if (!destOrder.includes(s.name)) destOrder.push(s.name);
  });

  const groups = destOrder.map((name, i) => ({
    id: newId('grp'),
    name,
    color: GROUP_COLOR_PALETTE[i % GROUP_COLOR_PALETTE.length],
  }));
  const groupIdByName = {};
  groups.forEach((g) => (groupIdByName[g.name] = g.id));

  const columns = assignments.map((a) => ({
    key: newId('col_'),
    label: a.label,
    group: groupIdByName[a.destination],
    width: DEFAULT_COL_WIDTH,
    type: DEFAULT_COLUMN_TYPE,
  }));

  function fixedValue(rowIdx, key) {
    for (const s of parsedSheets) {
      const idx = s.map[key];
      if (idx !== -1) {
        const v = (s.dataRows[rowIdx] || [])[idx];
        return v === undefined || v === null ? '' : String(v).trim();
      }
    }
    return '';
  }
  function hiddenValue(rowIdx) {
    for (const s of parsedSheets) {
      if (s.map.hidden !== -1) {
        const v = String((s.dataRows[rowIdx] || [])[s.map.hidden] ?? '').trim().toLowerCase();
        return v === 'yes' || v === 'true' || v === '1';
      }
    }
    return false;
  }

  const rows = [];
  for (let i = 0; i < rowCount; i++) {
    const company = fixedValue(i, 'company');
    const role = fixedValue(i, 'role');
    const link = fixedValue(i, 'link');
    const fields = {};
    assignments.forEach((a, ai) => {
      const sheet = parsedSheets.find((s) => s.name === a.sheet);
      const raw = (sheet.dataRows[i] || [])[a.colIdxInSheet];
      fields[columns[ai].key] = raw === undefined || raw === null ? '' : String(raw);
    });
    // Skip a row that's entirely blank everywhere - spreadsheets often
    // carry a few trailing empty rows that shouldn't become opportunities.
    const isBlank = !company && !role && !link && Object.values(fields).every((v) => !v);
    if (isBlank) continue;
    rows.push({
      id: newId('r'),
      company,
      role,
      link,
      fields,
      hidden: hiddenValue(i),
      createdAt: Date.now() + i,
    });
  }

  return { groups, columns, rows };
}