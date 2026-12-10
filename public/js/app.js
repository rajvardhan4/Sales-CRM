// App shell: session bootstrap, hash router, tab bar (phone) / sidebar (desktop).
import { api, state, loadMeta, setUnauthorizedHandler, isManager, isAdmin } from './api.js';
import { h, icon, toast, spinner, avatar } from './ui.js';
import { loginView, forgotView, resetView, setupView } from './views/auth.js';
import { homeView } from './views/home.js';
import { leadsView } from './views/leads.js';
import { leadView } from './views/lead.js';
import { reportsView } from './views/reports.js';
import { askView } from './views/ask.js';
import { importView } from './views/import.js';
import { campaignsView } from './views/campaigns.js';
import { settingsView, usersView, connectorView, passwordView, mailView, auditView } from './views/settings.js';
import { recordingsView, recordingView, callSettingsView } from './views/calls.js';

const root = document.getElementById('root');

const routes = [
  [/^\/?$/, () => homeView()],
  [/^\/home$/, () => homeView()],
  [/^\/today$/, (_m, q) => leadsView({ mode: 'today', q })],
  [/^\/leads$/, (_m, q) => leadsView({ mode: 'all', q })],
  [/^\/lead\/(\d+)$/, (m) => leadView(Number(m[1]))],
  [/^\/reports$/, (_m, q) => reportsView(q)],
  [/^\/ask$/, () => askView()],
  [/^\/import$/, () => importView()],
  [/^\/campaigns$/, () => campaignsView()],
  [/^\/settings$/, () => settingsView()],
  [/^\/settings\/users$/, () => usersView()],
  [/^\/settings\/connector$/, () => connectorView()],
  [/^\/settings\/password$/, () => passwordView()],
  [/^\/settings\/mail$/, () => mailView()],
  [/^\/settings\/audit$/, () => auditView()],
  [/^\/calls$/, (_m, q) => recordingsView(q)],
  [/^\/calls\/(\d+)$/, (m) => recordingView(Number(m[1]))],
  [/^\/settings\/calls$/, () => callSettingsView()],
];

const TABS = [
  { key: 'home', label: 'Home', icon: 'home', href: '#/home', match: /^\/(home)?$/ },
  { key: 'today', label: 'Today', icon: 'today', href: '#/today', match: /^\/today/ },
  { key: 'leads', label: 'Leads', icon: 'people', href: '#/leads', match: /^\/(leads|lead\/)/ },
  { key: 'reports', label: 'Reports', icon: 'chart', href: '#/reports', match: /^\/reports/ },
  { key: 'ask', label: 'Ask AI', icon: 'sparkles', href: '#/ask', match: /^\/ask/ },
  { key: 'settings', label: 'Settings', icon: 'gear', href: '#/settings', match: /^\/(settings|import|campaigns)/ },
];

let shell;
let mainEl;
let renderSeq = 0;
export const counts = { today: 0 };

export function navigate(path) {
  if (location.hash !== `#${path}`) location.hash = path;
  else render();
}

