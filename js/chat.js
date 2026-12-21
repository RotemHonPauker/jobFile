// Chats: opening and closing the chat panel, sending messages to Gemini, the
// panel's drag-to-resize, and the "Update table" flow (build a proposal,
// review it, apply it). The chat UI itself is rendered by chatPanel.js.

import { putRow } from './db.js';
import { saveColumns, MAX_COLUMNS_PER_GROUP, savePanelWidth, MIN_PANEL_WIDTH, MAX_PANEL_WIDTH } from './storage.js';
import { chat as geminiChat, extractJson } from './gemini.js';
import { buildChatContextLine, buildTableUpdatePrompt } from './prompts.js';
import { newId, fmtErr, rowLabel } from './utils.js';
import { flashCellFor } from './table.js';
import { refreshPanelLinks, renderPanelsLayer, updatePendingBubble, showPanelToast } from './chatPanel.js';
import { openReviewModal } from './reviewModal.js';
import { askConfirm, openApiKeyModal } from './modals.js';
import { MAX_OPEN_PANELS, state, pendingStreams, rowsById } from './state.js';
import { renderTableOnly, renderAll } from './app.js';
import { columnCountIn } from './rowsAndColumns.js';

export function renderPanelsOnly() {
  const splitLayout = document.getElementById('splitLayout');
  splitLayout.classList.toggle('side-left', state.panelSide === 'left');
  splitLayout.classList.toggle('side-right', state.panelSide !== 'left');

  renderPanelsLayer(
    document.getElementById('panelsLayer'),
    state.panelSide,
    state.openChatIds,
    state.chats,
    rowsById(),
    panelHandlers
  );

  applyPanelWidth();
}

// Width of the chat-panel column - always reserved at the dragged width,
// whether or not a chat is currently open in it (see renderPanelsLayer's
// empty state), so the table's own width never shifts just from opening or
// closing a chat. Called after every panel render; dragging itself (see
// initPanelResize) updates the same element live, then persists the final
// width once the drag ends.
function applyPanelWidth() {
  document.getElementById('panelsLayer').style.width = state.panelWidth + 'px';
}

// The minimum width left for the table while dragging the panel wider -
// purely so the table never gets squeezed down to nothing.
const MIN_TABLE_WIDTH = 320;

export function initPanelResize() {
  const handle = document.getElementById('panelResizeHandle');
  const layer = document.getElementById('panelsLayer');
  const splitLayout = document.getElementById('splitLayout');
  let startX = 0;
  let startWidth = 0;
  let growsToRight = false;

  function onMove(e) {
    const delta = e.clientX - startX;
    // Dragging the handle toward the table should always grow the panel.
    // Which way that is on screen is decided when the drag starts
    // (growsToRight): it depends on where the panel really is, and the
    // table's LTR/RTL direction flips the layout independently of panelSide.
    const signedDelta = growsToRight ? delta : -delta;
    const splitWidth = splitLayout.getBoundingClientRect().width;
    const maxAllowed = Math.min(MAX_PANEL_WIDTH, splitWidth - MIN_TABLE_WIDTH);
    const newWidth = Math.min(maxAllowed, Math.max(MIN_PANEL_WIDTH, startWidth + signedDelta));
    layer.style.width = newWidth + 'px';
  }

  function onUp() {
    document.removeEventListener('mousemove', onMove);
    document.removeEventListener('mouseup', onUp);
    handle.classList.remove('dragging');
    const finalWidth = parseInt(layer.style.width, 10);
    if (finalWidth) {
      state.panelWidth = finalWidth;
      savePanelWidth(finalWidth);
    }
  }

  handle.addEventListener('mousedown', (e) => {
    e.preventDefault();
    startX = e.clientX;
    const layerBox = layer.getBoundingClientRect();
    startWidth = layerBox.width;
    // The panel sits to the left of the handle (so moving right grows it)
    // when its centre is left of the handle's centre.
    const handleBox = handle.getBoundingClientRect();
    growsToRight = layerBox.left + layerBox.width / 2 < handleBox.left + handleBox.width / 2;
    handle.classList.add('dragging');
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  });
}

// Not persisted anywhere - the checkbox itself already reflects the new
// state the instant the browser toggles it, so this only needs to keep
// state.selectedChatRowIds and the New chat button's label in sync. No
// table re-render here, on purpose: a full re-render would be wasted work
// for every single click, and would also undo the very checkbox toggle the
// browser just did on the person's behalf.
export function toggleChatSelect(rowId) {
  if (state.selectedChatRowIds.has(rowId)) state.selectedChatRowIds.delete(rowId);
  else state.selectedChatRowIds.add(rowId);
  syncOpenChatLinks();
  updateNewChatBadge();
}

