// The chat panel - a single chat at a time (see MAX_OPEN_PANELS in app.js),
// filling the full-height column beside the table on whichever side the
// user picked in Settings (the side itself, and the column's width, are
// applied to #splitLayout/#panelsLayer in app.js, not here). Rendering
// only - app.js owns the data and wires the handlers. Chats themselves are
// never persisted (see js/app.js): this is just the live, in-memory view
// of whatever is open right now.

import { h, initials, colorFor, rowLabel } from './utils.js';

export function renderPanelsLayer(layerEl, side, openChatIds, chats, rowsById, handlers) {
  layerEl.innerHTML = '';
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

function buildPanelSkeleton(chat, rowsById, handlers) {
  const panel = h('div', { class: 'chatPanel' });
  panel.dataset.chat = chat.id;

  const head = h('div', { class: 'chHead' });
  const av = h('span', { class: 'avatar', text: initials(chat.title) });
  av.style.background = colorFor(chat.id);
  head.appendChild(av);

  const titleWrap = h('div', { class: 'titleWrap' });
  titleWrap.appendChild(h('div', { class: 'name', text: chat.title || 'Untitled chat' }));
  const linkedNames = (chat.linkedRowIds || []).map((id) => rowsById[id]).filter(Boolean).map(rowLabel);
  titleWrap.appendChild(
    h('div', { class: 'linksLine', text: linkedNames.length ? linkedNames.join(', ') : 'Not linked to a row' })
  );
  head.appendChild(titleWrap);

  const linkBtn = h('button', { title: 'Edit linked opportunities', 'aria-label': 'Edit linked opportunities' });
  linkBtn.innerHTML =
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>';
  linkBtn.addEventListener('click', () => handlers.onEditLinks(chat.id));
  head.appendChild(linkBtn);

  const closeBtn = h('button', { title: 'Close', 'aria-label': 'Close' });
  closeBtn.innerHTML =
    '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>';
  closeBtn.addEventListener('click', () => handlers.onClose(chat.id));
  head.appendChild(closeBtn);
  panel.appendChild(head);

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
    body.appendChild(
      h('div', {
        class: 'chatEmpty',
        text: 'No messages yet. Paste a job posting, ask about the opportunity, or request research. ' +
          'Nothing here is saved once you close this panel — use "Update table" to keep what matters.',
      })
    );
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