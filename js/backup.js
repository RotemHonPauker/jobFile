// Cloud backup of the TABLE ONLY (rows, columns, tabs) to a Google Sheet in
// the person's own Google Drive. The resume, job postings and tailored
// versions are never included.
//
// How it fits together:
//   - Sign-in is Google Identity Services (a browser-only token flow, no
//     server). The person supplies their own OAuth client ID in Settings, the
//     same bring-your-own idea as the Gemini key. The only permission asked
//     for is drive.file: the app can see just the files it created itself.
//   - The sheet is called "Tamiza backup": one worksheet per tab (Company,
//     Role, that tab's columns, ID), readable and editable like the Excel
//     export, plus a "_tamiza" worksheet holding the exact structure (tabs,
//     column types / widths / auto-fill guidelines, row flags) so a restore
//     is exact. Edits made to cells in the readable sheets come back on
//     restore.
//   - Back up now / Restore are buttons in the Connections window; automatic backup runs
//     a little after the last change while the Google sign-in is still valid
//     (it lasts about an hour). When it has expired, a chip in the top bar
//     says so and one click reconnects and catches up.

import { clearRows, putAllRows } from './db.js';
import { state } from './state.js';
import { saveGroups, saveColumns, setActiveGroup, saveFixedColWidths, getFixedColWidths } from './storage.js';
import { askConfirm } from './modals.js';
import { renderAll } from './app.js';
import { fmtErr, newId } from './utils.js';

const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const FILE_TITLE = 'Tamiza backup';
const META_SHEET = '_tamiza';
const META_CHUNK = 40000; // a Sheets cell holds at most 50,000 characters
const CELL_MAX = 45000;
const AUTO_DELAY_MS = 30000;
const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets';
const DRIVE = 'https://www.googleapis.com/drive/v3/files';

const LS_CLIENT = 'jobfile.googleClientId';
const LS_SHEET = 'jobfile.backupSheetId';
const LS_AUTO = 'jobfile.backupAuto';
const LS_AT = 'jobfile.backupAt';
const LS_HASH = 'jobfile.backupHash';

function el(id) {
  return document.getElementById(id);
}

function lsGet(key) {
  try {
    return localStorage.getItem(key) || '';
  } catch {
    return '';
  }
}

function lsSet(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* ignore */
  }
}

/* ---------------- Google sign-in ---------------- */

let token = null;
let tokenExpiry = 0;

class NeedsSignIn extends Error {}

function tokenValid() {
  return !!token && Date.now() < tokenExpiry - 60000;
}

function requestToken() {
  return new Promise((resolve, reject) => {
    const clientId = lsGet(LS_CLIENT).trim();
    if (!clientId) {
      reject(new Error('Paste your Google OAuth client ID in Connections first.'));
      return;
    }
    if (!window.google || !window.google.accounts || !window.google.accounts.oauth2) {
      reject(new Error("Google sign-in couldn't load. Check your connection and reload the page."));
      return;
    }
    const client = window.google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: SCOPE,
      callback: (resp) => {
        if (resp.error) {
          reject(new Error(resp.error_description || resp.error));
          return;
        }
        token = resp.access_token;
        tokenExpiry = Date.now() + (Number(resp.expires_in) || 3600) * 1000;
        resolve(token);
      },
      error_callback: (err) => {
        if (err && err.type === 'popup_closed') reject(new Error('The Google sign-in window was closed before it finished.'));
        else if (err && err.type === 'popup_failed_to_open') reject(new Error('The browser blocked the Google sign-in window. Allow pop-ups for this site and try again.'));
        else reject(new Error((err && (err.message || err.type)) || 'Google sign-in failed.'));
      },
    });
    client.requestAccessToken({ prompt: '' });
  });
}

// interactive = the person just clicked something, so a Google window may open.
async function ensureToken(interactive) {
  if (tokenValid()) return;
  if (!interactive) throw new NeedsSignIn();
  await requestToken();
}

