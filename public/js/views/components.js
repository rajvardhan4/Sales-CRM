// Reusable CRM pieces: lead rows, chips, and the "Log activity" sheet.
import { api, state, stageLabel, outcomeLabel } from '../api.js';
import { h, icon, chevron, avatar, relTime, fmtDateTime, isOverdue, openSheet, toast, scoreRing } from '../ui.js';

export function stageChip(stage) {
  return h('span', { class: `chip st-${stage}` }, stageLabel(stage));
}
export function scoreChip(label, score) {
  const text = { hot: 'Hot', warm: 'Warm', cold: 'Cold' }[label] || label;
  return h('span', { class: `chip ${label}` }, label === 'hot' ? icon('flame') : null, `${text} ${score ?? ''}`.trim());
}

export const dueTitle = (group, n) => `${group === 'followup' ? 'Follow-up due' : 'Tried, not connected'} (${n})`;

export function leadRow(l, { showFollowup = false } = {}) {
  const sub = [];
  if (l.due_group === 'not_connected') {
    const tried = l.last_contacted_at && (!l.tapped_at || new Date(l.last_contacted_at) >= new Date(l.tapped_at));
    sub.push(tried ? `${outcomeLabel(l.last_outcome) || 'Tried'} · ${relTime(l.last_contacted_at)}` : `Call tried · ${relTime(l.tapped_at || l.last_contacted_at)}`);
    if (l.next_followup_at) sub.push(`next ${fmtDateTime(l.next_followup_at)}`);
  } else if (showFollowup && l.next_followup_at) sub.push(`${isOverdue(l.next_followup_at) ? 'Overdue · ' : ''}${fmtDateTime(l.next_followup_at)}`);
  else if (l.last_contacted_at) sub.push(`${outcomeLabel(l.last_outcome) || 'Contacted'} · ${relTime(l.last_contacted_at)}`);
  else sub.push(`New lead · ${relTime(l.lead_created_at || l.created_at)}`);
  const site = (l.website || '').replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/$/, '');
  return h('a', { class: 'row with-avatar', href: `#/lead/${l.id}` },
    avatar(l.full_name),
    h('div', { class: 'row-body' },
      h('div', { class: 'row-title' }, l.full_name),
      h('div', { class: 'row-sub' }, sub.join(' · ')),
      h('div', { class: 'hstack mt8 wrap' }, stageChip(l.stage), site ? h('span', { class: 'caption secondary ellipsis' }, site) : null)),
    // wide screens only (see .lead-more in app.css)
    h('div', { class: 'lead-more' }, h('div', { class: 'ellipsis' }, l.phone || l.email || '—'), h('div', { class: 'caption secondary ellipsis' }, l.owner_name || 'Unassigned')),
    h('div', { class: 'lead-more ad' }, h('div', { class: 'ellipsis' }, l.ad_name || l.campaign_name || '—'), h('div', { class: 'caption secondary' }, `${l.call_count} calls · ${l.message_count} msgs`)),
    scoreRing(l.score, l.score_label),
    chevron());
}

// ---------- follow-up picker ----------
function localInputValue(d) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function presetDate(kind) {
  const d = new Date();
  if (kind === '2h') return new Date(d.getTime() + 2 * 3600000);
  const at = (days, hour) => {
    const x = new Date(d);
    x.setDate(x.getDate() + days);
    x.setHours(hour, 0, 0, 0);
    return x;
  };
  if (kind === 'eve') return at(0, 18);
  if (kind === 'tom') return at(1, 11);
  if (kind === '3d') return at(3, 11);
  if (kind === '1w') return at(7, 11);
  return null;
}

export function followupPicker(initial) {
  let value = initial ? new Date(initial) : null;
  const input = h('input', { type: 'datetime-local', value: value ? localInputValue(value) : '' });
  const presets = [['none', 'None'], ['2h', 'In 2 hours'], ['eve', 'This evening'], ['tom', 'Tomorrow'], ['3d', 'In 3 days'], ['1w', 'Next week']];
  const buttons = presets.map(([k, label]) => h('button', { type: 'button', class: 'pill', onClick: () => {
    value = k === 'none' ? null : presetDate(k);
    input.value = value ? localInputValue(value) : '';
    buttons.forEach((b) => b.classList.remove('on'));
    buttons[presets.findIndex((p) => p[0] === k)].classList.add('on');
  } }, label));
  input.addEventListener('change', () => {
    value = input.value ? new Date(input.value) : null;
    buttons.forEach((b) => b.classList.remove('on'));
  });
  const el = h('div', {},
    h('div', { class: 'pills' }, buttons),
    h('div', { class: 'list mt8' }, h('div', { class: 'field-row' }, h('label', {}, 'Date & time'), input)));
  return { el, get: () => (value ? value.toISOString() : null) };
}

