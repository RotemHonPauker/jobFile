// The chat panel - a single chat at a time (see MAX_OPEN_PANELS in state.js),
// filling the full-height column beside the table on whichever side the
// user picked in Settings (the side itself, and the column's width, are
// applied to #splitLayout/#panelsLayer in chat.js, not here). Rendering
// only - chat.js owns the data and wires the handlers. Chats themselves are
// never persisted (see js/state.js): this is just the live, in-memory view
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
// reserved at its full width either way (see applyPanelWidth in chat.js), so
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
// in sync with this row (see toggleChatSelect in chat.js).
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
  // The box follows the same whole-text rule as the messages, updated as
  // she types, so Hebrew is written right-to-left.
  ta.addEventListener('input', () => ta.setAttribute('dir', detectDir(ta.value)));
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

// Text direction for a whole message, decided by which script has more
// letters in it overall (Hebrew/Arabic vs Latin) - not by the first character
// or line. The page itself is LTR, so without this Hebrew messages were laid
// out left-to-right, and a Hebrew message that happens to start with an
// English word (a company name, say) would be treated as English. Ties and
// text with no letters stay LTR. URLs are ignored: a long link is a lot of
// Latin letters that say nothing about the language of the message.
function detectDir(text) {
  const t = String(text).replace(/https?:\/\/\S+/g, ' ');
  const rtl = (t.match(/[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/g) || []).length;
  const ltr = (t.match(/[A-Za-z\u00C0-\u024F]/g) || []).length;
  return rtl > ltr ? 'rtl' : 'ltr';
}

// ---- Minimal, safe Markdown rendering for assistant messages --------------
// The model answers in Markdown (headings, **bold**, bullet lists, ---).
// This turns the common subset into real elements. It builds DOM nodes with
// textContent only - never innerHTML - so nothing in a model reply can inject
// markup, and links are limited to https. Not supported (shown as plain
// text): tables, images, block quotes, code fences.

// A fresh RegExp per call: the pattern is global (stateful), and appendInline
// recurses for **bold**/*italic* content, which would reset a shared one
// mid-scan and loop forever.
const INLINE_SOURCE =
  /\*\*([^*]+?)\*\*|__([^_]+?)__|`([^`]+?)`|\[([^\]]+?)\]\((https:\/\/[^\s)]+)\)|\*([^*\s][^*]*?)\*/;

function appendInline(parent, text) {
  // The model uses <br> inside table cells for line breaks. Handled as text
  // (never as HTML): split on it and insert real line-break elements.
  if (/<br\s*\/?>/i.test(text)) {
    text.split(/<br\s*\/?>/i).forEach((part, i) => {
      if (i > 0) parent.appendChild(document.createElement('br'));
      appendInline(parent, part);
    });
    return;
  }
  let last = 0;
  let m;
  const re = new RegExp(INLINE_SOURCE.source, 'g');
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) parent.appendChild(document.createTextNode(text.slice(last, m.index)));
    let el;
    if (m[1] !== undefined || m[2] !== undefined) {
      el = document.createElement('strong');
      appendInline(el, m[1] !== undefined ? m[1] : m[2]);
    } else if (m[3] !== undefined) {
      el = document.createElement('code');
      el.textContent = m[3];
    } else if (m[4] !== undefined) {
      el = document.createElement('a');
      el.href = m[5];
      el.target = '_blank';
      el.rel = 'noopener noreferrer';
      el.textContent = m[4];
    } else {
      el = document.createElement('em');
      appendInline(el, m[6]);
    }
    parent.appendChild(el);
    last = m.index + m[0].length;
  }
  if (last < text.length) parent.appendChild(document.createTextNode(text.slice(last)));
}

const TABLE_SEP_RE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

function splitTableRow(line) {
  let t = line.trim();
  if (t.startsWith('|')) t = t.slice(1);
  if (t.endsWith('|')) t = t.slice(0, -1);
  return t.split('|').map((c) => c.trim());
}

function renderMarkdown(container, text) {
  const lines = String(text).split('\n');
  let listStack = []; // [{ indent, el }] - open (possibly nested) lists
  let para = null; // the paragraph currently collecting lines

  const closeBlocks = () => {
    listStack = [];
    para = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/\t/g, '    ').replace(/\s+$/, '');
    if (!line.trim()) {
      closeBlocks();
      continue;
    }
    // GitHub-style table: a header row, then a separator row like |:---|---|.
    if (line.includes('|') && i + 1 < lines.length && TABLE_SEP_RE.test(lines[i + 1])) {
      closeBlocks();
      const head = splitTableRow(line);
      const table = document.createElement('table');
      table.className = 'mdTable';
      const thead = table.createTHead().insertRow();
      head.forEach((c) => {
        const th = document.createElement('th');
        appendInline(th, c);
        thead.appendChild(th);
      });
      const tbody = table.createTBody();
      i += 2;
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
        const tr = tbody.insertRow();
        const cells = splitTableRow(lines[i]);
        for (let k = 0; k < head.length; k++) {
          const td = tr.insertCell();
          appendInline(td, cells[k] || '');
        }
        i++;
      }
      i--; // the for-loop's own i++ moves to the line after the table
      const wrap = document.createElement('div');
      wrap.className = 'mdTableWrap';
      wrap.appendChild(table);
      container.appendChild(wrap);
      container.classList.add('hasTable');
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      closeBlocks();
      container.appendChild(document.createElement('hr'));
      continue;
    }
    const head = line.match(/^\s*(#{1,6})\s+(.*?)\s*#*\s*$/);
    if (head) {
      closeBlocks();
      const el = document.createElement('div');
      el.className = 'mdHead mdHead' + Math.min(head[1].length, 3);
      appendInline(el, head[2]);
      container.appendChild(el);
      continue;
    }
    const item = line.match(/^(\s*)([*+-]|\d+[.)])\s+(.*)$/);
    if (item) {
      para = null;
      const indent = item[1].length;
      const ordered = /\d/.test(item[2]);
      while (listStack.length && indent < listStack[listStack.length - 1].indent) listStack.pop();
      let top = listStack[listStack.length - 1];
      // A numbered item after bullets (or the reverse) at the same level
      // starts a new list of its own kind.
      if (top && indent === top.indent && top.ordered !== ordered) {
        listStack.pop();
        top = listStack[listStack.length - 1];
        if (top && indent < top.indent) top = undefined;
        if (!top || indent !== top.indent) {
          top = null;
        }
      }
      if (!top || indent > top.indent) {
        const list = document.createElement(ordered ? 'ol' : 'ul');
        // A deeper list goes inside the item above it, so nesting is visible.
        const host = top && top.el.lastElementChild ? top.el.lastElementChild : container;
        host.appendChild(list);
        top = { indent, el: list, ordered };
        listStack.push(top);
      }
      const li = document.createElement('li');
      appendInline(li, item[3]);
      top.el.appendChild(li);
      continue;
    }
    // Plain text line: lines of one block stay together with line breaks.
    listStack = [];
    if (!para) {
      para = document.createElement('div');
      para.className = 'mdPara';
      container.appendChild(para);
    } else {
      para.appendChild(document.createElement('br'));
    }
    appendInline(para, line.trim());
  }
}

// Fills a message bubble. The whole message gets one direction (see
// detectDir). Assistant replies are rendered as Markdown; the user's own
// messages are shown exactly as typed or pasted, one block per line, because
// a pasted job posting is full of "*" and "#" that must not be reinterpreted.
function setMessageText(el, text, asMarkdown) {
  el.textContent = '';
  el.setAttribute('dir', detectDir(text));
  el.classList.toggle('md', !!asMarkdown);
  el.classList.remove('hasTable');
  if (asMarkdown) {
    renderMarkdown(el, String(text));
    return;
  }
  String(text).split('\n').forEach((line) => {
    const div = h('div', { class: 'msgLine' });
    if (line) div.textContent = line;
    else div.classList.add('msgLineEmpty');
    el.appendChild(div);
  });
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
      setMessageText(bubble, m.content || (m.pending ? 'Thinking…' : ''), m.role !== 'user' && !!m.content);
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
    setMessageText(last, text || 'Thinking…', !!text);
    const body = panel.querySelector('.chBody');
    body.scrollTop = body.scrollHeight;
  }
}

// action (optional): { label, onClick } - shown as a small link-style button
// after the text, for a follow-up the user may or may not want (e.g. "Start
// fresh chat" after the table was updated).
export function showPanelToast(chatId, text, ms, action) {
  const panel = document.querySelector('.chatPanel[data-chat="' + CSS.escape(chatId) + '"]');
  if (!panel) return;
  const toast = panel.querySelector('.panelToast');
  if (!toast) return;
  toast.textContent = text;
  if (action) {
    toast.appendChild(document.createTextNode(' '));
    const btn = h('button', { class: 'toastAction', type: 'button' }, [action.label]);
    btn.addEventListener('click', action.onClick);
    toast.appendChild(btn);
  }
  if (ms) setTimeout(() => { if (toast.firstChild && toast.firstChild.textContent === text) toast.textContent = ''; }, ms);
}