async function api(url, options) {
  const res = await fetch(url, {
    ...(options || {}),
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
  });
  if (res.status === 401) {
    token = null;
    throw new NeedsSignIn();
  }
  if (!res.ok) {
    let msg = '';
    try {
      const body = await res.json();
      msg = body && body.error && body.error.message;
    } catch {
      /* no JSON body */
    }
    throw new Error('Google said: ' + (msg || 'error ' + res.status));
  }
  return res.status === 204 ? null : res.json();
}

const post = (url, body) => api(url, { method: 'POST', body: JSON.stringify(body) });
const quote = (title) => "'" + title.replace(/'/g, "''") + "'";

/* ---------------- the snapshot: table -> sheet contents ---------------- */

const SHEET_NAME_INVALID = /[\\/?*[\]:]/g;

function sheetTitles(groups) {
  const used = new Set([META_SHEET.toLowerCase()]);
  return groups.map((g) => {
    const base = (String(g.name || 'Tab').replace(SHEET_NAME_INVALID, ' ').trim() || 'Tab').slice(0, 90);
    let title = base;
    let n = 2;
    while (used.has(title.toLowerCase())) title = base.slice(0, 85) + ' ' + n++;
    used.add(title.toLowerCase());
    return title;
  });
}

const cell = (v) => String(v == null ? '' : v).slice(0, CELL_MAX);

// Everything that goes into the sheet, plus a string that changes exactly
// when the table does (used to skip a backup of an unchanged table).
function buildSnapshot() {
  const titles = sheetTitles(state.groups);
  const rows = state.rows.slice().sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  const sheets = state.groups.map((g, i) => {
    const cols = state.columns.filter((c) => c.group === g.id);
    const data = [['ID', 'Company', 'Role', ...cols.map((c) => c.label)]];
    rows.forEach((r) => data.push([r.id, cell(r.company), cell(r.role), ...cols.map((c) => cell(r.fields && r.fields[c.key]))]));
    return { title: titles[i], data };
  });
  const rowMeta = {};
  rows.forEach((r) => {
    rowMeta[r.id] = { createdAt: r.createdAt || 0, starred: !!r.starred, hidden: !!r.hidden, rowHeight: r.rowHeight || 0 };
  });
  const meta = {
    v: 1,
    groups: state.groups.map((g, i) => ({ id: g.id, name: g.name, color: g.color, sheet: titles[i] })),
    columns: state.columns,
    rows: rowMeta,
    fixedColWidths: state.fixedColWidths,
  };
  const json = JSON.stringify(meta);
  const metaData = [['Tamiza backup data. Please do not edit this sheet.']];
  for (let i = 0; i < json.length; i += META_CHUNK) metaData.push([json.slice(i, i + META_CHUNK)]);
  sheets.push({ title: META_SHEET, data: metaData });

  let hash = 5381;
  const text = JSON.stringify(sheets);
  for (let i = 0; i < text.length; i++) hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0;
  return { sheets, hash: String(hash) };
}

/* ---------------- talking to Sheets / Drive ---------------- */

async function findBackupSheet() {
  const q = "name = '" + FILE_TITLE + "' and mimeType = 'application/vnd.google-apps.spreadsheet' and trashed = false";
  const res = await api(DRIVE + '?q=' + encodeURIComponent(q) + '&orderBy=modifiedTime%20desc&pageSize=1&fields=files(id)');
  return res && res.files && res.files[0] ? res.files[0].id : '';
}

async function listSheets(id) {
  const res = await api(SHEETS + '/' + id + '?fields=sheets.properties(sheetId,title)');
  return (res.sheets || []).map((s) => s.properties);
}

async function writeSnapshot(id, snap) {
  // 1. Make the set of worksheets match the tabs.
  let existing = await listSheets(id);
  const wanted = snap.sheets.map((s) => s.title);
  const structure = [];
  wanted.forEach((t) => {
    if (!existing.some((e) => e.title === t)) structure.push({ addSheet: { properties: { title: t } } });
  });
  existing.forEach((e) => {
    if (!wanted.includes(e.title)) structure.push({ deleteSheet: { sheetId: e.sheetId } });
  });
  if (structure.length) {
    await post(SHEETS + '/' + id + ':batchUpdate', { requests: structure });
    existing = await listSheets(id);
  }

  // 2. Size every worksheet to its data (a write outside the grid is
  //    refused), freeze and bold the header row of the readable ones.
  const idOf = (t) => existing.find((e) => e.title === t).sheetId;
  const format = [];
  snap.sheets.forEach((s, position) => {
    const sheetId = idOf(s.title);
    format.push({ updateSheetProperties: { properties: { sheetId, index: position }, fields: 'index' } }); // tabs in order, "_tamiza" last
    const width = Math.max(2, ...s.data.map((r) => r.length));
    format.push({
      updateSheetProperties: {
        properties: { sheetId, gridProperties: { rowCount: Math.max(s.data.length + 50, 100), columnCount: Math.max(width, 2), frozenRowCount: s.title === META_SHEET ? 0 : 1 } },
        fields: 'gridProperties(rowCount,columnCount,frozenRowCount)',
      },
    });
    if (s.title !== META_SHEET) {
      format.push({
        repeatCell: {
          range: { sheetId, startRowIndex: 0, endRowIndex: 1 },
          cell: { userEnteredFormat: { textFormat: { bold: true } } },
          fields: 'userEnteredFormat.textFormat.bold',
        },
      });
    }
  });
  await post(SHEETS + '/' + id + ':batchUpdate', { requests: format });

  // 3. Replace the contents. RAW keeps text exactly as typed (no formulas).
  await post(SHEETS + '/' + id + '/values:batchClear', { ranges: wanted.map(quote) });
  await post(SHEETS + '/' + id + '/values:batchUpdate', {
    valueInputOption: 'RAW',
    data: snap.sheets.map((s) => ({ range: quote(s.title) + '!A1', majorDimension: 'ROWS', values: s.data })),
  });
}

/* ---------------- the status chip ---------------- */

let running = false;
let autoTimer = null;
let chipState = 'ok';
let chipDetail = '';

function hhmm(ms) {
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function isConfigured() {
  return !!lsGet(LS_SHEET);
}

function renderChip() {
  const chip = el('backupChip');
  chip.hidden = !isConfigured();
  chip.className = 'backupChip ' + chipState;
  const at = Number(lsGet(LS_AT));
  const labels = {
    ok: at ? 'Backed up ' + hhmm(at) : 'Backed up',
    busy: 'Backing up…',
    dirty: 'Changes not backed up yet - click to back up',
    paused: 'Backup paused - click to reconnect',
    error: 'Backup failed - click to retry',
  };
  chip.textContent = labels[chipState];
  chip.title = chipDetail || 'Cloud backup of the table (Google Sheets)';
  const link = el('backupOpenLink');
  if (isConfigured()) {
    link.href = 'https://docs.google.com/spreadsheets/d/' + lsGet(LS_SHEET);
    link.style.display = '';
  } else {
    link.style.display = 'none';
  }
}

function setChip(next, detail) {
  chipState = next;
  chipDetail = detail || '';
  renderChip();
}

function showMsg(text) {
  el('backupMsg').textContent = text || '';
}

/* ---------------- back up / restore ---------------- */

async function backup({ interactive, auto }) {
  if (running) return;
  running = true;
  clearTimeout(autoTimer);
  const wasConfigured = isConfigured();
  if (wasConfigured) setChip('busy');
  showMsg('');
  try {
    await ensureToken(interactive);
    const snap = buildSnapshot();
    let id = lsGet(LS_SHEET);
    if (!id) {
      const found = await findBackupSheet();
      if (found) {
        const ok = await askConfirm(
          'Replace the existing backup?',
          'Your Google Drive already has a "' + FILE_TITLE + '" sheet. Backing up now replaces it with the table in this browser.',
          'To bring the table from that sheet into this browser instead, cancel and use Restore from backup.',
          'Replace backup'
        );
        if (!ok) {
          renderChip();
          return;
        }
        id = found;
      } else {
        const created = await post(SHEETS, { properties: { title: FILE_TITLE }, sheets: [{ properties: { title: META_SHEET } }] });
        id = created.spreadsheetId;
      }
    }
    if (auto && snap.hash === lsGet(LS_HASH)) {
      setChip('ok');
      return;
    }
    await writeSnapshot(id, snap);
    lsSet(LS_SHEET, id);
    lsSet(LS_AT, String(Date.now()));
    lsSet(LS_HASH, snap.hash);
    setChip('ok');
    if (!auto) showMsg('Backed up ' + state.rows.length + ' opportunities.');
  } catch (err) {
    if (err instanceof NeedsSignIn) {
      setChip(wasConfigured ? 'paused' : 'ok');
      showMsg(interactive ? 'Google sign-in is needed.' : '');
    } else {
      setChip('error', fmtErr(err));
      showMsg(err && err.message ? err.message : fmtErr(err));
    }
  } finally {
    running = false;
    renderChip();
  }
}

// Reads the sheet back into the table. Structure comes from the "_tamiza"
// worksheet, cell values from the readable worksheets (so edits made there
// are kept). Resume, postings and tailored versions are not touched: rows
// that still exist keep theirs.
async function restore() {
  if (running) return;
  running = true;
  showMsg('');
  try {
    await ensureToken(true);
    let id = lsGet(LS_SHEET) || (await findBackupSheet());
    if (!id) {
      showMsg('No "' + FILE_TITLE + '" sheet was found in your Google Drive. Back up first.');
      return;
    }
    const ok = await askConfirm(
      'Restore from backup?',
      'This replaces the table in this browser with the copy in your Google Drive. Opportunities, tabs and columns that are not in the backup are removed.',
      "Job postings and tailored resumes are kept for opportunities that are in the backup. This can't be undone.",
      'Restore'
    );
    if (!ok) return;

    const metaRes = await api(SHEETS + '/' + id + '/values/' + encodeURIComponent(quote(META_SHEET)) + '!A2:A');
    const json = ((metaRes && metaRes.values) || []).map((r) => r[0] || '').join('');
    let meta;
    try {
      meta = JSON.parse(json);
    } catch {
      throw new Error('The backup sheet is missing its "' + META_SHEET + '" data, so it can\'t be restored.');
    }
    if (!meta || meta.v !== 1 || !Array.isArray(meta.groups) || !Array.isArray(meta.columns)) {
      throw new Error('The backup was made by a different version and can\'t be read.');
    }

    const query = meta.groups.map((g) => 'ranges=' + encodeURIComponent(quote(g.sheet))).join('&');
    const data = meta.groups.length ? await api(SHEETS + '/' + id + '/values:batchGet?' + query) : { valueRanges: [] };
    const rowsById = new Map();
    const newRows = [];

    meta.groups.forEach((g, gi) => {
      const values = (data.valueRanges[gi] && data.valueRanges[gi].values) || [];
      const header = (values[0] || []).map((x) => String(x == null ? '' : x));
      const iId = header[0] === 'ID' ? 0 : -1; // the ID column is always first
      const used = new Set(iId === -1 ? [] : [iId]);
      const find = (label) => {
        const idx = header.findIndex((x, i) => x === label && !used.has(i));
        if (idx !== -1) used.add(idx);
        return idx;
      };
      const iCompany = find('Company');
      const iRole = find('Role');
      const colIdx = meta.columns.filter((c) => c.group === g.id).map((c) => ({ key: c.key, idx: find(c.label) }));
      for (let r = 1; r < values.length; r++) {
        const line = values[r] || [];
        const at = (i) => (i === -1 || line[i] == null ? '' : String(line[i]));
        const rowId = at(iId).trim();
        let row = rowId ? rowsById.get(rowId) : null;
        if (!row) {
          const fields = {};
          const company = at(iCompany);
          const role = at(iRole);
          if (!rowId && !company && !role && colIdx.every((c) => !at(c.idx))) continue; // a blank line
          row = { id: rowId || newId('r'), company, role, fields };
          if (rowId) rowsById.set(rowId, row);
          else newRows.push(row);
        }
        if (!row.company) row.company = at(iCompany);
        if (!row.role) row.role = at(iRole);
        colIdx.forEach((c) => {
          const v = at(c.idx);
          if (v) row.fields[c.key] = v;
        });
      }
    });

    const oldById = new Map(state.rows.map((r) => [r.id, r]));
    const rows = [];
    rowsById.forEach((row, rid) => {
      const m = (meta.rows && meta.rows[rid]) || {};
      const old = oldById.get(rid) || {};
      const out = { ...row, createdAt: m.createdAt || Date.now(), hidden: !!m.hidden, starred: !!m.starred };
      if (m.rowHeight) out.rowHeight = m.rowHeight;
      if (old.posting) out.posting = old.posting;
      if (old.tailoring) out.tailoring = old.tailoring;
      rows.push(out);
    });
    // Lines added by hand in the sheet (no ID): new opportunities, on top.
    const oldest = rows.reduce((m, r) => Math.min(m, r.createdAt), Date.now());
    newRows.forEach((row, i) => rows.push({ ...row, createdAt: oldest - 1 - i, hidden: false, starred: false }));

    const groups = meta.groups.map((g) => ({ id: g.id, name: g.name, color: g.color }));
    saveGroups(groups);
    saveColumns(meta.columns);
    if (meta.fixedColWidths) saveFixedColWidths({ ...getFixedColWidths(), ...meta.fixedColWidths });
    await clearRows();
    await putAllRows(rows);
    state.groups = groups;
    state.columns = meta.columns;
    state.rows = rows;
    state.fixedColWidths = getFixedColWidths();
    state.activeGroup = groups[0] ? groups[0].id : '';
    setActiveGroup(state.activeGroup);
    renderAll();

    lsSet(LS_SHEET, id);
    lsSet(LS_AT, String(Date.now()));
    lsSet(LS_HASH, buildSnapshot().hash);
    setChip('ok');
    showMsg('Restored ' + rows.length + ' opportunities across ' + groups.length + ' tab' + (groups.length === 1 ? '' : 's') + '.');
  } catch (err) {
    if (err instanceof NeedsSignIn) showMsg('Google sign-in is needed.');
    else showMsg(err && err.message ? err.message : fmtErr(err));
  } finally {
    running = false;
    renderChip();
  }
}

/* ---------------- automatic backup ---------------- */

function onTableChanged() {
  if (!isConfigured()) return;
  const snap = buildSnapshot();
  if (snap.hash === lsGet(LS_HASH)) {
    if (chipState === 'dirty') setChip('ok');
    return;
  }
  if (chipState === 'ok') setChip('dirty');
  if (lsGet(LS_AUTO) !== '1') return;
  clearTimeout(autoTimer);
  autoTimer = setTimeout(() => backup({ interactive: false, auto: true }), AUTO_DELAY_MS);
}

/* ---------------- wiring ---------------- */

export function initBackup() {
  const clientInput = el('backupClientId');
  clientInput.value = lsGet(LS_CLIENT);
  clientInput.addEventListener('change', () => lsSet(LS_CLIENT, clientInput.value.trim()));
  const auto = el('backupAuto');
  auto.checked = lsGet(LS_AUTO) === '1';
  auto.addEventListener('change', () => {
    lsSet(LS_AUTO, auto.checked ? '1' : '0');
    onTableChanged();
  });
  el('backupNowBtn').addEventListener('click', () => {
    lsSet(LS_CLIENT, clientInput.value.trim());
    backup({ interactive: true, auto: false });
  });
  el('backupRestoreBtn').addEventListener('click', () => {
    lsSet(LS_CLIENT, clientInput.value.trim());
    restore();
  });
  el('backupChip').addEventListener('click', () => backup({ interactive: true, auto: false }));
  window.addEventListener('tamiza:changed', onTableChanged);

  // On start-up: is anything newer than the last backup?
  chipState = isConfigured() && buildSnapshot().hash !== lsGet(LS_HASH) ? 'dirty' : 'ok';
  renderChip();
}