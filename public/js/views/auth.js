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

export function loginView(onSignedIn, { onForgot, note } = {}) {
  return authCard('Sales Pipeline', note || 'Sign in to continue', [
    h('input', { class: 'input', name: 'email', type: 'text', inputmode: 'email', placeholder: 'Email or username', autocomplete: 'username', required: true, autocapitalize: 'none', spellcheck: 'false' }),
    passwordField(h('input', { class: 'input', name: 'password', type: 'password', placeholder: 'Password', autocomplete: 'current-password', required: true })),
  ], 'Sign In', async (fd) => {
    const data = await api('/auth/login', { method: 'POST', body: { email: fd.get('email'), password: fd.get('password') } });
    await onSignedIn(data);
  }, h('button', { class: 'btn plain mt12', type: 'button', onClick: onForgot }, 'Forgot password?'));
}

export function forgotView(onBack) {
  const done = h('p', { class: 'subhead center mt16', role: 'status' });
  return authCard('Forgot Password', 'Enter your login. A reset link goes to your admin’s email.', [
    h('input', { class: 'input', name: 'login', type: 'text', inputmode: 'email', placeholder: 'Email or username', autocomplete: 'username', required: true, autocapitalize: 'none', spellcheck: 'false' }),
  ], 'Send Reset Link', async (fd) => {
    done.textContent = '';
    await api('/auth/forgot', { method: 'POST', body: { login: fd.get('login') } });
    done.textContent = 'If this login exists, the link is on its way. It works for 30 minutes. Check Spam too.';
  }, h('div', {}, done, h('button', { class: 'btn plain mt12', type: 'button', onClick: onBack }, 'Back to Sign In')));
}

export function resetView(token, onDone, onBack) {
  const pw = (name, placeholder) => passwordField(h('input', { class: 'input', name, type: 'password', placeholder, autocomplete: 'new-password', required: true, minlength: '10' }));
  return authCard('New Password', 'At least 10 characters, with letters and numbers.', [
    pw('password', 'New password'), pw('again', 'Repeat new password'),
  ], 'Set Password', async (fd) => {
    if (fd.get('password') !== fd.get('again')) throw new Error('The two passwords do not match.');
    const r = await api('/auth/reset', { method: 'POST', body: { token, password: fd.get('password') } });
    onDone(r.login);
  }, h('button', { class: 'btn plain mt12', type: 'button', onClick: onBack }, 'Back to Sign In'));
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
