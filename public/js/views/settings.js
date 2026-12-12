import { api, state, isManager, isAdmin, loadMeta } from '../api.js';
import { h, icon, chevron, avatar, toast, passwordField, openSheet, fmtDateTime, relTime, copyText, confirmAction, emptyState } from '../ui.js';
import { frame, section, list } from './frame.js';
import { rerender, signedOut } from '../app.js';

const linkRow = (href, iconName, color, title, detail) => h('a', { class: 'row with-icon', href },
  h('div', { class: `row-icon ${color}` }, icon(iconName)),
  h('div', { class: 'row-body' }, h('div', { class: 'row-title' }, title)),
  detail ? h('div', { class: 'row-detail' }, detail) : null,
  chevron());

export async function settingsView() {
  const f = frame({ title: 'Settings' });
  const u = state.user;
  f.content.append(
    h('div', { class: 'list mt8' }, h('div', { class: 'row with-avatar' }, avatar(u.name),
      h('div', { class: 'row-body' }, h('div', { class: 'title3' }, u.name), h('div', { class: 'row-sub' }, `${u.email} · ${u.role}`)))),
    ...(u.temp_password ? [h('div', { class: 'notice mt12' }, 'You are using a temporary password. Change it now in Change Password.')] : []),
    section(null, list(
      linkRow('#/settings/connector', 'sparkles', 'bg-purple', 'Claude Connector'),
      linkRow('#/settings/password', 'lock', 'bg-gray', 'Change Password'),
    ), { footer: 'Connect Claude to ask questions about your pipeline in plain language.' }),
  );
  if (isManager()) {
    f.content.append(section('Manage', list(
      linkRow('#/import', 'upload', 'bg-green', 'Import Leads'),
      linkRow('#/calls', 'waveform', 'bg-pink', 'Call Recordings'),
      linkRow('#/campaigns', 'megaphone', 'bg-blue', 'Campaigns'),
      linkRow('#/settings/users', 'people', 'bg-orange', isAdmin() ? 'Team & Access' : 'Team'),
      isAdmin() ? linkRow('#/settings/scores', 'flame', 'bg-red', 'Hot, Warm & Cold', `${state.meta.scoreLevels.hot} / ${state.meta.scoreLevels.warm}`) : null,
      isAdmin() ? linkRow('#/settings/calls', 'phone', 'bg-teal', 'Call Recording Setup') : null,
      isAdmin() ? linkRow('#/settings/mail', 'mail', 'bg-blue', 'Password Reset Email') : null,
      isAdmin() ? linkRow('#/settings/audit', 'shield', 'bg-indigo', 'Security Log') : null,
    )));
  }
  if (isAdmin()) {
    f.content.append(section('Danger zone', list(h('button', { class: 'row danger', type: 'button', onClick: deleteAllSheet },
      h('div', { class: 'row-body' }, h('div', { class: 'row-title' }, 'Delete All Leads & Calls')))),
    { footer: 'Empties the CRM for a fresh start. Team, settings, Google Drive and keys stay.' }));
  }
  f.content.append(section(null, list(h('button', { class: 'row danger', type: 'button', onClick: async () => {
    if (!(await confirmAction('Sign out of Sales Pipeline?', 'Sign Out'))) return;
    try { await api('/auth/logout', { method: 'POST' }); } catch { /* ignore */ }
    signedOut();
  } }, h('div', { class: 'row-body' }, h('div', { class: 'row-title' }, 'Sign Out'))))));
  return f.el;
}

async function deleteAllSheet() {
  let n;
  try { n = await api('/data/counts'); } catch (e) { toast(e.message, 'error'); return; }
  const word = h('input', { id: 'del-word', placeholder: 'DELETE', maxlength: '10', autocomplete: 'off', autocapitalize: 'characters' });
  openSheet({
    title: 'Delete All',
    doneLabel: 'Delete',
    content: h('div', {},
      h('div', { class: 'card mt8' }, `This deletes ${n.leads} leads with their history, ${n.campaigns} campaigns and ${n.recordings} call recordings. It cannot be undone. Export a CSV from Leads first if you may need the data.`),
      h('div', { class: 'list mt16' }, h('div', { class: 'field-row' }, h('label', { for: 'del-word' }, 'Type DELETE'), word))),
    onDone: async () => {
      if (word.value.trim().toUpperCase() !== 'DELETE') { toast('Type DELETE to confirm', 'error'); return false; }
      try {
        const r = await api('/data/delete-all', { method: 'POST', body: { confirm: 'DELETE' } });
        await loadMeta();
        toast(`Deleted ${r.leads} leads`);
        rerender();
      } catch (e) { toast(e.message, 'error'); return false; }
    },
  });
}

