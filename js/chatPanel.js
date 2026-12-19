// The chat panel - a single chat at a time (see MAX_OPEN_PANELS in app.js),
// filling the full-height column beside the table on whichever side the
// user picked in Settings (the side itself, and the column's width, are
// applied to #splitLayout/#panelsLayer in app.js, not here). Rendering
// only - app.js owns the data and wires the handlers. Chats themselves are
// never persisted (see js/app.js): this is just the live, in-memory view
// of whatever is open right now.

import { h, rowLabel } from './utils.js';

export function renderPanelsLayer(layerEl, side, openChatIds, chats, rowsById, handlers) {
  layerEl.innerHTML = '';
  layerEl.appendChild(buildBrandHeader());
  if (openChatIds.length === 0) {
    layerEl.appendChild(buildEmptyState());
    return;
  }
  openChatIds.forEach((chatId) => {
    const chat = chats.find((c) => c.id === chatId);
    if (!chat) return;
    const panel = buildPanelSkeleton(chat, rowsById, handlers);
    layerEl.appendChild(panel);
    renderPanelMessages(chat);
  });
}

// App name + tagline: the one place they live, so renaming is a two-line edit.
const BRAND_NAME = 'Tamiza';
const BRAND_TAGLINE = 'Your job search, minus the noise.';

// Same 3x3 "T" as icons/icon-192.png, drawn inline so it stays crisp.
const BRAND_LOGO_SVG =
  '<svg width="32" height="32" viewBox="0 0 96 96" aria-hidden="true">' +
  '<clipPath id="brandLogoClip"><rect width="96" height="96" rx="22"/></clipPath>' +
  '<g clip-path="url(#brandLogoClip)">' +
  '<rect width="96" height="32" fill="#0A66C2"/><rect x="32" y="32" width="32" height="64" fill="#0A66C2"/>' +
  '<rect y="32" width="32" height="32" fill="#378FE9"/><rect x="64" y="32" width="32" height="32" fill="#9DC3F0"/>' +
  '<rect y="64" width="32" height="32" fill="#004182"/><rect x="64" y="64" width="32" height="32" fill="#70B5F9"/>' +
  '</g></svg>';

// Fixed at the top of the column, whether or not a chat is open.
function buildBrandHeader() {
  const wrap = h('div', { class: 'panelBrand' });
  const logo = h('div', { class: 'panelBrandLogo' });
  logo.innerHTML = BRAND_LOGO_SVG;
  const text = h('div', { class: 'panelBrandText' });
  text.appendChild(h('div', { class: 'panelBrandName' }, [BRAND_NAME]));
  text.appendChild(h('div', { class: 'panelBrandTagline' }, [BRAND_TAGLINE]));
  wrap.appendChild(logo);
  wrap.appendChild(text);
  return wrap;
}

// Shown instead of any chat panels when none are open - the column stays
// reserved at its full width either way (see applyPanelWidth in app.js), so
// this is what fills it rather than leaving it blank.
function buildEmptyState() {
  const wrap = h('div', { class: 'panelEmptyState' });
  wrap.appendChild(h('div', { class: 'panelEmptyStateText' }, [
    'Select rows in the table, then click “New chat” to start a conversation here.',
  ]));
  return wrap;
}

// No card title/avatar/close button: the column holds exactly one chat, so
// the only header needed is which opportunities it's about. Each is a chip
// (x removes it). Adding is done with the table's own checkboxes, which stay
// in sync with this row (see toggleChatSelect in app.js).
function buildLinksRow(chat, rowsById, handlers) {
  const links = h('div', { class: 'chLinks' });
  const rows = (chat.linkedRowIds || []).map((id) => rowsById[id]).filter(Boolean);
  rows.forEach((row) => {
    const chip = h('span', { class: 'linkChip' });
    chip.appendChild(h('span', { class: 'linkChipLabel', title: rowLabel(row), text: rowLabel(row) }));
    const rm = h('button', { class: 'linkChipRemove', type: 'button', title: 'Remove from this chat', 'aria-label': 'Remove ' + rowLabel(row) });
    rm.innerHTML =
      '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>';
    rm.addEventListener('click', () => handlers.onRemoveLink(chat.id, row.id));
    chip.appendChild(rm);
    links.appendChild(chip);
  });
  if (rows.length === 0) {
    links.appendChild(
      h('span', { class: 'linkChipsHint', text: 'Check rows in the table to link them to this chat.' })
    );
  }
  return links;
}