// The table's checkboxes are the one place rows are linked to a chat: with a
// chat open they ARE its linked rows (checking adds a row, unchecking removes
// it); with none open they're what the next New chat will be about.
function syncOpenChatLinks() {
  const chat = state.chats.find((c) => c.id === state.openChatIds[0]);
  if (!chat) return;
  chat.linkedRowIds = state.rows.filter((r) => state.selectedChatRowIds.has(r.id)).map((r) => r.id);
  refreshPanelLinks(chat, rowsById(), panelHandlers);
}

// Patches the header button that table.js builds, in place - its title and
// count badge - without a full table re-render on every single checkbox
// click. table.js itself sets the same state from scratch on every full
// rebuild (see newChatSelectedCount in renderTable), so the two stay in
// sync whichever one last touched the button.
function updateNewChatBadge() {
  const btn = document.getElementById('newChatBtn');
  if (!btn) return;
  const n = state.selectedChatRowIds.size;
  btn.title =
    n > 0
      ? 'Start a chat linked to the ' + n + ' selected opportunit' + (n === 1 ? 'y' : 'ies')
      : 'Check opportunities in the table, then click to start a chat linked to them';
  let badge = btn.querySelector('.newChatBadge');
  if (n > 0) {
    if (!badge) {
      badge = document.createElement('span');
      badge.className = 'newChatBadge';
      btn.appendChild(badge);
    }
    badge.textContent = String(n);
  } else if (badge) {
    badge.remove();
  }
}

// No modal: click with nothing checked starts a brand-new, unlinked chat
// right away; click with opportunities checked (see .rowChatSelect in
// table.js) starts one linked to exactly those, then clears the selection.
// Wired as tableHandlers.onNewChat, since the button itself now lives
// inside the table's own header row (see table.js) and is rebuilt on every
// full render, rather than being a static element wired once at boot.
export function startNewChat() {
  // The boxes stay checked: they're the new chat's linked rows from here on.
  const rowIds = state.rows.filter((r) => state.selectedChatRowIds.has(r.id)).map((r) => r.id);
  createChat(null, rowIds);
}

/* ---------------- chats: in-memory only, never persisted ---------------- */
function createChat(title, linkedRowIds) {
  const chat = {
    id: newId('chat'),
    title: title || autoTitle(linkedRowIds),
    linkedRowIds: linkedRowIds || [],
    messages: [],
    _savedMessageCount: 0, // how many messages were already reflected in the table
    createdAt: Date.now(),
  };
  state.chats.push(chat);
  openPanel(chat.id);
}

function autoTitle(linkedRowIds) {
  const map = rowsById();
  const names = (linkedRowIds || []).map((id) => map[id]).filter(Boolean).map(rowLabel);
  if (names.length === 0) return 'New chat';
  if (names.length === 1) return names[0];
  return 'Comparing: ' + names.join(', ');
}

function discardChat(id) {
  state.chats = state.chats.filter((c) => c.id !== id);
  state.openChatIds = state.openChatIds.filter((x) => x !== id);
  renderAll();
}

/* ---------------- panels (open chats) ---------------- */
// Only one chat open at a time (MAX_OPEN_PANELS). Closing one (explicitly,
// or by making room for a new chat replacing it) discards it - unless it
// still has content that was never applied to the table, in which case we
// confirm first, same message either way.
async function closeChatById(id, { confirmIfUnsaved }) {
  const chat = state.chats.find((c) => c.id === id);
  const unsaved = chat && (chat.messages || []).length > (chat._savedMessageCount || 0);
  if (unsaved && confirmIfUnsaved) {
    const ok = await askConfirm(
      'Close this chat?',
      "This chat hasn't been added to the table yet.",
      "Its content will be lost - it isn't saved anywhere else.",
      'Close anyway'
    );
    if (!ok) return false;
  }
  discardChat(id);
  return true;
}

async function openPanel(id) {
  if (state.openChatIds.includes(id)) {
    renderAll();
    return;
  }
  if (state.openChatIds.length >= MAX_OPEN_PANELS) {
    const previousId = state.openChatIds[0];
    const madeRoom = await closeChatById(previousId, { confirmIfUnsaved: true });
    if (!madeRoom) {
      // Keeping the existing open chat - cancel opening this new one instead
      // of silently discarding either.
      state.chats = state.chats.filter((c) => c.id !== id);
      renderAll();
      return;
    }
  }
  state.openChatIds.push(id);
  renderAll();
}