/** Admin: from which score a lead is hot / warm / cold. Shows the effect on today's leads before saving. */
export async function scoreLevelsView() {
  const f = frame({ title: 'Hot, Warm & Cold', back: { href: '#/settings', label: 'Settings' } });
  const d = await api('/score-levels');
  const v = { hot: d.hot, warm: d.warm };
  const total = d.scores.reduce((a, [, n]) => a + n, 0);

  const bar = h('div', { class: 'pipeline levels', 'aria-hidden': 'true' });
  const parts = ['cold', 'warm', 'hot'].map((k) => { const s = h('span', { class: `lv-${k}` }); bar.append(s); return s; });
  const cards = {};
  const tile = (k, label) => h('div', { class: `level ${k}` },
    h('div', { class: 'level-name' }, label),
    cards[k] = h('div', { class: 'level-n num' }),
    cards[`${k}R`] = h('div', { class: 'caption' }));
  const save = h('button', { class: 'btn mt16', type: 'button' }, 'Save');

  const inputs = {};
  function control(key, label, min, max) {
    const range = h('input', { type: 'range', class: `range ${key}`, min, max, step: 1, value: v[key], 'aria-label': `${label} starts at score` });
    const num = h('input', { type: 'number', class: 'level-input num', inputmode: 'numeric', min, max, value: v[key], 'aria-label': `${label} starts at score, number` });
    const set = (raw) => {
      const n = Math.round(Number(raw));
      if (!Number.isFinite(n) || raw === '') return;
      v[key] = Math.min(max, Math.max(min, n));
      // The two limits push each other, so Hot always stays above Warm.
      if (key === 'hot' && v.warm >= v.hot) v.warm = v.hot - 1;
      if (key === 'warm' && v.hot <= v.warm) v.hot = v.warm + 1;
      draw();
    };
    range.addEventListener('input', () => set(range.value));
    num.addEventListener('change', () => { set(num.value); draw(); });
    inputs[key] = { range, num };
    return h('div', { class: 'card level-card' },
      h('div', { class: 'hstack between' },
        h('div', { class: 'headline' }, `${label} starts at`),
        h('div', { class: 'hstack' }, num, h('span', { class: 'secondary' }, '/ 100'))),
      range);
  }

  function draw() {
    for (const k of ['hot', 'warm']) {
      const { range } = inputs[k];
      range.value = v[k];
      range.style.setProperty('--p', String(((v[k] - range.min) / (range.max - range.min)) * 100));
      if (document.activeElement !== inputs[k].num || Number(inputs[k].num.value) !== v[k]) inputs[k].num.value = v[k];
    }
    const n = { hot: 0, warm: 0, cold: 0 };
    for (const [score, c] of d.scores) n[score >= v.hot ? 'hot' : score >= v.warm ? 'warm' : 'cold'] += c;
    for (const k of ['hot', 'warm', 'cold']) cards[k].textContent = String(n[k]);
    cards.hotR.textContent = `${v.hot} – 100`;
    cards.warmR.textContent = `${v.warm} – ${v.hot - 1}`;
    cards.coldR.textContent = `0 – ${v.warm - 1}`;
    parts[0].style.width = `${v.warm}%`;
    parts[1].style.width = `${v.hot - v.warm}%`;
    parts[2].style.width = `${100 - v.hot}%`;
    save.disabled = v.hot === d.hot && v.warm === d.warm;
    reset.hidden = v.hot === d.defaults.hot && v.warm === d.defaults.warm;
  }
  const reset = h('button', { class: 'btn plain mt8', type: 'button', onClick: () => { Object.assign(v, d.defaults); draw(); } }, `Use ${d.defaults.hot} and ${d.defaults.warm} (standard)`);

  save.addEventListener('click', async () => {
    save.disabled = true;
    try {
      await api('/score-levels', { method: 'PUT', body: v });
      await loadMeta();
      toast('Saved');
      rerender();
    } catch (e) { toast(e.message, 'error'); save.disabled = false; }
  });

  f.content.append(
    h('div', { class: 'levels-grid mt8' }, tile('hot', 'Hot'), tile('warm', 'Warm'), tile('cold', 'Cold')),
    bar,
    h('div', { class: 'vstack' }, control('hot', 'Hot', 2, 100), control('warm', 'Warm', 1, 99)),
    h('div', { class: 'section-footer' }, `Counts are your ${total} leads right now. Everything under the Warm number is Cold. The score of a lead does not change, only its Hot / Warm / Cold label, for the whole team.`),
    save, reset);
  draw();
  return f.el;
}

