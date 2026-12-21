// Small shared helpers used across the app.

export function h(tag, attrs, children) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const k in attrs) {
      if (k === 'class') el.className = attrs[k];
      else if (k === 'text') el.textContent = attrs[k];
      else if (k.startsWith('on') && typeof attrs[k] === 'function') {
        el.addEventListener(k.slice(2).toLowerCase(), attrs[k]);
      } else {
        el.setAttribute(k, attrs[k]);
      }
    }
  }
  (children || []).forEach((c) => {
    if (c) el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
  });
  return el;
}

export function initials(name) {
  const parts = (name || '?').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2);
  return parts[0][0] + parts[1][0];
}

const PALETTE = ['#2f6f68', '#8a5a3b', '#4a5a8f', '#a6433a', '#5c7a3f', '#7a4a7a', '#3b6b8a'];
export function colorFor(id) {
  let sum = 0;
  for (let i = 0; i < id.length; i++) sum += id.charCodeAt(i);
  return PALETTE[sum % PALETTE.length];
}

export function fmtErr(err) {
  if (err && err.code === 'rate_limited') return 'Too many requests right now - try again in a moment.';
  if (err && err.code === 'bad_key') return 'The API key did not work. You can update it from Settings.';
  if (err && err.code === 'network') return 'Could not reach Gemini. Check your connection and try again.';
  return 'Something went wrong. Please try again.';
}

export function newId(prefix) {
  return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

// "Company — Role", falling back gracefully when one side is empty.
export function rowLabel(row) {
  if (!row) return '(deleted opportunity)';
  const company = (row.company || '').trim();
  const role = (row.role || '').trim();
  if (company && role) return company + ' — ' + role;
  return company || role || '(untitled)';
}

// A small message at the bottom of the screen that fades after a moment.
let toastTimer = null;
export function showToast(text, ms = 4500) {
  let el = document.getElementById('toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    el.className = 'toast';
    document.body.appendChild(el);
  }
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}