/* ---------------- messaging ---------------- */
function rowContextSummary(row) {
  const parts = [];
  // The link is deliberately NOT sent: the app never opens it, and giving
  // the model a URL invites it to look the page up on its own.
  state.columns.forEach((c) => {
    const v = row.fields && row.fields[c.key];
    if (v) parts.push(c.label + ': ' + v);
  });
  return parts.length ? ' (' + parts.join('; ') + ')' : '';
}

async function sendMessage(chatId) {
  if (pendingStreams[chatId]) return;
  const ta = document.getElementById('chatInput_' + chatId);
  if (!ta) return;
  const text = ta.value.trim();
  if (!text) return;
  ta.value = '';
  ta.removeAttribute('dir');
  const chat = state.chats.find((c) => c.id === chatId);
  if (!chat) return;

  if (!state.apiKey) {
    openApiKeyModal({ allowCancel: true });
    ta.value = text;
    return;
  }

  const map = rowsById();
  const linkedRows = (chat.linkedRowIds || []).map((id) => map[id]).filter(Boolean);
  const isFirst = (chat.messages || []).length === 0;
  const rowLines = linkedRows.map((r) => '- ' + rowLabel(r) + rowContextSummary(r));
  const contextLine = buildChatContextLine(rowLines);
  const sentContent = isFirst ? contextLine + text : text;

  const userMsg = { role: 'user', content: text, _sentContent: sentContent };
  const pendingMsg = { role: 'assistant', content: '', pending: true };
  const newMessages = (chat.messages || []).concat([userMsg, pendingMsg]);
  chat.messages = newMessages;
  renderPanelsOnly();

  pendingStreams[chatId] = true;
  try {
    const history = (chat.messages || [])
      .slice(0, -1)
      .map((m) => ({ role: m.role, content: m._sentContent || m.content }));

    const result = await geminiChat(state.apiKey, history, {
      onDelta: (t) => updatePendingBubble(chatId, t),
    });
    chat.messages = newMessages
      .slice(0, -1)
      .concat([{ role: 'assistant', content: result.text, sources: result.sources || [] }]);
  } catch (err) {
    console.warn('gemini chat failed', err);
    chat.messages = newMessages.slice(0, -1).concat([{ role: 'assistant', content: fmtErr(err) }]);
  } finally {
    delete pendingStreams[chatId];
    renderPanelsOnly();
  }
}