export async function passwordView() {
  const f = frame({ title: 'Password', back: { href: '#/settings', label: 'Settings' } });
  const cur = h('input', { type: 'password', autocomplete: 'current-password', placeholder: 'Required' });
  const n1 = h('input', { type: 'password', autocomplete: 'new-password', placeholder: '10+ chars, letters & numbers' });
  const n2 = h('input', { type: 'password', autocomplete: 'new-password', placeholder: 'Repeat' });
  const btn = h('button', { class: 'btn mt24', type: 'button' }, 'Change Password');
  btn.addEventListener('click', async () => {
    if (n1.value !== n2.value) return toast('New passwords do not match', 'error');
    btn.disabled = true;
    try {
      await api('/auth/password', { method: 'POST', body: { current: cur.value, next: n1.value } });
      state.user.temp_password = false;
      toast('Password changed. Other devices were signed out.');
      cur.value = n1.value = n2.value = '';
    } catch (e) { toast(e.message, 'error'); } finally { btn.disabled = false; }
  });
  f.content.append(section(null, list(
    h('div', { class: 'field-row' }, h('label', {}, 'Current'), passwordField(cur)),
    h('div', { class: 'field-row' }, h('label', {}, 'New'), passwordField(n1)),
    h('div', { class: 'field-row' }, h('label', {}, 'Verify'), passwordField(n2)))), btn);
  return f.el;
}

export async function mailView() {
  const f = frame({ title: 'Reset Email', back: { href: '#/settings', label: 'Settings' } });
  const m = await api('/mail');
  const to = h('input', { id: 'mail-to', type: 'email', value: m.to, placeholder: 'you@gmail.com', autocapitalize: 'none', autocomplete: 'off' });
  const provider = h('select', { id: 'mail-provider' }, h('option', { value: 'gmail' }, 'Gmail'), h('option', { value: 'hostinger' }, 'Hostinger Email'));
  provider.value = m.provider;
  const user = h('input', { id: 'mail-user', type: 'email', value: m.user, placeholder: 'sender@gmail.com', autocapitalize: 'none', autocomplete: 'off' });
  const pw = h('input', { id: 'mail-pw', type: 'password', autocomplete: 'off', placeholder: m.connected ? 'Empty = keep' : 'App password' });
  const btn = h('button', { class: 'btn mt16', type: 'button' }, 'Save & Send Test Email');
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    try {
      const body = { provider: provider.value, user: user.value.trim(), to: to.value.trim() };
      if (pw.value) body.password = pw.value;
      await api('/mail', { method: 'PUT', body });
      toast('Saved. Check your inbox for the test email.');
      rerender();
    } catch (e) { toast(e.message, 'error'); } finally { btn.disabled = false; }
  });
  f.content.append(
    m.connected ? h('div', { class: 'notice blue mt8' }, `On. Reset links go to ${m.to}.`)
      : h('div', { class: 'notice mt8' }, m.needs_password ? 'Off: the saved mailbox password cannot be read any more. Enter it again.' : 'Off. "Forgot password?" cannot send emails yet.'),
    ...(m.last_error ? [h('div', { class: 'notice mt12' }, `Last email failed (${relTime(m.last_at)}): ${m.last_error}`)] : []),
    section('Where links arrive', list(h('div', { class: 'field-row' }, h('label', { for: 'mail-to' }, 'Send to'), to)),
      { footer: 'Reset links for the whole team arrive here, so you decide who gets a new password.' }),
    section('Mailbox that sends them', list(
      h('div', { class: 'field-row' }, h('label', { for: 'mail-provider' }, 'Type'), provider),
      h('div', { class: 'field-row' }, h('label', { for: 'mail-user' }, 'Email'), user),
      h('div', { class: 'field-row' }, h('label', { for: 'mail-pw' }, 'Password'), passwordField(pw))),
    { footer: 'Gmail: turn on 2-Step Verification, then create an App Password at myaccount.google.com/apppasswords and paste its 16 letters. It can be the same address as above. Stored encrypted.' }),
    btn);
  if (m.connected || m.needs_password) {
    f.content.append(section(null, list(h('button', { class: 'row danger', type: 'button', onClick: async () => {
      if (!(await confirmAction('Turn off password reset emails?', 'Turn Off'))) return;
      try { await api('/mail', { method: 'DELETE' }); toast('Turned off'); rerender(); } catch (e) { toast(e.message, 'error'); }
    } }, h('div', { class: 'row-body' }, h('div', { class: 'row-title' }, 'Turn Off'))))));
  }
  return f.el;
}