// Swaps just the chips row in place (no rebuild of the messages or the
// input), so checking boxes in the table never disturbs what's being typed.
export function refreshPanelLinks(chat, rowsById, handlers) {
  const panel = document.querySelector('.chatPanel[data-chat="' + CSS.escape(chat.id) + '"]');
  if (!panel) return;
  const old = panel.querySelector('.chLinks');
  if (old) old.replaceWith(buildLinksRow(chat, rowsById, handlers));
}

function buildPanelSkeleton(chat, rowsById, handlers) {
  const panel = h('div', { class: 'chatPanel' });
  panel.dataset.chat = chat.id;

  panel.appendChild(buildLinksRow(chat, rowsById, handlers));

  panel.appendChild(h('div', { class: 'chBody' }));

  const foot = h('div', { class: 'chFoot' });

  const toast = h('div', { class: 'panelToast' });
  const updateBtn = h('button', { class: 'btn btn-small updateTableBtn' }, ['🔄 Update table from this chat']);
  updateBtn.addEventListener('click', () => handlers.onUpdateTable(chat.id, updateBtn, toast));
  foot.appendChild(updateBtn);
  foot.appendChild(toast);

  const row1 = h('div', { class: 'row1' });

  const ta = h('textarea', { placeholder: 'Paste the job posting, ask something, or request research…', rows: '1' });
  ta.id = 'chatInput_' + chat.id;
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handlers.onSend(chat.id);
    }
  });
  row1.appendChild(ta);

  const sendBtn = h('button', { class: 'sendBtn', title: 'Send' });
  sendBtn.innerHTML =
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/></svg>';
  sendBtn.addEventListener('click', () => handlers.onSend(chat.id));
  row1.appendChild(sendBtn);

  foot.appendChild(row1);
  panel.appendChild(foot);
  return panel;
}

export function renderPanelMessages(chat) {
  const panel = document.querySelector('.chatPanel[data-chat="' + CSS.escape(chat.id) + '"]');
  if (!panel) return;
  const body = panel.querySelector('.chBody');
  const wasAtBottom = body.scrollHeight - body.scrollTop - body.clientHeight < 40;
  body.innerHTML = '';
  const msgs = chat.messages || [];
  if (msgs.length === 0) {
    const empty = h('div', { class: 'chatEmpty' });
    [
      'No messages yet.',
      'Paste a job posting, ask about the opportunity, or request research.',
      'Nothing here is saved when you start a new chat.',
      'Use "Update table" to keep what matters.',
    ].forEach((line) => empty.appendChild(h('div', { text: line })));
    body.appendChild(empty);
  } else {
    msgs.forEach((m) => {
      const bubble = h('div', {
        class: 'msg ' + (m.role === 'user' ? 'user' : 'assistant') + (m.pending ? ' pending' : ''),
      });
      bubble.textContent = m.content || (m.pending ? 'Thinking…' : '');
      if (m.sources && m.sources.length) {
        const sw = h('span', { class: 'srcs' });
        m.sources.slice(0, 4).forEach((s) => {
          if (s && typeof s.url === 'string' && s.url.startsWith('https://')) {
            const a = h('a', { href: s.url, target: '_blank', rel: 'noopener noreferrer' });
            a.textContent = s.title || s.url;
            sw.appendChild(a);
          }
        });
        bubble.appendChild(sw);
      }
      body.appendChild(bubble);
    });
  }
  if (wasAtBottom) body.scrollTop = body.scrollHeight;
}

export function updatePendingBubble(chatId, text) {
  const panel = document.querySelector('.chatPanel[data-chat="' + CSS.escape(chatId) + '"]');
  if (!panel) return;
  const bubbles = panel.querySelectorAll('.msg.assistant.pending');
  const last = bubbles[bubbles.length - 1];
  if (last) {
    last.textContent = text || 'Thinking…';
    const body = panel.querySelector('.chBody');
    body.scrollTop = body.scrollHeight;
  }
}

export function showPanelToast(chatId, text, ms) {
  const panel = document.querySelector('.chatPanel[data-chat="' + CSS.escape(chatId) + '"]');
  if (!panel) return;
  const toast = panel.querySelector('.panelToast');
  if (!toast) return;
  toast.textContent = text;
  if (ms) setTimeout(() => { if (toast.textContent === text) toast.textContent = ''; }, ms);
}