/* ---------------- update table: build a proposal, review, then apply ---------------- */
async function runTableUpdate(chatId, btn, toastEl) {
  const chat = state.chats.find((c) => c.id === chatId);
  if (!chat) return;
  if (!chat.messages || chat.messages.length === 0) {
    toastEl.textContent = 'No conversation to analyze yet.';
    setTimeout(() => (toastEl.textContent = ''), 3000);
    return;
  }
  const linkedRows = (chat.linkedRowIds || []).map((id) => state.rows.find((r) => r.id === id)).filter(Boolean);
  if (linkedRows.length === 0) {
    toastEl.textContent = 'This chat is not linked to any opportunity yet.';
    setTimeout(() => (toastEl.textContent = ''), 3000);
    return;
  }
  if (!state.apiKey) {
    openApiKeyModal({ allowCancel: true });
    return;
  }

  btn.disabled = true;
  toastEl.textContent = 'Analyzing…';
  try {
    const transcript = chat.messages
      .map((m) => (m.role === 'user' ? 'User: ' : 'Research assistant: ') + (m.content || ''))
      .join('\n\n');
    const fieldList = state.columns.length
      ? state.columns.map((c) => '- ' + c.key + ': ' + c.label).join('\n')
      : '(none yet)';
    const rowsBlock = linkedRows
      .map((r) => {
        const current = {};
        state.columns.forEach((c) => (current[c.key] = (r.fields && r.fields[c.key]) || ''));
        return 'Row id "' + r.id + '" (' + rowLabel(r) + '), current values: ' + JSON.stringify(current);
      })
      .join('\n');

    const prompt = buildTableUpdatePrompt({ fieldList, rowsBlock, transcript });

    const updated = await extractJson(state.apiKey, prompt);
    if (!updated || typeof updated !== 'object' || !updated.rows || typeof updated.rows !== 'object') {
      toastEl.textContent = "Didn't get a valid response.";
      return;
    }

    let suggestionBudget = 5; // soft safety net against a flood of suggestions
    const proposalRows = linkedRows.map((row) => {
      const rowUpdate = updated.rows[row.id] || {};
      const changedFields = [];
      state.columns.forEach((c) => {
        const rawFields = rowUpdate.fields;
        if (!rawFields || !Object.prototype.hasOwnProperty.call(rawFields, c.key)) return;
        const proposed = String(rawFields[c.key] == null ? '' : rawFields[c.key]).trim();
        const current = (row.fields && row.fields[c.key]) || '';
        if (proposed && proposed !== current.trim()) {
          changedFields.push({ key: c.key, label: c.label, current, proposed });
        }
      });

      const suggestionsRaw = Array.isArray(rowUpdate.newColumnSuggestions) ? rowUpdate.newColumnSuggestions : [];
      const suggestions = [];
      suggestionsRaw.forEach((s, idx) => {
        if (suggestionBudget <= 0 || !s || !s.suggestedLabel) return;
        const existingKey =
          s.bestExistingColumnKey && state.columns.some((c) => c.key === s.bestExistingColumnKey)
            ? s.bestExistingColumnKey
            : '';
        const existingCol = state.columns.find((c) => c.key === existingKey);
        const existingCurrent = existingKey ? (row.fields && row.fields[existingKey]) || '' : '';
        const phrasing = s.existingColumnPhrasing ? String(s.existingColumnPhrasing).trim() : '';
        const existingMerged = existingKey ? (existingCurrent ? existingCurrent + '\n' + phrasing : phrasing) : '';
        suggestions.push({
          id: row.id + '_sugg' + idx,
          suggestedLabel: String(s.suggestedLabel).trim(),
          newValue: s.newColumnValue ? String(s.newColumnValue).trim() : '',
          existingKey,
          existingLabel: existingCol ? existingCol.label : '',
          existingMerged,
        });
        suggestionBudget--;
      });

      return { rowId: row.id, rowLabel: rowLabel(row), changedFields, suggestions };
    });

    toastEl.textContent = '';
    openReviewModal({ rows: proposalRows }, state.columns, state.groups, state.activeGroup, {
      onCancel: () => {},
      onApply: (result) => applyReviewResult(chatId, result),
    });
  } catch (err) {
    console.warn('table update failed', err);
    toastEl.textContent = fmtErr(err);
  } finally {
    btn.disabled = false;
  }
}

async function applyReviewResult(chatId, result) {
  const writes = []; // {rowId, colKey}

  result.newColumns.forEach((nc) => {
    if (columnCountIn(nc.group, -1) >= MAX_COLUMNS_PER_GROUP) return; // safety net; UI already blocks this
    const col = { key: newId('col_'), label: nc.label, group: nc.group };
    state.columns.push(col);
    nc.writes.forEach((w) => {
      const row = state.rows.find((r) => r.id === w.rowId);
      if (!row) return;
      row.fields[col.key] = w.value;
      writes.push({ rowId: w.rowId, colKey: col.key });
    });
  });
  if (result.newColumns.length) saveColumns(state.columns);

  result.fieldWrites.forEach((fw) => {
    const row = state.rows.find((r) => r.id === fw.rowId);
    if (!row) return;
    row.fields[fw.colKey] = fw.value;
    writes.push({ rowId: fw.rowId, colKey: fw.colKey });
  });

  const touchedRowIds = new Set(writes.map((w) => w.rowId));
  for (const rowId of touchedRowIds) {
    const row = state.rows.find((r) => r.id === rowId);
    if (row) await putRow(row);
  }

  renderTableOnly();
  writes.forEach((w) => flashCellFor(w.rowId, w.colKey));

  const chat = state.chats.find((c) => c.id === chatId);
  if (chat) chat._savedMessageCount = (chat.messages || []).length;

  if (writes.length) {
    // What matters is in the table now, and a new chat on the same rows
    // starts with those values - so offer a fresh, cheaper conversation
    // (every message re-sends the whole history). An offer, not automatic:
    // the user may want to keep going in this one.
    showPanelToast(chatId, 'Table updated ✓', 20000, { label: 'Start a fresh chat', onClick: startNewChat });
  } else {
    showPanelToast(chatId, 'Nothing was applied.', 4000);
  }
}

const panelHandlers = {
  onRemoveLink: (chatId, rowId) => {
    // Same as unchecking the row's box in the table, which is what it is.
    state.selectedChatRowIds.delete(rowId);
    renderTableOnly();
    syncOpenChatLinks();
  },
  onSend: sendMessage,
  onUpdateTable: runTableUpdate,
};