// ---------- log activity sheet ----------
const TYPE_OPTIONS = [
  ['call', 'Call', 'phone'],
  ['whatsapp', 'WhatsApp', 'whatsapp'],
  ['email', 'Email', 'mail'],
  ['note', 'Note', 'note'],
];
const OUTCOMES_FOR = {
  call: ['no_answer', 'busy', 'switched_off', 'connected', 'callback', 'interested', 'meeting_booked', 'not_interested', 'not_qualified', 'wrong_number'],
  whatsapp: ['sent', 'replied', 'interested', 'meeting_booked', 'not_interested'],
  email: ['sent', 'replied', 'interested', 'meeting_booked', 'not_interested'],
  note: [],
};

export function logActivitySheet(lead, { type = 'call', onSaved } = {}) {
  let current = type;
  let outcome = null;
  const seg = h('div', { class: 'segmented' });
  const outcomesWrap = h('div');
  const notes = h('textarea', { placeholder: 'What happened? (optional)', maxlength: '5000', rows: '3' });
  const picker = followupPicker(lead.next_followup_at && !isOverdue(lead.next_followup_at) ? lead.next_followup_at : null);
  let pickerTouched = false;
  picker.el.addEventListener('click', () => { pickerTouched = true; });
  picker.el.addEventListener('change', () => { pickerTouched = true; });

  function drawOutcomes() {
    const keys = OUTCOMES_FOR[current];
    outcome = null;
    outcomesWrap.replaceChildren(keys.length
      ? h('section', { class: 'section' }, h('div', { class: 'section-header' }, 'Outcome'),
        h('div', { class: 'options' }, keys.map((k) => h('button', { type: 'button', class: 'option', dataset: { k }, onClick: (e) => {
          outcome = k;
          outcomesWrap.querySelectorAll('.option').forEach((b) => b.classList.toggle('on', b === e.currentTarget));
        } }, outcomeLabel(k)))))
      : null);
  }
  function drawSeg() {
    seg.replaceChildren(...TYPE_OPTIONS.map(([k, label]) => h('button', { type: 'button', class: k === current ? 'on' : '', onClick: () => { current = k; drawSeg(); drawOutcomes(); } }, label)));
  }
  drawSeg();
  drawOutcomes();

  const content = h('div', {},
    h('div', { class: 'hstack mt8' }, avatar(lead.full_name), h('div', { class: 'grow' }, h('div', { class: 'headline ellipsis' }, lead.full_name), h('div', { class: 'footnote secondary' }, lead.phone || lead.email || ''))),
    h('div', { class: 'mt16' }, seg),
    outcomesWrap,
    h('section', { class: 'section' }, h('div', { class: 'section-header' }, 'Notes'), h('div', { class: 'list' }, h('div', { class: 'field-row' }, notes))),
    h('section', { class: 'section' }, h('div', { class: 'section-header' }, 'Next follow-up'), picker.el,
      h('div', { class: 'section-footer' }, 'The lead will show up in "Today" at this time.')));

  openSheet({
    title: 'Log Activity',
    content,
    doneLabel: 'Save',
    onDone: async () => {
      if (current !== 'note' && !outcome) {
        toast('Pick an outcome first', 'error');
        return false;
      }
      if (current === 'note' && !notes.value.trim()) {
        toast('Write a note first', 'error');
        return false;
      }
      try {
        const body = { type: current, outcome, notes: notes.value.trim() || null };
        const f = picker.get();
        if (pickerTouched || f) body.next_followup_at = f;
        const r = await api(`/leads/${lead.id}/activities`, { method: 'POST', body });
        toast(r.stage && r.stage !== lead.stage ? `Saved · moved to ${stageLabel(r.stage)}` : 'Saved');
        onSaved?.();
        return true;
      } catch (e) {
        toast(e.message, 'error');
        return false;
      }
    },
  });
}

export function ownerName(id) {
  return state.meta?.users.find((u) => u.id === id)?.name || 'Unassigned';
}
