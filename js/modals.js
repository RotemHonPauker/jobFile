// Modal wiring: new-chat (with a row picker), editing a chat's linked rows,
// delete confirmation, and the one-time Gemini API key setup gate (same
// blocking-screen pattern Fraza uses for its Supabase/Gemini keys).
// Adding an opportunity itself has no modal of its own - it happens by
// typing straight into the table's own draft row (see DRAFT_ROW_ID in
// table.js and createRowFromDraft in app.js).

import { h, rowLabel } from './utils.js';
import { testApiKey } from './gemini.js';
import { setApiKey } from './storage.js';

/* ---------------- row picker (shared by new-chat and edit-links) ---------------- */
function buildRowPicker(containerEl, rows, selectedIds) {
  containerEl.innerHTML = '';
  if (rows.length === 0) {
    containerEl.appendChild(h('div', { class: 'rowPickerEmpty', text: 'No opportunities yet.' }));
    return;
  }
  rows.forEach((row) => {
    const item = h('div', { class: 'rowPickerItem' });
    const cb = h('input', { type: 'checkbox' });
    cb.id = 'rowpick_' + row.id;
    cb.checked = selectedIds.includes(row.id);
    cb.dataset.rowId = row.id;
    item.appendChild(cb);
    const label = h('label', { for: cb.id, text: rowLabel(row) });
    item.appendChild(label);
    containerEl.appendChild(item);
  });
}

function readSelectedRowIds(containerEl) {
  return [...containerEl.querySelectorAll('input[type=checkbox]:checked')].map((cb) => cb.dataset.rowId);
}

/* ---------------- new chat ---------------- */
export function openNewChatModal(rows) {
  document.getElementById('newChatTitle').value = '';
  buildRowPicker(document.getElementById('newChatRowPicker'), rows, []);
  document.getElementById('newChatModal').classList.add('open');
  setTimeout(() => document.getElementById('newChatTitle').focus(), 30);
}

export function initNewChatModal(getRows, onConfirm) {
  document.getElementById('newChatBtn').addEventListener('click', () => openNewChatModal(getRows()));
  document.getElementById('newChatCancel').addEventListener('click', () => {
    document.getElementById('newChatModal').classList.remove('open');
  });
  document.getElementById('newChatConfirm').addEventListener('click', () => {
    const title = document.getElementById('newChatTitle').value.trim();
    const rowIds = readSelectedRowIds(document.getElementById('newChatRowPicker'));
    document.getElementById('newChatModal').classList.remove('open');
    onConfirm(title, rowIds);
  });
}

/* ---------------- edit linked rows for an existing chat ---------------- */
let editLinksChatId = null;
export function openEditLinksModal(chat, rows) {
  editLinksChatId = chat.id;
  buildRowPicker(document.getElementById('editLinksRowPicker'), rows, chat.linkedRowIds || []);
  document.getElementById('editLinksModal').classList.add('open');
}

export function initEditLinksModal(onConfirm) {
  document.getElementById('editLinksCancel').addEventListener('click', () => {
    document.getElementById('editLinksModal').classList.remove('open');
  });
  document.getElementById('editLinksConfirm').addEventListener('click', () => {
    const rowIds = readSelectedRowIds(document.getElementById('editLinksRowPicker'));
    document.getElementById('editLinksModal').classList.remove('open');
    if (editLinksChatId) onConfirm(editLinksChatId, rowIds);
    editLinksChatId = null;
  });
}

/* ---------------- generic confirm ---------------- */
let confirmResolve = null;
export function askConfirm(title, text, sub, okLabel) {
  document.getElementById('confirmTitle').textContent = title;
  document.getElementById('confirmText').textContent = text;
  document.getElementById('confirmSub').textContent = sub || '';
  document.getElementById('confirmOk').textContent = okLabel || 'Delete';
  document.getElementById('confirmModal').classList.add('open');
  return new Promise((res) => {
    confirmResolve = res;
  });
}

export function initConfirmModal() {
  document.getElementById('confirmCancel').addEventListener('click', () => {
    document.getElementById('confirmModal').classList.remove('open');
    if (confirmResolve) confirmResolve(false);
  });
  document.getElementById('confirmOk').addEventListener('click', () => {
    document.getElementById('confirmModal').classList.remove('open');
    if (confirmResolve) confirmResolve(true);
  });
}

/* ---------------- API key setup gate ---------------- */
// Shown once, blocking, until a working key is saved. Also reachable later
// from the settings modal to change the key.
export function openApiKeyModal({ allowCancel }) {
  const overlay = document.getElementById('apiKeyModal');
  const err = document.getElementById('apiKeyErr');
  err.textContent = '';
  document.getElementById('apiKeyInput').value = '';
  document.getElementById('apiKeyCancel').style.display = allowCancel ? 'inline-flex' : 'none';
  overlay.classList.add('open');
  setTimeout(() => document.getElementById('apiKeyInput').focus(), 30);
}

export function initApiKeyModal(onSaved) {
  const overlay = document.getElementById('apiKeyModal');
  const input = document.getElementById('apiKeyInput');
  const err = document.getElementById('apiKeyErr');
  const saveBtn = document.getElementById('apiKeySave');
  const cancelBtn = document.getElementById('apiKeyCancel');

  cancelBtn.addEventListener('click', () => overlay.classList.remove('open'));

  saveBtn.addEventListener('click', async () => {
    const key = input.value.trim();
    if (!key) {
      err.textContent = 'Please enter a key.';
      return;
    }
    saveBtn.disabled = true;
    err.textContent = 'Checking that the key works…';
    try {
      await testApiKey(key);
      setApiKey(key);
      err.textContent = '';
      overlay.classList.remove('open');
      onSaved(key);
    } catch {
      err.textContent = "That key didn't work. Double-check you copied it correctly from Google AI Studio and try again.";
    } finally {
      saveBtn.disabled = false;
    }
  });
}