function parseHash() {
  const raw = location.hash.replace(/^#/, '') || '/home';
  const [path, qs] = raw.split('?');
  return { path, query: Object.fromEntries(new URLSearchParams(qs || '')) };
}

function buildShell() {
  const tabbar = h('nav', { class: 'tabbar', 'aria-label': 'Main' });
  const side = h('aside', { class: 'sidebar', 'aria-label': 'Main' });
  mainEl = h('main', { class: 'main', id: 'main' });
  shell = h('div', { class: 'app' }, side, mainEl, tabbar);
  root.replaceChildren(shell);
  updateNav();
}

export function updateNav() {
  if (!shell) return;
  const { path } = parseHash();
  const tabbar = shell.querySelector('.tabbar');
  const side = shell.querySelector('.sidebar');
  // Ask AI shows when the server has an API key (admins always see it, to find the setup hint).
  const tabs = TABS.filter((t) => t.key !== 'ask' || state.meta?.aiEnabled || isAdmin());
  tabbar.replaceChildren(...tabs.map((t) => {
    const a = h('a', { class: `tab ${t.match.test(path) ? 'active' : ''}`, href: t.href, 'aria-current': t.match.test(path) ? 'page' : null }, icon(t.icon), h('span', {}, t.label));
    if (t.key === 'today' && counts.today > 0) a.append(h('span', { class: 'badge' }, counts.today > 99 ? '99+' : String(counts.today)));
    return a;
  }));
  const extra = isManager()
    ? [{ label: 'Import Leads', icon: 'upload', href: '#/import', match: /^\/import/ }, { label: 'Campaigns', icon: 'megaphone', href: '#/campaigns', match: /^\/campaigns/ }]
    : [];
  side.replaceChildren(
    h('div', { class: 'brand' }, h('div', { class: 'brand-mark' }, icon('funnel')), h('div', {}, h('div', { class: 'headline' }, 'Sales Pipeline'), h('div', { class: 'footnote secondary' }, 'CRM'))),
    ...[...tabs.filter((t) => t.key !== 'settings'), ...extra, ...tabs.filter((t) => t.key === 'settings')].map((t) => h('a', { class: `side-link ${t.match.test(path) ? 'active' : ''}`, href: t.href },
      icon(t.icon), h('span', {}, t.label),
      t.key === 'today' && counts.today ? h('span', { class: 'count' }, String(counts.today)) : null)),
    h('div', { class: 'me' }, avatar(state.user?.name), h('div', { class: 'grow' },
      h('div', { class: 'subhead ellipsis' }, state.user?.name || ''),
      h('div', { class: 'caption secondary' }, state.user?.role || ''))),
  );
}

async function render() {
  if (!state.user) return;
  if (!shell) buildShell();
  const seq = ++renderSeq;
  const { path, query } = parseHash();
  updateNav();
  const route = routes.find(([re]) => re.test(path));
  if (!route) {
    navigate('/home');
    return;
  }
  mainEl.replaceChildren(spinner());
  try {
    const el = await route[1](path.match(route[0]), query);
    if (seq !== renderSeq) return; // a newer navigation happened meanwhile
    mainEl.replaceChildren(el);
    window.scrollTo(0, 0);
  } catch (e) {
    if (seq !== renderSeq) return;
    if (e.status === 401) return;
    mainEl.replaceChildren(h('div', { class: 'page' }, h('div', { class: 'empty' }, icon('xCircle'), h('div', { class: 'title3' }, 'Could not load'), h('div', { class: 'subhead' }, e.message))));
  }
}

export function rerender() {
  render();
}

async function refreshCounts() {
  try {
    const r = await api('/leads', { query: { view: 'followups', limit: 1 } });
    counts.today = r.total;
    updateNav();
  } catch { /* ignore */ }
}

export async function onSignedIn(data) {
  state.user = data.user;
  state.csrf = data.csrfToken;
  await loadMeta();
  shell = null;
  if (!location.hash || location.hash === '#/' || location.hash === '#/login') location.hash = '/home';
  render();
  refreshCounts();
  if (data.user.temp_password) toast('You are using a temporary password. Change it in Settings → Change Password.');
}

// A reset link from the email: #/reset/<token>. The token is taken out of the address bar at once.
function openResetLink() {
  const m = location.hash.match(/^#\/reset\/([A-Za-z0-9_-]+)$/);
  if (!m) return false;
  history.replaceState(null, '', location.pathname);
  state.user = null;
  state.csrf = null;
  shell = null;
  root.replaceChildren(resetView(m[1], (login) => showLogin(`Password changed for ${login}. Sign in now.`), () => boot()));
  return true;
}

function showLogin(note) {
  root.replaceChildren(loginView(onSignedIn, { note, onForgot: () => root.replaceChildren(forgotView(() => showLogin())) }));
}

export function signedOut() {
  state.user = null;
  state.csrf = null;
  shell = null;
  showLogin();
}

setUnauthorizedHandler(() => {
  if (state.user) toast('Session expired. Please sign in again.', 'error');
  signedOut();
});

window.addEventListener('hashchange', () => {
  if (openResetLink()) return;
  render();
  if (state.user) refreshCounts();
});

async function boot() {
  if (openResetLink()) return;
  try {
    const me = await api('/auth/me');
    await onSignedIn(me);
  } catch {
    try {
      const s = await api('/setup/status');
      if (s.needsSetup) {
        root.replaceChildren(setupView(onSignedIn, s.setupEnabled));
        return;
      }
    } catch { /* fall through to login */ }
    signedOut();
  }
}

boot();
