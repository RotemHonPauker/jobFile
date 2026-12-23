// Auto-fill, all in one place:
//   1. the settings window - every column grouped by tab, each with a switch
//      and the guidelines Gemini follows for it (stored on the column itself:
//      autoFill, autoFillPrompt - see setColumnAutoFill in rowsAndColumns.js);
//   2. running it for one row and applying the answer;
//   3. the current-vs-suggested popup for a cell with a waiting suggestion.
//
// For one row, Gemini is asked once for every switched-on column, knowing only
// the company and the role. For each answer:
//   - the cell is empty      -> the value is written, and the cell gets a
//                               small dot (row.autoFilled) until it is touched;
//   - the cell has a value   -> the answer is kept aside as a suggestion
//                               (row.suggestions) for the person to accept or
//                               discard - nothing is overwritten;
//   - same as what is there  -> nothing happens.
// Both maps live on the row, so they survive a reload.

import { putRow } from './db.js';
import { requireApiKey } from './modals.js';
import { h, fmtErr, showToast } from './utils.js';
import { state } from './state.js';
import { generateText, searchJson } from './gemini.js';
import { buildColumnPromptRequest, buildAutoFillPrompt } from './prompts.js';
import { setColumnAutoFill } from './rowsAndColumns.js';
import { renderTableOnly } from './app.js';
import { languageName, columnLanguageName } from './languages.js';

/* ---------------- settings window ---------------- */

const SAVE_DELAY_MS = 300;

export function openAutoFillSettings() {
  renderList();
  document.getElementById('autoFillModal').classList.add('open');
}

export function initAutoFillSettings() {
  document.addEventListener('click', () => {
    document.querySelectorAll('.autoFillLangWrap.open').forEach((w) => w.classList.remove('open'));
  });
  document.getElementById('autoFillClose').addEventListener('click', () => {
    document.getElementById('autoFillModal').classList.remove('open');
  });
}

function currentColumn(key) {
  return state.columns.find((c) => c.key === key);
}

function renderList() {
  const list = document.getElementById('autoFillList');
  list.innerHTML = '';
  if (state.columns.length === 0) {
    list.appendChild(h('div', { class: 'autoFillEmpty', text: 'There are no columns yet. Add a column to the table first.' }));
    return;
  }
  state.groups.forEach((g) => {
    const cols = state.columns.filter((c) => c.group === g.id);
    if (cols.length === 0) return;
    const section = h('div', { class: 'autoFillGroup' });
    const title = h('div', { class: 'autoFillGroupTitle' });
    const dot = h('span', { class: 'autoFillGroupDot' });
    dot.style.background = g.color;
    title.appendChild(dot);
    title.appendChild(document.createTextNode(g.name));
    section.appendChild(title);
    cols.forEach((c) => section.appendChild(buildColumnItem(c, g)));
    list.appendChild(section);
  });
}