function userSheet(user) {
  const name = h('input', { value: user?.name || '', placeholder: 'Full name', maxlength: '120', autocomplete: 'off' });
  const email = h('input', { type: 'email', value: user?.email || '', placeholder: 'name@company.com', autocapitalize: 'none', autocomplete: 'off', disabled: Boolean(user) });
  const role = h('select', {}, ['caller', 'manager', 'admin'].map((r) => h('option', { value: r }, r.charAt(0).toUpperCase() + r.slice(1))));
  role.value = user?.role || 'caller';
  const pw = h('input', { type: 'password', placeholder: user ? 'Leave empty to keep' : '10+ chars, letters & numbers', autocomplete: 'new-password' });
  const active = h('input', { type: 'checkbox', checked: user ? Boolean(user.is_active) : true });
  const sheet = openSheet({
    title: user ? 'Edit Member' : 'Add Member',
    doneLabel: 'Save',
    content: h('div', {},
      h('div', { class: 'list mt8' },
        h('div', { class: 'field-row' }, h('label', {}, 'Name'), name),
        h('div', { class: 'field-row' }, h('label', {}, 'Email'), email),
        h('div', { class: 'field-row' }, h('label', {}, 'Role'), role),
        h('div', { class: 'field-row' }, h('label', {}, 'Password'), passwordField(pw)),
        user ? h('div', { class: 'field-row' }, h('label', {}, 'Active'), h('div', { class: 'grow' }), h('label', { class: 'switch' }, active, h('span'))) : null),
      h('div', { class: 'section-footer' }, 'Callers see their own leads and unassigned leads. Managers see everything, import leads and see reports. Admins also manage the team. Share the password privately; they can change it in Settings.'),
      user && user.id !== state.user.id ? section(null, list(h('button', { class: 'row danger', type: 'button', onClick: async () => {
        sheet.close();
        if (!(await confirmAction(`Delete ${user.name}? Their leads become unassigned; their notes stay. This cannot be undone.`, 'Delete Member'))) return;
        try {
          await api(`/users/${user.id}`, { method: 'DELETE' });
          await loadMeta();
          toast('Member deleted');
          rerender();
        } catch (e) { toast(e.message, 'error'); }
      } }, h('div', { class: 'row-body' }, h('div', { class: 'row-title' }, 'Delete Member'))))) : null),
    onDone: async () => {
      try {
        if (user) {
          const body = { name: name.value.trim(), role: role.value, is_active: active.checked };
          if (pw.value) body.password = pw.value;
          await api(`/users/${user.id}`, { method: 'PATCH', body });
        } else {
          await api('/users', { method: 'POST', body: { name: name.value.trim(), email: email.value.trim(), role: role.value, password: pw.value } });
        }
        await loadMeta();
        toast('Saved');
        rerender();
      } catch (e) {
        toast(e.message, 'error');
        return false;
      }
    },
  });
}

