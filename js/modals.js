// Modal wiring: delete confirmation, and the Gemini API key window.
// Adding an opportunity itself has no modal of its own - it happens by
// typing straight into the table's own draft row (see DRAFT_ROW_ID in
// table.js and createRowFromDraft in rowsAndColumns.js).

import { testApiKey } from './gemini.js';
import { setApiKey } from './storage.js';
import { state } from './state.js';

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

/* ---------------- Gemini API key (optional) ---------------- */
// The key is optional: nothing asks for it up front. A feature that needs
// Gemini calls requireApiKey(), which opens this window with the feature's
// name; Settings opens it to change the key. Always cancellable.
let onKeySaved = () => {};

// "stepsOnly" is the how-to opened from Settings: just the instructions.
// Otherwise it is the window a feature opens when it needs a key: what is
// missing, the steps, and a field to paste the key into.
export function openApiKeyModal({ reason, stepsOnly } = {}) {
  const overlay = document.getElementById('apiKeyModal');
  const why = document.getElementById('apiKeyReason');
  document.getElementById('apiKeyErr').textContent = '';
  why.textContent = reason || '';
  why.hidden = !reason || !!stepsOnly;
  document.getElementById('apiKeyTitle').textContent = stepsOnly ? 'How to get a Gemini key' : 'Connect to Gemini';
  document.getElementById('apiKeyIntro').hidden = !!stepsOnly;
  document.getElementById('apiKeyStepsTitle').hidden = !!stepsOnly;
  document.getElementById('apiKeyPasteBlock').hidden = !!stepsOnly;
  document.getElementById('apiKeySave').hidden = !!stepsOnly;
  document.getElementById('apiKeyCancel').textContent = stepsOnly ? 'Close' : 'Not now';
  document.getElementById('apiKeyPasteStep').textContent = stepsOnly
    ? 'Paste it in the Gemini API key field in Connections.'
    : 'Paste it below.';
  document.getElementById('apiKeyInput').value = '';
  overlay.classList.add('open');
  if (!stepsOnly) setTimeout(() => document.getElementById('apiKeyInput').focus(), 30);
}

// True when a key is saved. Otherwise explains what needs it, with the
// steps to get one, and returns false so the caller stops.
export function requireApiKey(feature) {
  if (state.apiKey) return true;
  openApiKeyModal({ reason: feature + ' needs a Gemini API key, so it cannot run yet.' });
  return false;
}

// Tests the key with a tiny request and saves it. Throws when it does not work.
export async function saveApiKey(key) {
  await testApiKey(key);
  setApiKey(key);
  onKeySaved(key);
}

export const BAD_KEY_MESSAGE = "That key didn't work. Double-check you copied it correctly from Google AI Studio and try again.";

export function initApiKeyModal(onSaved) {
  onKeySaved = onSaved;
  const overlay = document.getElementById('apiKeyModal');
  const input = document.getElementById('apiKeyInput');
  const err = document.getElementById('apiKeyErr');
  const saveBtn = document.getElementById('apiKeySave');
  document.getElementById('apiKeyCancel').addEventListener('click', () => overlay.classList.remove('open'));

  saveBtn.addEventListener('click', async () => {
    const key = input.value.trim();
    if (!key) {
      err.textContent = 'Please enter a key.';
      return;
    }
    saveBtn.disabled = true;
    err.textContent = 'Checking that the key works…';
    try {
      await saveApiKey(key);
      err.textContent = '';
      overlay.classList.remove('open');
    } catch {
      err.textContent = BAD_KEY_MESSAGE;
    } finally {
      saveBtn.disabled = false;
    }
  });
}