// One column = one row of the list: [switch + name] [start of the guidelines,
// click to open] [Create / Polish]. Opening the row (accordion) shows the
// full text in an editor underneath. Closed by default.
function buildColumnItem(col, group) {
  const item = h('div', { class: 'autoFillItem' });

  const head = h('label', { class: 'autoFillItemHead' });
  const check = h('input', { type: 'checkbox', class: 'autoFillCheck' });
  check.checked = !!col.autoFill;
  head.appendChild(check);
  head.appendChild(h('span', { class: 'autoFillItemName', text: col.label, title: col.label }));
  item.appendChild(head);

  // The start of the text on one line, cut with "..." - or a dim note when
  // there is nothing yet. Clicking it opens/closes the editor.
  const preview = h('button', { class: 'autoFillPreview', type: 'button', 'aria-expanded': 'false' });
  const previewText = h('span', { class: 'autoFillPreviewText' });
  const tags = h('span', { class: 'autoFillTags' });
  const chevron = h('span', { class: 'autoFillChevron', text: '\u25be' });
  preview.appendChild(previewText);
  preview.appendChild(tags);
  preview.appendChild(chevron);
  item.appendChild(preview);

  // The language the answer is written in, next to Create / Polish: Auto (the
  // language of the guidelines) or a short code from Settings > Languages.
  // Press it to pick. With a single chosen language there is nothing to
  // pick: it is shown, locked.
  const chosen = state.languages;
  let lang = chosen.includes(col.autoFillLang) ? col.autoFillLang : '';
  const langWrap = h('div', { class: 'autoFillLangWrap' });
  const langBtn = h('button', { class: 'btn btn-small autoFillLangBtn', type: 'button' });
  const langMenu = h('div', { class: 'autoFillLangMenu' });
  const langOptions = [];
  (chosen.length === 1 ? [] : [''].concat(chosen)).forEach((code) => {
    const o = h('button', { type: 'button', class: 'autoFillLangOpt', text: code || 'Auto', title: code ? languageName(code) : 'The language of the guidelines' });
    o.addEventListener('click', () => {
      lang = code;
      langWrap.classList.remove('open');
      sync();
      save();
    });
    langOptions.push([code, o]);
    langMenu.appendChild(o);
  });
  if (chosen.length === 1) langBtn.disabled = true;
  langBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    langWrap.classList.toggle('open');
  });
  langWrap.appendChild(langBtn);
  langWrap.appendChild(langMenu);
  item.appendChild(langWrap);

  const genBtn = h('button', { class: 'btn btn-small autoFillGenBtn', type: 'button' });
  item.appendChild(genBtn);

  const area = h('textarea', {
    class: 'autoFillPrompt',
    rows: '4',
    placeholder: 'Guidelines for filling this column - or press Create to have them written for you.',
  });
  area.value = col.autoFillPrompt || '';
  item.appendChild(area);

  // What this column works from (shown only when the row is open; the closed
  // row shows the chosen ones as small tags).
  const flagBox = h('div', { class: 'autoFillFlags' });
  const flagDefs = [
    ['usesPosting', 'Uses the job posting', 'posting'],
    ['usesResume', 'Uses my resume', 'resume'],
  ];
  const flagChecks = {};
  flagDefs.forEach(([name, label]) => {
    const lab = h('label', { class: 'autoFillFlag' });
    const cb = h('input', { type: 'checkbox' });
    cb.checked = !!col[name];
    lab.appendChild(cb);
    lab.appendChild(document.createTextNode(label));
    flagBox.appendChild(lab);
    flagChecks[name] = cb;
  });
  item.appendChild(flagBox);

  const msg = h('div', { class: 'autoFillItemMsg' });
  item.appendChild(msg);

  // Everything that depends on whether there is any text yet.
  function sync() {
    const text = area.value.trim();
    const has = text.length > 0;
    genBtn.textContent = has ? 'Polish' : 'Create';
    check.disabled = !has;
    if (!has) check.checked = false;
    previewText.textContent = has ? text.replace(/\s+/g, ' ') : 'No guidelines yet';
    item.classList.toggle('empty', !has);
    item.classList.toggle('on', check.checked);
    tags.innerHTML = '';
    flagDefs.forEach(([name, , tag]) => {
      if (flagChecks[name].checked) tags.appendChild(h('span', { class: 'autoFillTag', text: tag }));
    });
    const shown = chosen.length === 1 ? chosen[0] : lang;
    langBtn.textContent = shown || 'Auto';
    langBtn.title = shown ? languageName(shown) : 'Language: the language of the guidelines';
    langOptions.forEach(([code, o]) => o.classList.toggle('active', code === lang));
  }
  sync();

  preview.addEventListener('click', () => {
    const open = !item.classList.contains('open');
    item.classList.toggle('open', open);
    preview.setAttribute('aria-expanded', String(open));
    if (open) area.focus();
  });

  let timer = null;
  function save() {
    clearTimeout(timer);
    setColumnAutoFill(col.key, {
      prompt: area.value,
      enabled: check.checked,
      usesPosting: flagChecks.usesPosting.checked,
      usesResume: flagChecks.usesResume.checked,
      lang,
    });
  }

  area.addEventListener('input', () => {
    sync();
    clearTimeout(timer);
    timer = setTimeout(save, SAVE_DELAY_MS);
  });
  area.addEventListener('blur', save);
  check.addEventListener('change', () => {
    sync();
    save();
  });
  Object.values(flagChecks).forEach((cb) =>
    cb.addEventListener('change', () => {
      sync();
      save();
    })
  );

  genBtn.addEventListener('click', async () => {
    if (!requireApiKey('Writing a prompt')) return;
    const draft = area.value.trim();
    genBtn.disabled = true;
    msg.textContent = draft ? 'Polishing…' : 'Writing…';
    try {
      const text = await generateText(
        state.apiKey,
        buildColumnPromptRequest({ columnName: currentColumn(col.key)?.label || col.label, tabName: group.name, draft })
      );
      if (text) {
        area.value = text;
        sync();
        save();
        msg.textContent = '';
      } else {
        msg.textContent = 'Gemini returned nothing - try again.';
      }
    } catch (err) {
      msg.textContent = fmtErr(err);
    } finally {
      genBtn.disabled = false;
    }
  });

  return item;
}

