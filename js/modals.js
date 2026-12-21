// Modal wiring: delete confirmation, and the one-time Gemini API key setup gate (same blocking-screen pattern
// Fraza uses for its Supabase/Gemini keys).
// Adding an opportunity itself has no modal of its own - it happens by
// typing straight into the table's own draft row (see DRAFT_ROW_ID in
// table.js and createRowFromDraft in rowsAndColumns.js). Starting a chat, and choosing
// which rows it's about, has no modal either - it's the table's checkboxes
// (see toggleChatSelect and startNewChat in chat.js).

import { testApiKey } from './gemini.js';
import { setApiKey } from './storage.js';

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