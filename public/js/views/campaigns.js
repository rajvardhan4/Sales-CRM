import { api, loadMeta, isManager, isAdmin } from '../api.js';
import { h, icon, toast, fmtNum, fmtDate, openSheet, emptyState, chevron, confirmAction } from '../ui.js';
import { frame, section, list } from './frame.js';
import { rerender } from '../app.js';

const SOURCES = [['meta', 'Meta (FB / IG)'], ['google', 'Google Ads'], ['website', 'Website'], ['referral', 'Referral'], ['manual', 'Manual'], ['other', 'Other']];

function campaignSheet(c) {
  const name = h('input', { value: c?.name || '', placeholder: 'Campaign name', maxlength: '160' });
  const source = h('select', {}, SOURCES.map(([v, l]) => h('option', { value: v }, l)));
  source.value = c?.source || 'meta';
  const desc = h('textarea', { placeholder: 'Offer, target audience, notes for callers…', maxlength: '2000', rows: '4' }, c?.description || '');
  const active = h('input', { type: 'checkbox', checked: c ? Boolean(c.is_active) : true, 'aria-label': 'Active' });
  const sheet = openSheet({
    title: c ? 'Edit Campaign' : 'New Campaign',
    doneLabel: 'Save',
    content: h('div', {},
      h('div', { class: 'list mt8' },
        h('div', { class: 'field-row' }, h('label', {}, 'Name'), name),
        h('div', { class: 'field-row' }, h('label', {}, 'Source'), source),
        h('div', { class: 'field-row' }, h('label', {}, 'Active'), h('div', { class: 'grow' }), h('label', { class: 'switch' }, active, h('span')))),
      h('section', { class: 'section' }, h('div', { class: 'section-header' }, 'Description'), h('div', { class: 'list' }, h('div', { class: 'field-row' }, desc))),
      c && isAdmin() ? section(null, list(h('button', { class: 'row danger', type: 'button', onClick: async () => {
        sheet.close();
        if (!(await confirmAction(`Delete "${c.name}" with its ${fmtNum(c.leads)} leads, their history and call recordings? This cannot be undone.`, 'Delete Campaign'))) return;
        try {
          const r = await api(`/campaigns/${c.id}`, { method: 'DELETE' });
          await loadMeta();
          toast(`Deleted ${fmtNum(r.leads)} leads`);
          rerender();
        } catch (e) { toast(e.message, 'error'); }
      } }, h('div', { class: 'row-body' }, h('div', { class: 'row-title' }, 'Delete Campaign and Its Leads'))))) : null),
    onDone: async () => {
      const body = { name: name.value.trim(), source: source.value, description: desc.value.trim() || null, is_active: active.checked };
      try {
        if (c) await api(`/campaigns/${c.id}`, { method: 'PATCH', body });
        else await api('/campaigns', { method: 'POST', body });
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

export async function campaignsView() {
  const f = frame({ title: 'Campaigns', back: { href: '#/settings', label: 'Settings' },
    right: isManager() ? h('button', { class: 'nav-btn', type: 'button', 'aria-label': 'New campaign', onClick: () => campaignSheet(null) }, icon('plus')) : null });
  const rows = await api('/campaigns');
  if (!rows.length) {
    f.content.append(emptyState('megaphone', 'No campaigns', 'Create one, or import leads and name a new campaign.'));
    return f.el;
  }
  f.content.append(section(null, list(...rows.map((c) => h('div', { class: 'row with-icon' },
    h('div', { class: `row-icon ${c.is_active ? 'bg-blue' : 'bg-gray'}` }, icon('megaphone')),
    h('a', { class: 'row-body', href: `#/leads?campaign_id=${c.id}` },
      h('div', { class: 'row-title' }, c.name),
      h('div', { class: 'row-sub' }, `${fmtNum(c.leads)} leads · ${fmtNum(c.contacted)} contacted · ${fmtNum(c.won)} won · since ${fmtDate(c.created_at)}${c.is_active ? '' : ' · paused'}`)),
    isManager() ? h('button', { class: 'nav-btn', type: 'button', onClick: () => campaignSheet(c) }, 'Edit') : chevron()))),
  { footer: 'Tap a campaign to see its leads. Each future ad campaign / lead form can be its own campaign.' }));
  return f.el;
}