/* ---------------- running auto-fill for a row ---------------- */

function findRow(rowId) {
  return state.rows.find((r) => r.id === rowId);
}

function dropEmpty(row, prop) {
  if (row[prop] && Object.keys(row[prop]).length === 0) delete row[prop];
}

// A manual edit (or accepting/discarding) settles whatever auto-fill left on
// that cell. Returns true when something was actually cleared.
export function clearAutoMarks(row, colKey) {
  let had = false;
  if (row.autoFilled && colKey in row.autoFilled) {
    delete row.autoFilled[colKey];
    dropEmpty(row, 'autoFilled');
    had = true;
  }
  if (row.suggestions && colKey in row.suggestions) {
    delete row.suggestions[colKey];
    dropEmpty(row, 'suggestions');
    had = true;
  }
  return had;
}

export async function runAutoFill(row) {
  if (state.autoFillRowId) return; // one run at a time (the buttons are disabled too)
  if (!requireApiKey('Auto-fill')) return;
  const company = (row.company || '').trim();
  const role = (row.role || '').trim();
  if (!company || !role) {
    showToast('Auto-fill needs both a company and a role in this row.');
    return;
  }
  const switchedOn = state.columns.filter((c) => c.autoFill && (c.autoFillPrompt || '').trim());
  if (switchedOn.length === 0) {
    showToast('No columns are switched on for auto-fill. Open the auto-fill settings (✨) to choose some.');
    return;
  }
  // A column that works from the job posting or the resume can only be filled
  // when that text exists; the others go ahead without it.
  const postingText = row.posting && row.posting.text ? row.posting.text.trim() : '';
  const resumeText = state.resume.text.trim();
  const skipped = [];
  const columns = [];
  for (const c of switchedOn) {
    const uses = [];
    if (c.usesPosting) uses.push('job posting');
    if (c.usesResume) uses.push('resume');
    const missing = [];
    if (c.usesPosting && !postingText) missing.push('a job posting');
    if (c.usesResume && !resumeText) missing.push('your resume');
    if (missing.length) skipped.push(c.label + ' (needs ' + missing.join(' and ') + ')');
    else columns.push({ key: c.key, label: c.label, prompt: c.autoFillPrompt, uses, language: columnLanguageName(c, state.languages) });
  }
  if (columns.length === 0) {
    showToast('Nothing to fill: ' + skipped.join(', ') + '.');
    return;
  }
  // The long texts go into the request only when a column in it needs them.
  const sendPosting = columns.some((c) => c.uses.includes('job posting')) ? postingText : '';
  const sendResume = columns.some((c) => c.uses.includes('resume')) ? resumeText : '';

  state.autoFillRowId = row.id;
  renderTableOnly();
  try {
    const answer = await searchJson(state.apiKey, buildAutoFillPrompt({ company, role, columns, posting: sendPosting, resume: sendResume }));
    const values = answer && typeof answer.values === 'object' && answer.values ? answer.values : null;
    if (!values) {
      showToast('Gemini\'s answer could not be read. Try again.');
      return;
    }
    // The row may have changed (or gone) while waiting.
    const live = findRow(row.id);
    if (!live) return;
    let filled = 0;
    let suggested = 0;
    for (const c of columns) {
      const col = state.columns.find((x) => x.key === c.key);
      if (!col) continue; // deleted meanwhile
      const next = typeof values[c.key] === 'string' ? values[c.key].trim() : '';
      if (!next) continue;
      const current = ((live.fields && live.fields[c.key]) || '').trim();
      if (!current) {
        live.fields = live.fields || {};
        live.fields[c.key] = next;
        live.autoFilled = { ...(live.autoFilled || {}), [c.key]: true };
        if (live.suggestions) delete live.suggestions[c.key];
        dropEmpty(live, 'suggestions');
        filled++;
      } else if (current !== next) {
        live.suggestions = { ...(live.suggestions || {}), [c.key]: next };
        suggested++;
      }
    }
    await putRow(live);
    const skippedNote = skipped.length ? 'Skipped: ' + skipped.join(', ') : '';
    if (!filled && !suggested) showToast(['Nothing new and reliable was found for this row.', skippedNote].filter(Boolean).join(' '), skipped.length ? 8000 : undefined);
    else showToast(['Filled ' + filled + ' cell' + (filled === 1 ? '' : 's'), suggested ? suggested + ' suggestion' + (suggested === 1 ? '' : 's') + ' waiting for your review' : '', skippedNote].filter(Boolean).join(' · '), skipped.length ? 8000 : undefined);
  } catch (err) {
    showToast(fmtErr(err));
  } finally {
    state.autoFillRowId = null;
    renderTableOnly();
  }
}

