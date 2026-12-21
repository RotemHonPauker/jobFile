// The review/approve screen shown after "Update table from this chat".
// Nothing from the chat is ever written to the table except through here:
// the caller computes a proposal (changed existing-column values, plus
// optional new-column suggestions), this module renders it as editable
// fields, and only Apply turns what's on screen - possibly edited by the
// user - into actual writes. Cancel discards everything.

import { h } from './utils.js';
import { MAX_COLUMNS_PER_GROUP } from './storage.js';

let currentHandlers = null;

// proposal: { rows: [{ rowId, rowLabel, changedFields: [{key,label,current,proposed}],
//                       suggestions: [{id,suggestedLabel,newValue,existingKey,existingLabel,existingMerged}] }] }
export function openReviewModal(proposal, columns, groups, activeGroupId, handlers) {
  currentHandlers = handlers;
  const body = document.getElementById('reviewBody');
  body.innerHTML = '';
  document.getElementById('reviewWarn').textContent = '';

  let anyContent = false;

  proposal.rows.forEach((rowProposal) => {
    if (rowProposal.changedFields.length === 0 && rowProposal.suggestions.length === 0) return;
    anyContent = true;

    const card = h('div', { class: 'reviewRowCard' });
    card.appendChild(h('h3', { class: 'reviewRowTitle', text: rowProposal.rowLabel }));

    rowProposal.changedFields.forEach((f) => {
      const field = h('div', { class: 'reviewField' });
      const label = h('label', { text: f.label });
      // Show which tab this column lives in, so it's clear where the value
      // will be written.
      const col = columns.find((c) => c.key === f.key);
      const grp = col && groups.find((g) => g.id === col.group);
      if (grp) {
        const tag = h('span', { class: 'reviewTabTag' });
        const dot = h('span', { class: 'reviewTabDot' });
        dot.style.background = grp.color || 'var(--accent)';
        tag.appendChild(dot);
        tag.appendChild(document.createTextNode(grp.name));
        label.appendChild(tag);
      }
      field.appendChild(label);
      if (f.current) field.appendChild(h('div', { class: 'reviewWas', text: 'Was: ' + f.current }));
      const ta = h('textarea', { class: 'reviewValueInput', rows: '2' });
      ta.value = f.proposed;
      ta.dataset.row = rowProposal.rowId;
      ta.dataset.col = f.key;
      field.appendChild(ta);
      card.appendChild(field);
    });

    if (rowProposal.suggestions.length) {
      card.appendChild(h('div', { class: 'reviewSuggHead', text: 'New information — not in any current column' }));
      rowProposal.suggestions.forEach((s) => {
        card.appendChild(buildSuggestionBlock(rowProposal.rowId, s, columns, groups, activeGroupId));
      });
    }

    body.appendChild(card);
  });

  if (!anyContent) {
    body.appendChild(h('div', { class: 'confirmSub', text: 'Nothing new to review — the conversation so far matches what the table already has.' }));
  }

  revalidate(columns, groups);
  document.getElementById('reviewUpdateModal').classList.add('open');
}

function buildSuggestionBlock(rowId, s, columns, groups, activeGroupId) {
  const block = h('div', { class: 'reviewSuggestion' });
  block.dataset.row = rowId;
  block.dataset.sugg = s.id;
  const radioName = 'sugg_' + s.id;

  block.appendChild(h('div', { class: 'suggTopic' }, ['New info: ', h('strong', { text: s.suggestedLabel })]));

  /* ---- option: new column ---- */
  const newRadio = h('input', { type: 'radio', name: radioName, value: 'new' });
  const newLabelEl = h('label', { class: 'suggOption' }, [newRadio, ' Add as a new column']);
  block.appendChild(newLabelEl);
  const newFields = h('div', { class: 'suggSub' });
  const labelInput = h('input', { type: 'text', class: 'suggLabelInput' });
  labelInput.value = s.suggestedLabel;
  const groupSelect = h('select', { class: 'suggGroupSelect' });
  groups.forEach((g) => {
    const opt = h('option', { value: g.id, text: g.name });
    if (g.id === activeGroupId) opt.selected = true;
    groupSelect.appendChild(opt);
  });
  const newValueInput = h('textarea', { class: 'suggNewValue', rows: '2' });
  newValueInput.value = s.newValue;
  newFields.appendChild(labelInput);
  newFields.appendChild(groupSelect);
  newFields.appendChild(newValueInput);
  const newWarn = h('div', { class: 'errText suggWarn' });
  newFields.appendChild(newWarn);
  newFields.style.display = 'none';
  block.appendChild(newFields);

  /* ---- option: existing column ---- */
  const existRadio = h('input', { type: 'radio', name: radioName, value: 'existing' });
  const existLabelEl = h('label', { class: 'suggOption' }, [existRadio, ' Add to an existing column']);
  if (columns.length === 0) existRadio.disabled = true;
  block.appendChild(existLabelEl);
  const existFields = h('div', { class: 'suggSub' });
  const existSelect = h('select', { class: 'suggExistingSelect' });
  columns.forEach((c) => {
    const opt = h('option', { value: c.key, text: c.label });
    if (c.key === s.existingKey) opt.selected = true;
    existSelect.appendChild(opt);
  });
  const existValueInput = h('textarea', { class: 'suggExistingValue', rows: '2' });
  existValueInput.value = s.existingMerged;
  existFields.appendChild(existSelect);
  existFields.appendChild(existValueInput);
  existFields.style.display = 'none';
  block.appendChild(existFields);

  /* ---- option: skip ---- */
  const skipRadio = h('input', { type: 'radio', name: radioName, value: 'skip' });
  block.appendChild(h('label', { class: 'suggOption' }, [skipRadio, " Don't add this"]));

  [newRadio, existRadio, skipRadio].forEach((r) => {
    r.addEventListener('change', () => {
      newFields.style.display = newRadio.checked ? 'block' : 'none';
      existFields.style.display = existRadio.checked ? 'block' : 'none';
      revalidate(currentColumns, currentGroups);
    });
  });
  groupSelect.addEventListener('change', () => revalidate(currentColumns, currentGroups));
  labelInput.addEventListener('input', () => revalidate(currentColumns, currentGroups));

  return block;
}

