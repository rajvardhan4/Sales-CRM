import { api, state, isManager, isAdmin, stageLabel, outcomeLabel } from '../api.js';
import { h, icon, chevron, avatar, fmtDateTime, relTime, isOverdue, openSheet, toast, copyText, actionSheet, confirmAction } from '../ui.js';
import { frame, section, list } from './frame.js';
import { stageChip, scoreChip, logActivitySheet, followupPicker, ownerName } from './components.js';
import { rerender, navigate } from '../app.js';
import { leadRecordingsSection } from './calls.js';

const TYPE_STYLE = {
  call: ['phone', 'bg-green'],
  whatsapp: ['whatsapp', 'bg-green'],
  email: ['mail', 'bg-blue'],
  sms: ['message', 'bg-teal'],
  meeting: ['calendar', 'bg-purple'],
  note: ['note', 'bg-yellow'],
  stage_change: ['arrowSwap', 'bg-indigo'],
  assignment: ['person', 'bg-gray'],
};

function safeUrl(website) {
  if (!website) return null;
  const s = String(website).trim();
  const withProto = /^https?:\/\//i.test(s) ? s : `https://${s}`;
  try {
    const u = new URL(withProto);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
}

function waLink(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  return digits ? `https://wa.me/${digits}` : null;
}

export async function leadView(id) {
  const l = await api(`/leads/${id}`);
  const f = frame({ title: l.full_name, back: { href: '#/leads', label: 'Leads' }, largeTitle: false, wide: true,
    right: h('button', { class: 'nav-btn', type: 'button', 'aria-label': 'More actions' }, icon('ellipsis')) });
  const reload = () => rerender();

  const phone = l.phone;
  const site = safeUrl(l.website);
  const wa = waLink(phone);

  // Phone: one column in this order. Wide screens: who + pipeline on the left, the story of the lead on the right.
  const who = h('div', { class: 'lead-who' });
  const story = h('div', { class: 'lead-story' });
  const more = h('div', { class: 'lead-rest' });
  f.content.append(h('div', { class: 'lead-grid' }, who, story, more));

  // header
  who.append(h('div', { class: 'profile' },
    avatar(l.full_name, 'lg'),
    h('h1', { class: 'title1' }, l.full_name),
    h('div', { class: 'subhead secondary mt8' }, [l.campaign_name, l.lead_created_at ? `Lead ${relTime(l.lead_created_at)}` : null].filter(Boolean).join(' · ')),
    h('div', { class: 'chips' }, stageChip(l.stage), scoreChip(l.score_label, l.score),
      l.next_followup_at ? h('span', { class: `chip ${isOverdue(l.next_followup_at) ? 'overdue' : ''}` }, icon('clock'), fmtDateTime(l.next_followup_at)) : null)));

  // quick actions
  // Note the time, so the recording finds this lead even if the phone names it after a saved contact.
  // keepalive: the dialler opens over the page right away.
  const noteCall = () => { api(`/leads/${l.id}/call-tap`, { method: 'POST', keepalive: true }).catch(() => {}); };
  const callBtn = h('a', { class: `action ${phone ? '' : 'disabled'}`, href: phone ? `tel:${phone}` : null, onClick: () => {
    if (phone) noteCall();
    if (phone) setTimeout(() => logActivitySheet(l, { type: 'call', onSaved: reload }), 800);
  } }, icon('phone'), 'call');
  const waBtn = h('a', { class: `action ${wa ? '' : 'disabled'}`, href: wa, target: '_blank', rel: 'noopener noreferrer', onClick: () => {
    if (wa) setTimeout(() => logActivitySheet(l, { type: 'whatsapp', onSaved: reload }), 800);
  } }, icon('whatsapp'), 'whatsapp');
  const mailBtn = h('a', { class: `action ${l.email ? '' : 'disabled'}`, href: l.email ? `mailto:${l.email}` : null, onClick: () => {
    if (l.email) setTimeout(() => logActivitySheet(l, { type: 'email', onSaved: reload }), 800);
  } }, icon('mail'), 'email');
  const logBtn = h('button', { class: 'action', type: 'button', onClick: () => logActivitySheet(l, { type: 'call', onSaved: reload }) }, icon('note'), 'log');
  who.append(h('div', { class: 'actions' }, callBtn, waBtn, mailBtn, logBtn));

  // contact
  const contactRows = [];
  if (phone) contactRows.push(h('div', { class: 'row' }, h('div', { class: 'row-body' }, h('div', { class: 'footnote secondary' }, 'phone'), h('a', { class: 'callout', href: `tel:${phone}`, onClick: noteCall }, phone)),
    h('button', { class: 'nav-btn', type: 'button', 'aria-label': 'Copy phone', onClick: () => copyText(phone) }, icon('copy'))));
  if (l.email) contactRows.push(h('div', { class: 'row' }, h('div', { class: 'row-body' }, h('div', { class: 'footnote secondary' }, 'email'), h('a', { class: 'callout ellipsis', href: `mailto:${l.email}` }, l.email)),
    h('button', { class: 'nav-btn', type: 'button', 'aria-label': 'Copy email', onClick: () => copyText(l.email) }, icon('copy'))));
  if (l.website) contactRows.push(h('div', { class: 'row' }, h('div', { class: 'row-body' }, h('div', { class: 'footnote secondary' }, 'website'),
    site ? h('a', { class: 'callout ellipsis', href: site, target: '_blank', rel: 'noopener noreferrer nofollow' }, l.website) : h('span', { class: 'callout' }, l.website))));
  if (contactRows.length) who.append(section(null, list(...contactRows)));

  // pipeline controls
  const stageRow = h('button', { class: 'row', type: 'button', onClick: async () => {
    const stages = state.meta.stages;
    const i = await actionSheet('Move to stage', stages.map((s) => ({ label: s.label })));
    if (i == null || stages[i].key === l.stage) return;
    try {
      await api(`/leads/${l.id}`, { method: 'PATCH', body: { stage: stages[i].key } });
      toast(`Moved to ${stages[i].label}`);
      reload();
    } catch (e) { toast(e.message, 'error'); }
  } }, h('div', { class: 'row-body' }, h('div', { class: 'row-title' }, 'Stage')), h('div', { class: 'row-detail' }, stageLabel(l.stage)), chevron());

  const ownerRow = h('button', { class: 'row', type: 'button', onClick: async () => {
    if (!isManager()) {
      if (l.owner_id) return toast('Only a manager can reassign this lead.', 'error');
      try {
        await api(`/leads/${l.id}`, { method: 'PATCH', body: { owner_id: state.user.id } });
        toast('Assigned to you');
        reload();
      } catch (e) { toast(e.message, 'error'); }
      return;
    }
    const users = state.meta.users;
    const i = await actionSheet('Assign to', [...users.map((u) => ({ label: u.name })), { label: 'Unassigned', destructive: true }]);
    if (i == null) return;
    const owner_id = i === users.length ? null : users[i].id;
    try {
      await api(`/leads/${l.id}`, { method: 'PATCH', body: { owner_id } });
      toast('Owner updated');
      reload();
    } catch (e) { toast(e.message, 'error'); }
  } }, h('div', { class: 'row-body' }, h('div', { class: 'row-title' }, 'Owner')), h('div', { class: 'row-detail' }, l.owner_name || (isManager() ? 'Unassigned' : 'Unassigned · tap to take')), chevron());

  const followRow = h('button', { class: 'row', type: 'button', onClick: () => {
    const picker = followupPicker(l.next_followup_at);
    openSheet({
      title: 'Follow-up',
      doneLabel: 'Save',
      content: h('div', { class: 'mt8' }, picker.el),
      onDone: async () => {
        try {
          await api(`/leads/${l.id}`, { method: 'PATCH', body: { next_followup_at: picker.get() } });
          toast('Follow-up saved');
          reload();
        } catch (e) { toast(e.message, 'error'); return false; }
      },
    });
  } }, h('div', { class: 'row-body' }, h('div', { class: 'row-title' }, 'Next follow-up')), h('div', { class: 'row-detail' }, l.next_followup_at ? fmtDateTime(l.next_followup_at) : 'None'), chevron());

  who.append(section('Pipeline', list(stageRow, ownerRow, followRow,
    h('div', { class: 'row' }, h('div', { class: 'row-body' }, h('div', { class: 'row-title' }, 'Contact attempts')),
      h('div', { class: 'row-detail' }, `${l.call_count} calls · ${l.message_count} msgs`)))));

  // form answers
  const answers = Object.entries(l.answers || {});
  if (answers.length) {
    story.append(section('Form answers', list(...answers.map(([k, v]) => h('div', { class: 'row stack' }, h('div', { class: 'k' }, k), h('div', { class: 'v' }, v))))));
  }

  // score
  story.append(section(`Score · ${l.score}/100`, h('div', { class: 'card' },
    l.score_reasons.length
      ? l.score_reasons.map((r) => h('div', { class: 'reason' }, h('span', { class: `p ${r.points > 0 ? 'plus' : 'minus'}` }, `${r.points > 0 ? '+' : ''}${r.points}`), h('span', {}, r.text)))
      : h('div', { class: 'subhead secondary' }, 'No signals yet.')),
  { footer: 'Rule-based score from the form answers and call outcomes. Ask Claude for a deeper read of the answers.' }));

  // timeline
  const items = l.activities.map((a) => {
    const [ic, bg] = TYPE_STYLE[a.type] || ['note', 'bg-gray'];
    let title = a.type === 'whatsapp' ? 'WhatsApp' : a.type.charAt(0).toUpperCase() + a.type.slice(1);
    if (a.type === 'stage_change') title = `Stage: ${stageLabel(a.meta?.from)} → ${stageLabel(a.meta?.to)}`;
    if (a.type === 'assignment') title = `Assigned to ${a.meta?.to ? ownerName(a.meta.to) : 'nobody'}`;
    if (a.outcome) title += ` · ${outcomeLabel(a.outcome)}`;
    return h('div', { class: 'tl-item' },
      h('div', { class: `tl-icon ${bg}` }, icon(ic)),
      h('div', { class: 'tl-body' },
        h('div', { class: 'tl-head' }, h('b', {}, title), h('span', { class: 'footnote secondary' }, relTime(a.created_at))),
        h('div', { class: 'footnote secondary' }, `${a.user_name || 'System'}${a.via === 'claude' ? ' via Claude' : a.via === 'local_ai' ? ' via Local AI' : a.via === 'online_ai' ? ' via Online AI' : ''} · ${fmtDateTime(a.created_at)}`),
        a.notes ? h('div', { class: 'tl-notes' }, a.notes) : null));
  });
  const recs = await leadRecordingsSection(l.id);
  if (recs) story.append(recs);
  story.append(section('History', items.length ? h('div', { class: 'list timeline' }, items) : h('div', { class: 'card subhead secondary' }, 'No activity yet. Tap Call to start.')));

  // details
  const detail = (k, v) => (v ? h('div', { class: 'row' }, h('div', { class: 'row-body' }, h('div', { class: 'row-title' }, k)), h('div', { class: 'row-detail wrap' }, String(v))) : null);
  more.append(section('Source', list(
    detail('Campaign', l.campaign_name), detail('Ad', l.ad_name), detail('Ad set', l.adset_name), detail('Ad campaign', l.source_campaign),
    detail('Form', l.form_name), detail('Platform', { ig: 'Instagram', fb: 'Facebook' }[l.platform] || l.platform),
    detail('Lead date', fmtDateTime(l.lead_created_at)), detail('Lead ID', `#${l.id}`),
  )));

  if (l.duplicates?.length) {
    more.append(section('Same person elsewhere', list(...l.duplicates.map((d) => h('a', { class: 'row', href: `#/lead/${d.id}` },
      h('div', { class: 'row-body' }, h('div', { class: 'row-title' }, d.full_name), h('div', { class: 'row-sub' }, `${d.campaign_name} · ${stageLabel(d.stage)}`)), chevron()))),
    { footer: 'Leads with the same phone or email.' }));
  }

  if (isAdmin()) {
    more.append(section(null, list(h('button', { class: 'row danger', type: 'button', onClick: async () => {
      if (!(await confirmAction('Delete this lead with its history and call recordings? This cannot be undone.', 'Delete Lead'))) return;
      try {
        await api(`/leads/${l.id}`, { method: 'DELETE' });
        toast('Lead deleted');
        navigate('/leads');
      } catch (e) { toast(e.message, 'error'); }
    } }, h('div', { class: 'row-body' }, h('div', { class: 'row-title' }, 'Delete Lead'))))));
  }

  // more menu
  f.navbar.querySelector('.navbar-right button').addEventListener('click', async () => {
    const opts = [
      { label: 'Log activity', onClick: () => logActivitySheet(l, { onSaved: reload }) },
      { label: 'Add note', onClick: () => logActivitySheet(l, { type: 'note', onSaved: reload }) },
      { label: 'Mark as Won', onClick: () => setStage('won') },
      { label: 'Mark as Lost', destructive: true, onClick: () => setStage('lost') },
      { label: 'Mark as Junk', destructive: true, onClick: () => setStage('junk') },
    ];
    await actionSheet(l.full_name, opts);
  });
  async function setStage(stage) {
    try {
      await api(`/leads/${l.id}`, { method: 'PATCH', body: { stage } });
      toast(`Marked ${stageLabel(stage)}`);
      reload();
    } catch (e) { toast(e.message, 'error'); }
  }

  return f.el;
}