export async function usersView() {
  const f = frame({ title: 'Team', back: { href: '#/settings', label: 'Settings' },
    right: isAdmin() ? h('button', { class: 'nav-btn', type: 'button', 'aria-label': 'Add member', onClick: () => userSheet(null) }, icon('plus')) : null });
  const users = await api('/users');
  if (isAdmin()) {
    f.content.append(h('button', { class: 'btn tinted mt8', type: 'button', onClick: () => userSheet(null) }, icon('plus'), 'Add Team Member'));
  }
  f.content.append(section(isAdmin() ? `Members (${users.length})` : null, list(...users.map((u) => h(isAdmin() ? 'button' : 'div', { class: 'row with-avatar', type: isAdmin() ? 'button' : null, onClick: isAdmin() ? () => userSheet(u) : null },
    avatar(u.name),
    h('div', { class: 'row-body' }, h('div', { class: 'row-title' }, `${u.name}${u.is_active ? '' : ' (disabled)'}`),
      h('div', { class: 'row-sub' }, `${u.role} · ${u.email}`)),
    h('div', { class: 'row-detail footnote' }, u.last_login_at ? relTime(u.last_login_at) : 'never'),
    isAdmin() ? chevron() : null))),
  { footer: isAdmin() ? 'Disabling a member signs them out everywhere and revokes their Claude tokens.' : null }));

  if (isManager()) {
    const callers = users.filter((u) => u.is_active);
    const picks = new Set(callers.filter((u) => u.role === 'caller').map((u) => u.id));
    const camp = h('select', {}, h('option', { value: '' }, 'All campaigns'), state.meta.campaigns.map((c) => h('option', { value: c.id }, c.name)));
    const checks = callers.map((u) => {
      const cb = h('input', { type: 'checkbox', checked: picks.has(u.id), onChange: (e) => (e.target.checked ? picks.add(u.id) : picks.delete(u.id)) });
      return h('div', { class: 'field-row' }, h('label', { class: 'grow' }, u.name), h('label', { class: 'switch' }, cb, h('span')));
    });
    const btn = h('button', { class: 'btn tinted mt12', type: 'button' }, 'Distribute Unassigned Leads');
    btn.addEventListener('click', async () => {
      if (!picks.size) return toast('Pick at least one person', 'error');
      btn.disabled = true;
      try {
        const r = await api('/leads/auto-assign', { method: 'POST', body: { campaign_id: camp.value ? Number(camp.value) : undefined, user_ids: [...picks] } });
        toast(`${r.updated} leads assigned${r.remaining ? ` · ${r.remaining} left, tap again` : ''}`);
      } catch (e) { toast(e.message, 'error'); } finally { btn.disabled = false; }
    });
    f.content.append(section('Auto-assign leads', h('div', {}, list(h('div', { class: 'field-row' }, h('label', {}, 'Campaign'), camp), ...checks), btn),
      { footer: 'Gives open, unassigned leads to the selected people in turn, best score first (200 per tap).' }));
  }
  return f.el;
}

