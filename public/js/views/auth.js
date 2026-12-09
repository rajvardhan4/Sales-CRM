import { api } from '../api.js';
import { h, icon, passwordField } from '../ui.js';

function authCard(title, subtitle, fields, buttonLabel, onSubmit, footer) {
  const err = h('p', { class: 'form-error', role: 'alert' });
  const btn = h('button', { class: 'btn mt16', type: 'submit' }, buttonLabel);
  const form = h('form', { class: 'vstack', autocomplete: 'on' }, ...fields, btn, err);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.textContent = '';
    btn.disabled = true;
    try {
      await onSubmit(new FormData(form));
    } catch (ex) {
      err.textContent = ex.message;
    } finally {
      btn.disabled = false;
    }
  });
  return h('div', { class: 'auth' },
    h('div', { class: 'auth-card' },
      h('div', { class: 'brand-mark' }, icon('funnel')),
      h('h1', { class: 'title1 center' }, title),
      h('p', { class: 'subhead secondary center mt8' }, subtitle),
      h('div', { class: 'mt24' }, form),
      footer || null));
}

export function loginView(onSignedIn) {
  return authCard('Sales Pipeline', 'Sign in to continue', [
    h('input', { class: 'input', name: 'email', type: 'text', inputmode: 'email', placeholder: 'Email or username', autocomplete: 'username', required: true, autocapitalize: 'none', spellcheck: 'false' }),
    passwordField(h('input', { class: 'input', name: 'password', type: 'password', placeholder: 'Password', autocomplete: 'current-password', required: true })),
  ], 'Sign In', async (fd) => {
    const data = await api('/auth/login', { method: 'POST', body: { email: fd.get('email'), password: fd.get('password') } });
    await onSignedIn(data);
  }, h('p', { class: 'footnote secondary center mt12' }, 'Forgot your password? Ask your admin to reset it.'));
}

export function setupView(onSignedIn, enabled) {
  if (!enabled) {
    return h('div', { class: 'auth' }, h('div', { class: 'auth-card' },
      h('div', { class: 'brand-mark' }, icon('funnel')),
      h('h1', { class: 'title2 center' }, 'Almost there'),
      h('p', { class: 'subhead secondary center mt8' }, 'No admin account exists yet. On the server run "npm run create-admin", or set SETUP_TOKEN in the environment and reload this page.')));
  }
  return authCard('Create Admin', 'First-time setup. You need the SETUP_TOKEN from the server settings.', [
    passwordField(h('input', { class: 'input', name: 'setup_token', type: 'password', placeholder: 'Setup token', required: true, autocomplete: 'off' })),
    h('input', { class: 'input', name: 'name', placeholder: 'Your name', required: true, autocomplete: 'name' }),
    h('input', { class: 'input', name: 'email', type: 'email', placeholder: 'Email', required: true, autocomplete: 'username', autocapitalize: 'none' }),
    passwordField(h('input', { class: 'input', name: 'password', type: 'password', placeholder: 'Password (10+ chars, letters + numbers)', required: true, autocomplete: 'new-password', minlength: '10' })),
  ], 'Create Admin', async (fd) => {
    const data = await api('/setup', { method: 'POST', body: Object.fromEntries(fd) });
    await onSignedIn(data);
  });
}
