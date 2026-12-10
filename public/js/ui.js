// UI toolkit: safe DOM builder, SF-Symbol-style icons, sheets, toasts and formatters.
// SECURITY: user data is only ever inserted with textContent (via h()), never innerHTML.
// The only innerHTML use is for the static icon SVG strings defined in this file.

export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k === 'value') el.value = v;
    else if (k === 'checked') el.checked = Boolean(v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, String(v));
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

const S = (d, vb = '0 0 24 24') =>
  `<svg viewBox="${vb}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const F = (d, vb = '0 0 24 24') => `<svg viewBox="${vb}" fill="currentColor" aria-hidden="true">${d}</svg>`;

const ICONS = {
  eye: S('<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
  'eye-off': S('<path d="M3 3l18 18"/><path d="M10.6 5.1A10.7 10.7 0 0 1 12 5c6.4 0 10 7 10 7a17.6 17.6 0 0 1-3.2 4.1M6.6 6.6C3.7 8.4 2 12 2 12s3.6 7 10 7a10 10 0 0 0 5.4-1.6"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>'),
  home: S('<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V20a1 1 0 0 0 1 1h4v-6h4v6h4a1 1 0 0 0 1-1V9.5"/>'),
  today: S('<rect x="3" y="4.5" width="18" height="16.5" rx="3"/><path d="M3 9.5h18M8 2.5v4M16 2.5v4"/><path d="m9 15 2 2 4-4"/>'),
  people: S('<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.6-3.6 3.3-5.5 6.5-5.5s5.9 1.9 6.5 5.5"/><circle cx="17" cy="9" r="2.6"/><path d="M17 14.3c2.4.2 4 1.7 4.5 4.7"/>'),
  chart: S('<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>'),
  gear: S('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'),
  phone: F('<path d="M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1z"/>'),
  message: F('<path d="M12 3C6.5 3 2 6.6 2 11c0 2.4 1.3 4.6 3.4 6.1L4.6 21l4.2-2.3c1 .2 2.1.3 3.2.3 5.5 0 10-3.6 10-8s-4.5-8-10-8z"/>'),
  whatsapp: F('<path d="M12 2.2A9.8 9.8 0 0 0 3.6 17l-1.4 4.8 5-1.3A9.8 9.8 0 1 0 12 2.2zm5.7 13.9c-.2.7-1.4 1.3-2 1.4-.5.1-1.2.1-1.9-.1a17 17 0 0 1-1.7-.7 13.3 13.3 0 0 1-5.1-4.5c-.4-.6-.9-1.6-.9-2.6 0-1.1.6-1.6.8-1.8.2-.2.4-.3.6-.3h.4c.2 0 .4 0 .6.4l.8 2c.1.1.1.3 0 .5l-.3.4-.4.4c-.1.1-.3.3-.1.6.2.3.7 1.2 1.6 2 1.1 1 2 1.3 2.3 1.4.3.2.5.1.6 0l.9-1c.2-.3.4-.2.6-.1l1.9.9c.3.1.5.2.5.3.1.2.1.7-.1 1.4z"/>'),
  mail: S('<rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="m3.5 6.5 8.5 6.5 8.5-6.5"/>'),
  note: S('<path d="M14.5 3.5 20.5 9.5 10 20H4v-6z"/><path d="m12.5 5.5 6 6"/>'),
  plus: S('<path d="M12 5v14M5 12h14"/>', '0 0 24 24'),
  search: S('<circle cx="10.5" cy="10.5" r="6.5"/><path d="m20 20-4.8-4.8"/>'),
  chevron: S('<path d="m1.5 1.5 5 5.5-5 5.5"/>', '0 0 8 14'),
  back: S('<path d="M11 1.5 2 11l9 9.5" stroke-width="2.6"/>', '0 0 13 22'),
  filter: S('<path d="M3 6h18M6.5 12h11M10 18h4"/>'),
  upload: S('<path d="M12 15V3.5M7 8l5-5 5 5"/><path d="M4 14v4.5A2.5 2.5 0 0 0 6.5 21h11a2.5 2.5 0 0 0 2.5-2.5V14"/>'),
  download: S('<path d="M12 3.5V15M7 10l5 5 5-5"/><path d="M4 14v4.5A2.5 2.5 0 0 0 6.5 21h11a2.5 2.5 0 0 0 2.5-2.5V14"/>'),
  flame: F('<path d="M12 2s1 3.2-1.4 6C8.8 10 7 11.4 7 14.5A5 5 0 0 0 12 20a5 5 0 0 0 5-5c0-2.1-1-3.6-1.7-4.4.1 1.4-.5 2.6-1.6 2.9.6-3.3-.3-8.6-1.7-11.5z"/>'),
  clock: S('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>'),
  trash: S('<path d="M4 6.5h16M9.5 6.5V4.5a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v2M6 6.5l.9 12a2 2 0 0 0 2 1.9h6.2a2 2 0 0 0 2-1.9l.9-12M10 10.5v6M14 10.5v6"/>'),
  check: S('<path d="m4.5 12.5 5 5 10-11" stroke-width="2.4"/>'),
  checkCircle: F('<path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm-1.4 14.2-4.2-4.2 1.4-1.4 2.8 2.8 5.6-5.6 1.4 1.4z"/>'),
  xCircle: F('<path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm4.2 12.8-1.4 1.4L12 13.4l-2.8 2.8-1.4-1.4 2.8-2.8-2.8-2.8 1.4-1.4 2.8 2.8 2.8-2.8 1.4 1.4-2.8 2.8z"/>'),
  globe: S('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.7 5.6 3.7 9s-1.2 6.4-3.7 9c-2.5-2.6-3.7-5.6-3.7-9S9.5 5.6 12 3z"/>'),
  person: S('<circle cx="12" cy="8" r="4"/><path d="M4 21c.8-4.2 4-6.5 8-6.5s7.2 2.3 8 6.5"/>'),
  key: S('<circle cx="8" cy="15" r="4.5"/><path d="m11.2 11.8 8.3-8.3M16.5 6.5l2.5 2.5M14 9l2 2"/>'),
  lock: S('<rect x="4.5" y="10.5" width="15" height="10.5" rx="2.5"/><path d="M8 10.5V7a4 4 0 0 1 8 0v3.5"/>'),
  sparkles: F('<path d="M10 2.5 11.8 8l5.7 1.8-5.7 1.9L10 17.2l-1.9-5.5-5.6-1.9L8.1 8zM18.5 13l.9 2.6 2.6.9-2.6.9-.9 2.6-.9-2.6-2.6-.9 2.6-.9z"/>'),
  megaphone: S('<path d="M3.5 10v4a1 1 0 0 0 1 1H7l7 4.5v-15L7 9H4.5a1 1 0 0 0-1 1z"/><path d="M17.5 9a4 4 0 0 1 0 6M7 15l1.5 5h2.5l-1.5-5"/>'),
  list: S('<path d="M8.5 6.5h12M8.5 12h12M8.5 17.5h12"/><circle cx="4" cy="6.5" r="1" fill="currentColor"/><circle cx="4" cy="12" r="1" fill="currentColor"/><circle cx="4" cy="17.5" r="1" fill="currentColor"/>'),
  shield: S('<path d="M12 2.8 4.5 5.6v6c0 4.6 3.1 8.4 7.5 9.6 4.4-1.2 7.5-5 7.5-9.6v-6z"/><path d="m8.8 12 2.3 2.3 4.2-4.4"/>'),
  logout: S('<path d="M14.5 4H18a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3.5"/><path d="M9.5 16.5 5 12l4.5-4.5M5 12h11"/>'),
  ellipsis: F('<circle cx="5" cy="12" r="1.9"/><circle cx="12" cy="12" r="1.9"/><circle cx="19" cy="12" r="1.9"/>'),
  funnel: S('<path d="M3.5 5h17l-6.5 8v6l-4 2v-8z"/>'),
  copy: S('<rect x="8.5" y="8.5" width="12" height="12" rx="2.5"/><path d="M15.5 8.5V6a2.5 2.5 0 0 0-2.5-2.5H6A2.5 2.5 0 0 0 3.5 6v7A2.5 2.5 0 0 0 6 15.5h2.5"/>'),
  arrowSwap: S('<path d="M7 4 3.5 7.5 7 11M3.5 7.5h13M17 20l3.5-3.5L17 13M20.5 16.5h-13"/>'),
  calendar: S('<rect x="3" y="4.5" width="18" height="16.5" rx="3"/><path d="M3 9.5h18M8 2.5v4M16 2.5v4"/>'),
  arrowUp: S('<path d="M12 19V5M5.5 11.5 12 5l6.5 6.5" stroke-width="2.6"/>'),
  tray: S('<path d="M3 13.5 5.5 4.5h13l2.5 9V19a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 19z"/><path d="M3 13.5h5l1.5 2.5h5l1.5-2.5h5"/>'),
  waveform: S('<path d="M3 12h1.5M7 8.5v7M10.5 4.5v15M14 7.5v9M17.5 10v4M21 12h0"/>'),
};

export function icon(name, cls = '') {
  const span = document.createElement('span');
  span.className = `ic ${cls}`.trim();
  span.style.display = 'contents';
  span.innerHTML = ICONS[name] || ''; // static, trusted SVG markup only
  return span;
}

// Wraps a password <input> with an eye button that shows / hides what was typed.
// Returns the wrapper; keep using the original input for its value.
export function passwordField(input) {
  const btn = h('button', { type: 'button', class: 'pw-eye', 'aria-label': 'Show password', 'aria-pressed': 'false', title: 'Show password' }, icon('eye'));
  let hooked = false;
  btn.addEventListener('click', () => {
    // Hide the password again when its form is submitted, so it is not left visible on screen.
    if (!hooked && input.form) {
      hooked = true;
      input.form.addEventListener('submit', () => { if (input.type === 'text') btn.click(); });
    }
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    const label = show ? 'Hide password' : 'Show password';
    btn.setAttribute('aria-label', label);
    btn.setAttribute('aria-pressed', String(show));
    btn.title = label;
    btn.replaceChildren(icon(show ? 'eye-off' : 'eye'));
    input.focus({ preventScroll: true });
  });
  return h('div', { class: 'pw-wrap' }, input, btn);
}

export function chevron() {
  const s = icon('chevron');
  s.firstElementChild?.classList.add('chev');
  return s;
}

// ---------- formatting ----------
const TZ = 'Asia/Kolkata';
export function fmtDate(v, opts = { day: 'numeric', month: 'short' }) {
  if (!v) return '';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return '';
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString('en-IN', { timeZone: TZ, ...opts, ...(sameYear ? {} : { year: 'numeric' }) });
}
export function fmtTime(v) {
  if (!v) return '';
  return new Date(v).toLocaleTimeString('en-IN', { timeZone: TZ, hour: 'numeric', minute: '2-digit' });
}
export function fmtDateTime(v) {
  if (!v) return '';
  return `${fmtDate(v)}, ${fmtTime(v)}`;
}
export function relTime(v) {
  if (!v) return '';
  const d = new Date(v);
  const diff = (Date.now() - d.getTime()) / 1000;
  const abs = Math.abs(diff);
  const fut = diff < 0;
  const f = (n, u) => (fut ? `in ${n}${u}` : `${n}${u} ago`);
  if (abs < 60) return fut ? 'in a moment' : 'just now';
  if (abs < 3600) return f(Math.round(abs / 60), 'm');
  if (abs < 86400) return f(Math.round(abs / 3600), 'h');
  if (abs < 86400 * 7) return f(Math.round(abs / 86400), 'd');
  return fmtDate(v);
}
export function isOverdue(v) {
  return v && new Date(v).getTime() < Date.now();
}
export function fmtNum(n) {
  return Number(n || 0).toLocaleString('en-IN');
}
export function initials(name) {
  const parts = String(name || '?').replace(/[^\p{L}\p{N}\s]/gu, ' ').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}
export function avatar(name, size = '') {
  let hash = 0;
  for (const ch of String(name || '')) hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
  return h('div', { class: `avatar c${(hash % 6) + 1} ${size}`, 'aria-hidden': 'true' }, initials(name));
}
export function scoreRing(score, label) {
  const el = h('div', { class: `score-ring ${label}`, title: `Score ${score}` }, h('span', {}, String(score)));
  el.style.setProperty('--pct', String(score));
  return el;
}

// ---------- toast ----------
let toastEl;
let toastTimer;
export function toast(msg, kind = 'ok') {
  if (!toastEl) {
    toastEl = h('div', { class: 'toast', role: 'status', 'aria-live': 'polite' });
    document.body.append(toastEl);
  }
  toastEl.className = `toast ${kind === 'error' ? 'error' : ''}`;
  toastEl.replaceChildren(icon(kind === 'error' ? 'xCircle' : 'checkCircle'), h('span', {}, msg));
  requestAnimationFrame(() => toastEl.classList.add('show'));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), kind === 'error' ? 4000 : 2200);
}

// ---------- sheets ----------
const openSheets = new Set();
/** Leaving the page also closes whatever is open above it. */
export function closeSheets() { [...openSheets].forEach((close) => close()); }

/** Opens a bottom sheet. Returns { close, body }. */
export function openSheet({ title, content, doneLabel, onDone, cancelLabel = 'Cancel' }) {
  const prevFocus = document.activeElement;
  const body = h('div', { class: 'sheet-body' }, content);
  const doneBtn = doneLabel ? h('button', { class: 'nav-btn r', type: 'button' }, doneLabel) : h('span');
  const sheet = h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h('div', { class: 'sheet-grabber' }),
    h('div', { class: 'sheet-head' },
      h('button', { class: 'nav-btn', type: 'button', onClick: () => close() }, cancelLabel),
      h('div', { class: 't' }, title),
      doneBtn),
    body);
  const scrim = h('div', { class: 'scrim', onClick: (e) => { if (e.target === scrim) close(); } }, sheet);
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  function close() {
    document.removeEventListener('keydown', onKey);
    openSheets.delete(close);
    scrim.remove();
    document.body.style.overflow = '';
    prevFocus?.focus?.();
  }
  if (onDone) {
    doneBtn.addEventListener('click', async () => {
      doneBtn.disabled = true;
      try {
        const r = await onDone();
        if (r !== false) close();
      } finally {
        doneBtn.disabled = false;
      }
    });
  }
  document.addEventListener('keydown', onKey);
  openSheets.add(close);
  document.body.style.overflow = 'hidden';
  document.body.append(scrim);
  setTimeout(() => sheet.querySelector('input, textarea, select, button.option')?.focus?.(), 350);
  return { close, body, sheet };
}

/** iOS action sheet. actions: [{ label, destructive, onClick }] */
export function actionSheet(title, actions) {
  return new Promise((resolve) => {
    const close = (v) => { openSheets.delete(leave); scrim.remove(); resolve(v); };
    const leave = () => close(null);
    openSheets.add(leave);
    const group = h('div', { class: 'action-group' },
      title ? h('div', { class: 't' }, title) : null,
      actions.map((a, i) => h('button', { type: 'button', class: a.destructive ? 'destructive' : '', onClick: () => { close(i); a.onClick?.(); } }, a.label)));
    const scrim = h('div', { class: 'scrim', onClick: (e) => { if (e.target === scrim) close(null); } },
      h('div', { class: 'action-sheet' }, group,
        h('div', { class: 'action-group' }, h('button', { type: 'button', class: 'cancel', onClick: () => close(null) }, 'Cancel'))));
    document.body.append(scrim);
  });
}

export function confirmAction(title, label, destructive = true) {
  return new Promise((resolve) => {
    actionSheet(title, [{ label, destructive, onClick: () => resolve(true) }]).then((i) => { if (i === null) resolve(false); });
  });
}

export function emptyState(iconName, title, text) {
  return h('div', { class: 'empty' }, icon(iconName), h('div', { class: 'title3' }, title), text ? h('div', { class: 'subhead' }, text) : null);
}

export function spinner() {
  return h('div', { class: 'spinner', role: 'progressbar', 'aria-label': 'Loading' });
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('Copied');
  } catch {
    toast('Copy failed — select and copy manually', 'error');
  }
}