export async function connectorView() {
  const f = frame({ title: 'Claude Connector', back: { href: '#/settings', label: 'Settings' } });
  const tokens = await api('/tokens');
  const mcpUrl = `${state.meta.appOrigin}/mcp`;
  const box = h('div');

  const showToken = (token) => {
    const desktop = JSON.stringify({ mcpServers: { 'sales-pipeline': { command: 'npx', args: ['-y', 'mcp-remote', mcpUrl, '--header', 'Authorization:${CRM_TOKEN}'], env: { CRM_TOKEN: `Bearer ${token}` } } } }, null, 2);
    const code = `claude mcp add --transport http sales-pipeline ${mcpUrl} --header "Authorization: Bearer ${token}"`;
    box.replaceChildren(
      section('Your new token', h('div', { class: 'vstack' },
        h('div', { class: 'notice' }, 'Copy it now — it will not be shown again. Treat it like a password: anyone with it can read and update leads as you.'),
        h('div', { class: 'code-box' }, token),
        h('button', { class: 'btn small tinted', type: 'button', onClick: () => copyText(token) }, icon('copy'), 'Copy token'))),
      section('Claude Desktop (config file)', h('div', { class: 'vstack' }, h('div', { class: 'code-box' }, desktop),
        h('button', { class: 'btn small tinted', type: 'button', onClick: () => copyText(desktop) }, icon('copy'), 'Copy')),
      { footer: 'Claude Desktop → Settings → Developer → Edit Config. Paste inside claude_desktop_config.json, save, restart Claude. Needs Node.js installed.' }),
      section('Claude Code (terminal)', h('div', { class: 'vstack' }, h('div', { class: 'code-box' }, code),
        h('button', { class: 'btn small tinted', type: 'button', onClick: () => copyText(code) }, icon('copy'), 'Copy'))),
    );
  };

  const create = h('button', { class: 'btn mt16', type: 'button' }, icon('key'), 'Create Access Token');
  create.addEventListener('click', () => {
    const name = h('input', { placeholder: 'e.g. My laptop – Claude Desktop', maxlength: '80' });
    openSheet({
      title: 'New Token', doneLabel: 'Create',
      content: h('div', { class: 'list mt8' }, h('div', { class: 'field-row' }, h('label', {}, 'Name'), name)),
      onDone: async () => {
        try {
          const r = await api('/tokens', { method: 'POST', body: { name: name.value.trim() || 'Claude' } });
          showToken(r.token);
          refreshList();
        } catch (e) { toast(e.message, 'error'); return false; }
      },
    });
  });

  const listWrap = h('div');
  async function refreshList(rows) {
    const data = rows || (await api('/tokens'));
    listWrap.replaceChildren(section('Active tokens', data.length
      ? list(...data.map((t) => h('div', { class: 'row' },
        h('div', { class: 'row-body' }, h('div', { class: 'row-title' }, t.name),
          h('div', { class: 'row-sub' }, `${t.token_prefix}… · created ${fmtDateTime(t.created_at)} · ${t.last_used_at ? `used ${relTime(t.last_used_at)}` : 'never used'}`)),
        h('button', { class: 'nav-btn', type: 'button', onClick: async () => {
          if (!(await confirmAction(`Revoke "${t.name}"? Claude will lose access through it.`, 'Revoke'))) return;
          await api(`/tokens/${t.id}`, { method: 'DELETE' });
          toast('Revoked');
          refreshList();
        } }, 'Revoke'))))
      : h('div', { class: 'card subhead secondary' }, 'No tokens yet.')));
  }
  await refreshList(tokens);

  f.content.append(
    h('div', { class: 'card mt8' },
      h('div', { class: 'hstack' }, h('div', { class: 'row-icon bg-purple' }, icon('sparkles')), h('div', { class: 'headline' }, 'Ask Claude about your pipeline')),
      h('div', { class: 'subhead secondary mt8' }, 'Examples: "How many leads did we call this week?", "Who should I call first today?", "Which ad brings the best leads?", "Log that Rahul did not pick up, call tomorrow 5pm".')),
    section('Server URL', h('div', { class: 'vstack' }, h('div', { class: 'code-box' }, mcpUrl)), { footer: 'Claude acts as you: callers only see their own and unassigned leads.' }),
    create, box, listWrap,
  );
  return f.el;
}

export async function auditView() {
  const f = frame({ title: 'Security Log', back: { href: '#/settings', label: 'Settings' } });
  const [rows, keep] = await Promise.all([api('/audit'), api('/audit/settings')]);
  const names = { 0: 'Always', 30: '30 days', 60: '60 days', 90: '90 days', 180: '180 days', 365: '1 year' };
  const pick = h('select', { 'aria-label': 'Keep entries for' }, keep.choices.map((d) => h('option', { value: String(d) }, names[d] || `${d} days`)));
  pick.value = String(keep.keep_days);
  pick.addEventListener('change', async () => {
    pick.disabled = true;
    try {
      const r = await api('/audit/settings', { method: 'PUT', body: { keep_days: Number(pick.value) } });
      toast(r.removed ? `Saved. ${r.removed} old entries deleted.` : 'Saved');
      rerender();
    } catch (e) { toast(e.message, 'error'); pick.value = String(keep.keep_days); } finally { pick.disabled = false; }
  });
  f.content.append(section('Keep entries', list(h('div', { class: 'field-row' }, h('label', {}, 'Keep for'), pick)),
    { footer: 'Older entries are deleted by themselves, once an hour. Shortest time is 30 days, so nobody can hide what they just did.' }));
  if (!rows.length) {
    f.content.append(emptyState('shield', 'Nothing yet'));
    return f.el;
  }
  f.content.append(section('Last 200 events', list(...rows.map((r) => h('div', { class: 'row' },
    h('div', { class: 'row-body' }, h('div', { class: 'row-title' }, r.action.replace(/_/g, ' ')),
      h('div', { class: 'row-sub' }, `${r.user_name || 'Unknown'} · ${r.ip || ''}${r.entity ? ` · ${r.entity} ${r.entity_id || ''}` : ''}`)),
    h('div', { class: 'row-detail footnote' }, fmtDateTime(r.created_at)))))));
  return f.el;
}