// Clicking an auto-filled cell counts as having looked at it - the dot goes.
export async function touchAutoFilled(rowId, colKey) {
  const row = findRow(rowId);
  if (!row || !row.autoFilled || !(colKey in row.autoFilled)) return;
  delete row.autoFilled[colKey];
  dropEmpty(row, 'autoFilled');
  await putRow(row);
}

export async function acceptSuggestion(rowId, colKey) {
  const row = findRow(rowId);
  if (!row || !row.suggestions || !(colKey in row.suggestions)) return;
  row.fields = row.fields || {};
  row.fields[colKey] = row.suggestions[colKey];
  clearAutoMarks(row, colKey); // accepted on purpose, so no dot either
  await putRow(row);
  renderTableOnly();
}

export async function discardSuggestion(rowId, colKey) {
  const row = findRow(rowId);
  if (!row || !row.suggestions) return;
  delete row.suggestions[colKey];
  dropEmpty(row, 'suggestions');
  await putRow(row);
  renderTableOnly();
}

export async function acceptAllSuggestions(rowId) {
  const row = findRow(rowId);
  if (!row || !row.suggestions) return;
  row.fields = row.fields || {};
  Object.keys(row.suggestions).forEach((k) => {
    if (state.columns.some((c) => c.key === k)) row.fields[k] = row.suggestions[k];
    if (row.autoFilled) delete row.autoFilled[k];
  });
  delete row.suggestions;
  dropEmpty(row, 'autoFilled');
  await putRow(row);
  renderTableOnly();
}

/* ---------------- suggestion popup ---------------- */

let outsideHandler = null;

export function closeSuggestionPopup() {
  const el = document.getElementById('suggestionPopup');
  el.style.display = 'none';
  el.innerHTML = '';
  if (outsideHandler) {
    document.removeEventListener('mousedown', outsideHandler, true);
    outsideHandler = null;
  }
}

// info: { rowId, colKey, current, suggestion, pendingInRow }
// onEdit: opens the normal cell editor prefilled with the suggestion.
export function openSuggestionPopup(anchorEl, info, handlers, onEdit) {
  const el = document.getElementById('suggestionPopup');
  el.innerHTML = '';

  const cols = h('div', { class: 'sugCols' });
  const mk = (title, text, cls) => {
    const col = h('div', { class: 'sugCol ' + cls });
    col.appendChild(h('div', { class: 'sugColTitle', text: title }));
    col.appendChild(h('div', { class: 'sugColText', text: text }));
    return col;
  };
  cols.appendChild(mk('Current', info.current, 'current'));
  cols.appendChild(mk('Suggested', info.suggestion, 'suggested'));
  el.appendChild(cols);

  const actions = h('div', { class: 'sugActions' });
  const btn = (label, cls, fn) => {
    const b = h('button', { class: 'btn btn-small ' + cls, type: 'button', text: label });
    b.addEventListener('click', () => {
      closeSuggestionPopup();
      fn();
    });
    return b;
  };
  actions.appendChild(btn('Accept', 'btn-primary', () => handlers.onAcceptSuggestion(info.rowId, info.colKey)));
  actions.appendChild(btn('Keep mine', '', () => handlers.onDiscardSuggestion(info.rowId, info.colKey)));
  actions.appendChild(btn('Edit', '', onEdit));
  if (info.pendingInRow > 1) {
    actions.appendChild(btn('Accept all (' + info.pendingInRow + ')', '', () => handlers.onAcceptAllSuggestions(info.rowId)));
  }
  el.appendChild(actions);

  el.style.display = 'block';
  const rect = anchorEl.getBoundingClientRect();
  const w = el.offsetWidth;
  const hgt = el.offsetHeight;
  let left = rect.left;
  let top = rect.bottom + 6;
  if (left + w > window.innerWidth - 10) left = Math.max(10, window.innerWidth - w - 10);
  if (top + hgt > window.innerHeight - 10) top = Math.max(10, rect.top - hgt - 6);
  el.style.left = left + 'px';
  el.style.top = top + 'px';

  // Closing it (click elsewhere) leaves the suggestion waiting.
  setTimeout(() => {
    outsideHandler = (e) => {
      if (!el.contains(e.target)) closeSuggestionPopup();
    };
    document.addEventListener('mousedown', outsideHandler, true);
  }, 0);
}