// Stashed so option-change listeners (created once, at build time) can
// re-validate without needing the caller to pass columns/groups again.
let currentColumns = [];
let currentGroups = [];

function revalidate(columns, groups) {
  currentColumns = columns;
  currentGroups = groups;

  const existingCountByGroup = {};
  groups.forEach((g) => (existingCountByGroup[g.id] = columns.filter((c) => c.group === g.id).length));

  // Collect every suggestion block currently set to "new", dedupe by
  // normalized label (several rows can suggest "the same" new column; that
  // becomes one shared column), each contributing to its chosen group's count.
  const pendingByLabel = new Map(); // normalizedLabel -> groupId (first one wins)
  const newBlocks = [];
  document.querySelectorAll('.reviewSuggestion').forEach((block) => {
    const radio = block.querySelector('input[value="new"]');
    if (radio && radio.checked) {
      const label = block.querySelector('.suggLabelInput').value.trim().toLowerCase();
      const groupId = block.querySelector('.suggGroupSelect').value;
      if (label && !pendingByLabel.has(label)) pendingByLabel.set(label, groupId);
      newBlocks.push(block);
    }
  });

  const pendingCountByGroup = {};
  pendingByLabel.forEach((groupId) => {
    pendingCountByGroup[groupId] = (pendingCountByGroup[groupId] || 0) + 1;
  });

  const overflowingGroups = new Set();
  groups.forEach((g) => {
    const total = (existingCountByGroup[g.id] || 0) + (pendingCountByGroup[g.id] || 0);
    if (total > MAX_COLUMNS_PER_GROUP) overflowingGroups.add(g.id);
  });

  let blocked = false;
  newBlocks.forEach((block) => {
    const groupSelect = block.querySelector('.suggGroupSelect');
    const warnEl = block.querySelector('.suggWarn');
    if (overflowingGroups.has(groupSelect.value)) {
      warnEl.textContent = 'That tab is already full (7/7) — pick another tab, or switch this to "existing column" / "skip".';
      blocked = true;
    } else {
      warnEl.textContent = '';
    }
  });

  const globalWarn = document.getElementById('reviewWarn');
  const applyBtn = document.getElementById('reviewApply');
  if (blocked) {
    globalWarn.textContent = 'Resolve the full-tab warning(s) above before applying.';
    applyBtn.disabled = true;
  } else {
    globalWarn.textContent = '';
    applyBtn.disabled = false;
  }
}

function collectResult() {
  const fieldWrites = [];
  document.querySelectorAll('.reviewValueInput').forEach((ta) => {
    fieldWrites.push({ rowId: ta.dataset.row, colKey: ta.dataset.col, value: ta.value });
  });

  // newColumnsByLabel: normalizedLabel -> { label, group, writes: [{rowId, value}] }
  const newColumnsByLabel = new Map();
  document.querySelectorAll('.reviewSuggestion').forEach((block) => {
    const rowId = block.dataset.row;
    const checked = block.querySelector('input[name="sugg_' + block.dataset.sugg + '"]:checked');
    if (!checked) return;
    if (checked.value === 'existing') {
      const colKey = block.querySelector('.suggExistingSelect').value;
      const value = block.querySelector('.suggExistingValue').value;
      fieldWrites.push({ rowId, colKey, value });
    } else if (checked.value === 'new') {
      const label = block.querySelector('.suggLabelInput').value.trim();
      const group = block.querySelector('.suggGroupSelect').value;
      const value = block.querySelector('.suggNewValue').value;
      if (!label) return;
      const norm = label.toLowerCase();
      if (!newColumnsByLabel.has(norm)) newColumnsByLabel.set(norm, { label, group, writes: [] });
      newColumnsByLabel.get(norm).writes.push({ rowId, value });
    }
    // 'skip' (or nothing selected): no write at all.
  });

  return { fieldWrites, newColumns: Array.from(newColumnsByLabel.values()) };
}

export function initReviewModal() {
  document.getElementById('reviewCancel').addEventListener('click', () => {
    document.getElementById('reviewUpdateModal').classList.remove('open');
    if (currentHandlers && currentHandlers.onCancel) currentHandlers.onCancel();
  });
  document.getElementById('reviewApply').addEventListener('click', () => {
    const result = collectResult();
    document.getElementById('reviewUpdateModal').classList.remove('open');
    if (currentHandlers && currentHandlers.onApply) currentHandlers.onApply(result);
  });
}