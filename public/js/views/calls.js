// Call recordings: upload, list, detail (audio + transcript + AI verdict) and the admin setup page.
import { api, isAdmin, isManager } from '../api.js';
import { h, icon, chevron, toast, openSheet, actionSheet, confirmAction, emptyState, fmtDateTime, relTime, copyText, avatar, passwordField } from '../ui.js';
import { frame, section, list } from './frame.js';
import { navigate, rerender, replaceHash } from '../app.js';

const AUDIO_ACCEPT = '.mp3,.m4a,.mp4,.aac,.wav,.amr,.awb,.ogg,.opus,.oga,.3gp,.3gpp,.flac,.webm,audio/*';
const MAX_BYTES = 60 * 1024 * 1024;

export const VERDICTS = {
  hot: ['Hot', 'v-hot'],
  follow_up: ['Follow up', 'v-follow'],
  not_interested: ['Not interested', 'v-no'],
  no_answer: ['No conversation', 'v-gray'],
  wrong_number: ['Wrong number', 'v-gray'],
  unclear: ['Unclear', 'v-gray'],
};
const STATUS = {
  pending: 'Waiting for transcription',
  transcribing: 'Transcribing…',
  transcribed: 'Transcribed · AI pending',
  analyzing: 'AI is reviewing…',
  done: 'Done',
  failed: 'Failed',
};

export function verdictChip(v) {
  if (!v) return null;
  const [label, cls] = VERDICTS[v] || [v, 'v-gray'];
  return h('span', { class: `chip ${cls}` }, v === 'hot' ? icon('flame') : null, label);
}

function statusLine(r) {
  if (r.status === 'done') return r.summary ? r.summary.split('\n')[0] : 'Done';
  return r.error && r.status !== 'pending' ? `${STATUS[r.status] || r.status} · ${r.error}` : STATUS[r.status] || r.status;
}

function recordingRow(r) {
  const who = r.lead_name || r.phone || 'Unknown number';
  const when = r.called_at || r.created_at;
  return h('a', { class: 'row with-avatar', href: `#/calls/${r.id}` },
    avatar(r.lead_name || '?'),
    h('div', { class: 'row-body' },
      h('div', { class: 'row-title' }, who),
      h('div', { class: 'row-sub ellipsis' }, statusLine(r)),
      h('div', { class: 'hstack mt8 wrap all-lines' },
        verdictChip(r.verdict),
        r.is_test ? h('span', { class: 'chip v-gray' }, 'Test') : null,
        r.source === 'auto' || r.source === 'drive' ? h('span', { class: 'chip v-gray' }, r.source === 'drive' ? 'Drive' : 'Auto') : null,
        !r.lead_id && !r.is_test ? h('span', { class: 'chip overdue' }, 'No lead matched') : null,
        r.status === 'failed' ? h('span', { class: 'chip overdue' }, 'Failed') : null,
        h('span', { class: 'caption secondary' }, `${fmtDateTime(when)}${r.duration_sec ? ` · ${Math.round(r.duration_sec / 60) || '<1'} min` : ''}`))),
    chevron());
}

// ---------------- list + upload ----------------
export async function recordingsView(q = {}) {
  const f = frame({ title: 'Call Recordings', back: { href: '#/settings', label: 'Settings' },
    right: isAdmin() ? h('a', { class: 'nav-btn', href: '#/settings/calls' }, 'Setup') : null });
  if (!isManager()) {
    f.content.append(h('div', { class: 'card' }, 'Only managers and admins can see call recordings.'));
    return f.el;
  }
  let filter = ['all', 'unmatched', 'pending', 'failed', 'hot'].includes(q.filter) ? q.filter : 'all';

  // upload card
  const fileInput = h('input', { type: 'file', accept: AUDIO_ACCEPT, multiple: true, class: 'sr-only', id: 'rec-files' });
  const fileLabel = h('span', { class: 'row-detail' }, 'Choose…');
  const phone = h('input', { type: 'tel', placeholder: 'Only if not in the file name', maxlength: '20', autocomplete: 'off' });
  const test = h('input', { type: 'checkbox' });
  const upBtn = h('button', { class: 'btn mt16', type: 'button' }, icon('upload'), 'Upload');
  const result = h('div');
  fileInput.addEventListener('change', () => {
    const n = fileInput.files.length;
    fileLabel.textContent = n === 0 ? 'Choose…' : n === 1 ? fileInput.files[0].name : `${n} files`;
  });
  upBtn.addEventListener('click', async () => {
    const files = [...fileInput.files];
    if (!files.length) return toast('Choose recording files first', 'error');
    if (files.length > 20) return toast('Max 20 files at a time', 'error');
    const big = files.find((x) => x.size > MAX_BYTES);
    if (big) return toast(`${big.name} is larger than 60 MB`, 'error');
    const fd = new FormData();
    files.forEach((x) => fd.append('files', x, x.name));
    fd.append('modified', JSON.stringify(files.map((x) => x.lastModified || 0)));
    if (phone.value.trim()) fd.append('phone', phone.value.trim());
    fd.append('test', test.checked ? '1' : '0');
    upBtn.disabled = true;
    upBtn.replaceChildren(icon('upload'), 'Uploading…');
    try {
      const r = await api('/calls/recordings', { method: 'POST', form: fd });
      const skipped = files.length - r.results.length;
      const created = r.results.filter((x) => x.status === 'created');
      result.replaceChildren(section('Uploaded', list(...r.results.map((x) => h(x.id ? 'a' : 'div', { class: 'row', href: x.id ? `#/calls/${x.id}` : null },
        h('div', { class: 'row-body' }, h('div', { class: 'row-title ellipsis' }, x.file),
          h('div', { class: 'row-sub' }, x.status === 'duplicate' ? 'Already uploaded earlier'
            : x.status === 'error' ? x.error
              : x.lead ? `Matched: ${x.lead.name}` : x.phone ? `${x.phone} · no lead with this number` : 'No number found — open it to pick the lead')),
        x.id ? chevron() : null))),
      { footer: skipped > 0 ? `${skipped} file(s) skipped: not an audio file.` : 'Transcript and AI review follow in a few minutes.' }));
      toast(`${created.length} recording(s) added`);
      fileInput.value = '';
      fileLabel.textContent = 'Choose…';
      phone.value = '';
      refresh();
    } catch (e) { toast(e.message, 'error'); } finally {
      upBtn.disabled = false;
      upBtn.replaceChildren(icon('upload'), 'Upload');
    }
  });
  f.content.append(section('Upload recordings', h('div', {},
    list(
      h('label', { class: 'row', for: 'rec-files' }, h('div', { class: 'row-body' }, h('div', { class: 'row-title' }, 'Audio files')), fileLabel, chevron(), fileInput),
      h('div', { class: 'field-row' }, h('label', {}, 'Number'), phone),
      h('div', { class: 'field-row' }, h('label', {}, 'Test only'), h('div', { class: 'grow' }), h('label', { class: 'switch' }, test, h('span')))),
    upBtn), { footer: 'Phone recordings usually have the customer number in the file name, so they match leads automatically. "Test only" runs transcription + AI but does not write on the lead.' }), result);

  // filter + list
  const seg = h('div', { class: 'segmented mt16' }, [['all', 'All'], ['hot', 'Hot'], ['unmatched', 'No lead'], ['pending', 'In progress'], ['failed', 'Failed']]
    .map(([k, label]) => h('button', { type: 'button', class: k === filter ? 'on' : '', onClick: (e) => setFilter(k, e.currentTarget) }, label)));
  const listWrap = h('div');
  const skippedWrap = h('div');
  // The page must not move: the list changes in place and keeps enough height for the buttons to stay where they are.
  function setFilter(k, btn) {
    if (k === filter) return;
    filter = k;
    for (const b of seg.children) b.classList.toggle('on', b === btn);
    replaceHash(`/calls${k === 'all' ? '' : `?filter=${k}`}`);
    listWrap.style.minHeight = `${Math.max(0, window.innerHeight - listWrap.getBoundingClientRect().top)}px`;
    listWrap.classList.add('stale');
    refresh();
  }
  f.content.append(skippedWrap, seg, listWrap);

  // Drive calls saved under a contact name: the admin picks the lead.
  async function showSkipped() {
    if (!isAdmin()) return;
    let calls;
    let contacts;
    try { ({ calls, contacts } = await api('/calls/skipped')); } catch { return; }
    const remove = async (c) => {
      const same = calls.filter((x) => x.contact === c.contact);
      let ids = null;
      await actionSheet(`Remove from the CRM? The recording stays in Google Drive. "${c.contact}" · ${fmtDateTime(c.called_at)}`, [
        { label: 'Delete This Call', destructive: true, onClick: () => { ids = [c.file_id]; } },
        ...(same.length > 1 ? [{ label: `Delete All ${same.length} from "${c.contact}"`, destructive: true, onClick: () => { ids = same.map((x) => x.file_id); } }] : []),
      ]);
      if (!ids) return;
      try {
        const r = await api('/calls/skipped/dismiss', { method: 'POST', body: { file_ids: ids } });
        toast(r.removed === 1 ? 'Call deleted' : `${r.removed} calls deleted`);
      } catch (e) { toast(e.message, 'error'); }
      showSkipped();
    };
    const link = (c) => pickLeadSheet({ phone: c.contact }, () => { showSkipped(); refresh(); },
      (leadId) => api('/calls/skipped', { method: 'POST', body: { file_id: c.file_id, lead_id: leadId } }));
    skippedWrap.replaceChildren(h('div', {}, calls.length ? section(`Calls not linked to a lead (${calls.length})`, list(...calls.map((c) => h('div', { class: 'row' },
      h('div', { class: 'row-body' }, h('div', { class: 'row-title ellipsis' }, c.contact), h('div', { class: 'row-sub' }, fmtDateTime(c.called_at))),
      h('button', { type: 'button', class: 'btn small tinted', onClick: () => link(c) }, 'Choose Lead'),
      h('button', { type: 'button', class: 'icon-btn danger', 'aria-label': `Delete call from ${c.contact}`, onClick: () => remove(c) }, icon('trash'))))),
    { footer: 'These calls are in Drive, but the file name has no number of a lead (the number is saved as a contact). Choose the lead once: new calls from the same contact then go to that lead by themselves. Delete personal calls: they leave this list, the file stays in Drive.' }) : null,
    contacts?.length ? section('Remembered contacts', list(...contacts.map((c) => h('button', { type: 'button', class: 'row', onClick: async () => {
      if (!(await confirmAction(`Stop sending calls from "${c.contact}" to ${c.lead_name}?`, 'Forget Contact'))) return;
      try { await api(`/calls/contacts/${c.id}`, { method: 'DELETE' }); toast('Forgotten'); showSkipped(); } catch (e) { toast(e.message, 'error'); }
    } }, h('div', { class: 'row-body' }, h('div', { class: 'row-title ellipsis' }, c.contact), h('div', { class: 'row-sub' }, `Calls go to ${c.lead_name}`)), chevron()))),
    { footer: 'Tap one to stop it.' }) : null));
  }

  let timer = null;
  let asked = 0;
  async function refresh() {
    clearTimeout(timer);
    const my = ++asked;
    let data;
    try {
      data = await api('/calls/recordings', { query: { filter, limit: 100 } });
    } catch (e) {
      if (my !== asked) return;
      listWrap.classList.remove('stale');
      listWrap.replaceChildren(h('div', { class: 'card mt16' }, e.message));
      return;
    }
    if (my !== asked) return; // another filter was pressed meanwhile
    listWrap.classList.remove('stale');
    listWrap.replaceChildren(data.recordings.length
      ? section(`${data.total} recording${data.total === 1 ? '' : 's'}`, list(...data.recordings.map(recordingRow)))
      : emptyState('tray', 'No recordings here', filter === 'all' ? 'Upload call recordings from the phone to get transcripts and an AI verdict.' : null));
    const busy = data.recordings.some((r) => ['pending', 'transcribing', 'transcribed', 'analyzing'].includes(r.status) && !r.error);
    if (busy) timer = setTimeout(() => { if (listWrap.isConnected) refresh(); }, 15000);
  }
  // Both before the page shows, so that "back" finds the same height to scroll to.
  await Promise.all([refresh(), showSkipped()]);
  return f.el;
}

// ---------------- detail ----------------
/** Search a lead and pick it. `save(leadId)` stores the choice (default: link recording rec.id). */
function pickLeadSheet(rec, onPicked, save = (leadId) => api(`/calls/recordings/${rec.id}`, { method: 'PATCH', body: { lead_id: leadId } })) {
  const q = h('input', { type: 'search', placeholder: 'Name, phone or email', value: rec.phone || '', autocomplete: 'off' });
  const results = h('div', { class: 'list mt8' });
  let seq = 0;
  const find = (term) => api('/leads', { query: { q: term.replace(/^\+?91/, ''), limit: 15 } });
  async function search(first = false) {
    const my = ++seq;
    const term = q.value.trim();
    try {
      let r = await find(term.length < 2 ? '' : term);
      // Contact names are rarely the exact lead name ("Arjun I" for Arjun): try the words, then show all leads.
      if (first === true && !r.leads.length) {
        for (const word of [...term.split(/\s+/).filter((w) => w.length > 2).sort((a, b) => b.length - a.length).slice(0, 4), '']) {
          r = await find(word);
          if (my !== seq) return;
          if (r.leads.length) { q.value = word; break; }
        }
      }
      if (my !== seq) return;
      results.replaceChildren(...(r.leads.length ? r.leads.map((l) => h('button', { type: 'button', class: 'row with-avatar', onClick: async () => {
        try {
          const saved = await save(l.id);
          toast(saved?.remembered ? `Linked. New calls from this contact go to ${l.full_name}.` : `Linked to ${l.full_name}`);
          sheet.close();
          onPicked(saved);
        } catch (e) { toast(e.message, 'error'); }
      } }, avatar(l.full_name), h('div', { class: 'row-body' }, h('div', { class: 'row-title' }, l.full_name), h('div', { class: 'row-sub' }, [l.phone, l.campaign_name].filter(Boolean).join(' · ')))))
        : [h('div', { class: 'row' }, h('div', { class: 'row-body secondary' }, 'No leads found'))]));
    } catch (e) { toast(e.message, 'error'); }
  }
  let t;
  q.addEventListener('input', () => { clearTimeout(t); t = setTimeout(search, 250); });
  const sheet = openSheet({ title: 'Link to Lead', content: h('div', {}, h('div', { class: 'search mt8' }, icon('search'), q), results) });
  search(true);
}

function aiBy(by) {
  if (!by) return null;
  if (by === 'rule') return 'No clear talk in the recording (no AI needed)';
  if (by.startsWith('online')) return 'By online AI (Groq)';
  if (by.startsWith('local')) return `By local AI${by.includes(':') ? ` (${by.slice(by.indexOf(':') + 1)})` : ''}`;
  return 'By Claude';
}

export async function recordingView(id) {
  const r = await api(`/calls/recordings/${id}`);
  const title = r.lead_name || r.phone || 'Recording';
  const f = frame({ title, back: { href: '#/calls', label: 'Recordings' }, largeTitle: false });
  const a = r.analysis;

  f.content.append(h('div', { class: 'profile' },
    avatar(r.lead_name || '?', 'lg'),
    h('h1', { class: 'title1' }, title),
    h('div', { class: 'subhead secondary mt8' }, [fmtDateTime(r.called_at || r.created_at), r.duration_sec ? `${Math.floor(r.duration_sec / 60)}:${String(r.duration_sec % 60).padStart(2, '0')} min` : null, r.is_test ? 'Test upload' : null].filter(Boolean).join(' · ')),
    h('div', { class: 'chips' }, verdictChip(r.verdict), a ? h('span', { class: 'chip v-gray' }, `Interest ${a.interest}/100`) : null,
      r.status !== 'done' ? h('span', { class: `chip ${r.status === 'failed' ? 'overdue' : 'v-gray'}` }, STATUS[r.status] || r.status) : null)));

  if (r.error) f.content.append(h('div', { class: 'notice mt16' }, r.error));

  // audio
  if (!r.audio_deleted_at) {
    f.content.append(section('Recording', h('div', { class: 'card' },
      h('audio', { class: 'rec-audio', controls: true, preload: 'none', src: `/api/calls/recordings/${r.id}/audio` }),
      h('div', { class: 'footnote secondary mt8 ellipsis' }, r.file_name))));
  }

  // AI verdict
  if (a) {
    const bullets = (title2, items) => (items?.length ? h('div', { class: 'mt8' }, h('div', { class: 'footnote secondary' }, title2), h('ul', { class: 'rec-list' }, items.map((x) => h('li', {}, x)))) : null);
    f.content.append(section('AI review', h('div', { class: 'card' },
      h('div', { class: 'rec-summary' }, a.summary),
      bullets('Key points', a.key_points),
      bullets('Objections', a.objections),
      a.next_step ? h('div', { class: 'mt8' }, h('div', { class: 'footnote secondary' }, 'Next step'), h('b', {}, a.next_step)) : null),
    { footer: [aiBy(a.by), r.activity_id ? 'Logged on the lead’s history with the follow-up date.' : r.is_test ? 'Test upload: not logged on any lead.' : r.lead_id ? '' : 'Link a lead to log this call on it.'].filter(Boolean).join(' · ') }));
  }

  // lead link
  const leadRow = r.lead_id
    ? h('a', { class: 'row with-icon', href: `#/lead/${r.lead_id}` }, h('div', { class: 'row-icon bg-blue' }, icon('person')),
      h('div', { class: 'row-body' }, h('div', { class: 'row-title' }, r.lead_name), h('div', { class: 'row-sub' }, r.match_status === 'manual' ? 'Linked by hand' : r.match_status === 'contact' ? 'Matched by saved contact' : r.match_status === 'time' ? 'Matched by the time of the Call button' : r.match_status === 'multiple' ? 'Matched by number (number is on more than one lead)' : 'Matched by phone number')),
      chevron())
    : h('div', { class: 'row' }, h('div', { class: 'row-body' }, h('div', { class: 'row-title' }, 'No lead linked'),
      h('div', { class: 'row-sub' }, r.phone ? `${r.phone} is not on any lead` : 'No phone number in the file name')));
  const actions = [];
  if (!r.activity_id) actions.push(h('button', { class: 'row', type: 'button', onClick: () => pickLeadSheet(r, rerender) },
    h('div', { class: 'row-body' }, h('div', { class: 'row-title link' }, r.lead_id ? 'Change lead…' : 'Link to a lead…'))));
  if (r.status === 'failed' || (r.status === 'transcribed' && r.error) || r.status === 'done') {
    actions.push(h('button', { class: 'row', type: 'button', onClick: async () => {
      if (r.status === 'done' && !(await confirmAction('Run the AI review again on this transcript?', 'Run Again'))) return;
      try {
        await api(`/calls/recordings/${r.id}/retry`, { method: 'POST' });
        toast('Started again');
        rerender();
      } catch (e) { toast(e.message, 'error'); }
    } }, h('div', { class: 'row-body' }, h('div', { class: 'row-title link' }, r.status === 'failed' && !r.transcript ? 'Retry transcription' : 'Run AI review again'))));
  }
  f.content.append(section('Lead', list(leadRow, ...actions)));

  // transcript
  const words = h('div', { class: 'card rec-transcript' }, r.transcript);
  const other = r.transcript && r.transcript_original ? h('button', { class: 'section-action', type: 'button', onClick: () => {
    const showOriginal = other.textContent === 'Original';
    words.textContent = showOriginal ? r.transcript_original : r.transcript;
    other.textContent = showOriginal ? 'Hinglish' : 'Original';
  } }, 'Original') : null;
  f.content.append(section('Transcript', r.transcript
    ? words
    : h('div', { class: 'card subhead secondary' }, r.status === 'failed' ? 'Transcription failed.' : 'Not transcribed yet. This happens automatically in a few minutes.'),
  { action: other, footer: r.language ? `Language detected: ${r.language} · speech-to-text by Whisper. Unclear words can be wrong — the audio is the proof.` : null }));

  if (isAdmin()) {
    f.content.append(section(null, list(h('button', { class: 'row danger', type: 'button', onClick: async () => {
      if (!(await confirmAction('Delete this recording, its audio and transcript? The note on the lead stays. This cannot be undone.', 'Delete'))) return;
      try {
        await api(`/calls/recordings/${r.id}`, { method: 'DELETE' });
        toast('Deleted');
        navigate('/calls');
      } catch (e) { toast(e.message, 'error'); }
    } }, h('div', { class: 'row-body' }, h('div', { class: 'row-title' }, 'Delete Recording'))))));
  }

  if (['pending', 'transcribing', 'transcribed', 'analyzing'].includes(r.status) && !r.error) {
    setTimeout(() => { if (f.el.isConnected && location.hash === `#/calls/${r.id}`) rerender(); }, 15000);
  }
  return f.el;
}

// ---------------- lead page section ----------------
export async function leadRecordingsSection(leadId) {
  if (!isManager()) return null;
  try {
    const data = await api('/calls/recordings', { query: { lead_id: leadId, limit: 20 } });
    if (!data.recordings.length) return null;
    return section('Call recordings', list(...data.recordings.map(recordingRow)));
  } catch { return null; }
}

// ---------------- admin setup ----------------
const ENGINE_NAME = { online: 'Online AI (Groq)', worker: 'Worker PC', local: 'Worker PC (Ollama)', claude: 'Claude' };

const statusRow = (title, sub, ok) => h('div', { class: 'row' },
  h('div', { class: 'row-body' }, h('div', { class: 'row-title' }, title), h('div', { class: 'row-sub' }, sub)),
  h('span', { class: `chip ${ok ? 'st-won' : 'overdue'}` }, ok ? 'Done' : 'To do'));

/** Runs fn with the button disabled; shows errors as a toast. */
const busy = (btn, fn) => async () => {
  btn.disabled = true;
  try { await fn(); } catch (e) { toast(e.message, 'error'); } finally { btn.disabled = false; }
};

export async function callSettingsView() {
  const f = frame({ title: 'Call Recording Setup', back: { href: '#/settings', label: 'Settings' } });
  if (!isAdmin()) {
    f.content.append(h('div', { class: 'card' }, 'Only admins can change call recording settings.'));
    return f.el;
  }
  const s = await api('/calls/settings');
  const d = s.drive || {};
  const o = s.online || {};
  const hasNumber = s.numbers.length > 0;
  const ready = d.connected && !d.last_error && o.key_set && hasNumber;

  // ---- status ----
  f.content.append(section('Status', list(
    statusRow('1 · Google Drive folder', d.connected ? `${d.folder_name} · ${d.last_error ? 'problem — see below' : d.last_check ? `checked ${relTime(new Date(d.last_check))}` : 'first check within 2 min'}` : 'Not connected', d.connected && !d.last_error),
    statusRow('2 · Online AI key', o.from_env ? 'Set on the server' : o.key_set ? `Saved (…${o.hint || ''})` : 'Not set', o.key_set),
    statusRow('3 · Company calling number', hasNumber ? s.numbers.map((n) => n.number).join(', ') : 'Not set', hasNumber)),
  { footer: ready
    ? 'Everything is set. New calls in the Drive folder reach the lead (transcript + verdict) in a few minutes.'
    : 'Finish the 3 steps below once. Then set up each sales phone (steps at the bottom).' }));

  // ---- 1. Google Drive folder ----
  const keyFile = h('input', { type: 'file', accept: '.json,application/json', class: 'sr-only', id: 'sa-key-file' });
  const keyName = h('span', { class: 'row-detail ellipsis' }, d.sa_email ? 'Saved — choose to replace' : 'Choose…');
  let keyJson = '';
  keyFile.addEventListener('change', async () => {
    const file = keyFile.files[0];
    keyJson = file ? await file.text() : '';
    keyName.textContent = file ? file.name : 'Choose…';
  });
  const folder = h('input', { type: 'url', placeholder: 'Paste the folder link', value: d.folder_id ? `https://drive.google.com/drive/folders/${d.folder_id}` : '', autocomplete: 'off' });
  const connect = h('button', { class: 'btn mt16', type: 'button' }, d.connected ? 'Save' : 'Connect Drive');
  connect.addEventListener('click', busy(connect, async () => {
    if (!d.sa_email && !keyJson) throw new Error('Choose the key file (.json) first');
    await api('/calls/drive', { method: 'PUT', body: { folder: folder.value.trim(), ...(keyJson ? { service_account: keyJson } : {}) } });
    toast('Drive folder connected');
    rerender();
  }));
  const driveForm = h('div', {},
    list(
      h('label', { class: 'row', for: 'sa-key-file' }, h('div', { class: 'row-body' }, h('div', { class: 'row-title' }, 'Google key file')), keyName, chevron(), keyFile),
      h('div', { class: 'field-row' }, h('label', {}, 'Folder link'), folder)),
    connect);
  const checkNow = h('button', { class: 'btn small tinted', type: 'button' }, icon('waveform'), 'Check Now');
  checkNow.addEventListener('click', busy(checkNow, async () => { await api('/calls/check-now', { method: 'POST' }); toast('Checked'); rerender(); }));
  const change = h('button', { class: 'btn small gray', type: 'button' }, 'Change');
  const disconnect = h('button', { class: 'btn small gray', type: 'button' }, 'Disconnect');
  disconnect.addEventListener('click', busy(disconnect, async () => {
    if (!(await confirmAction('Stop taking recordings from this Drive folder? Recordings already in the CRM stay.', 'Disconnect'))) return;
    await api('/calls/drive', { method: 'DELETE' });
    rerender();
  }));
  if (d.connected) {
    driveForm.hidden = true;
    change.addEventListener('click', () => { driveForm.hidden = !driveForm.hidden; });
  }
  const saRow = d.sa_email ? h('div', { class: 'row' },
    h('div', { class: 'row-body' }, h('div', { class: 'row-title' }, 'Shared with'), h('div', { class: 'row-sub ellipsis' }, d.sa_email)),
    h('button', { class: 'nav-btn', type: 'button', 'aria-label': 'Copy email', onClick: () => copyText(d.sa_email) }, icon('copy'))) : null;
  f.content.append(section('1 · Google Drive folder', h('div', { class: 'vstack' },
    d.last_error ? h('div', { class: 'notice' }, d.last_error) : null,
    d.connected ? list(
      h('div', { class: 'row' }, h('div', { class: 'row-body' }, h('div', { class: 'row-title' }, d.folder_name),
        h('div', { class: 'row-sub' }, `${d.fetched} calls taken${d.last_check ? ` · checked ${relTime(new Date(d.last_check))}` : ''}`)),
      h('span', { class: `chip ${d.last_error ? 'overdue' : 'st-won'}` }, d.last_error ? 'Problem' : 'On')),
      saRow) : saRow ? list(saRow) : null,
    d.connected ? h('div', { class: 'hstack' }, checkNow, change, disconnect) : null,
    driveForm),
  { footer: 'The phones upload call recordings into this Drive folder; the CRM takes new ones every 2 minutes and can read only this folder. The key file and folder are made once in Google Cloud — see docs/COMPANY_SETUP.md.' }));

  // ---- 2. Online AI key ----
  const keyIn = h('input', { type: 'password', placeholder: o.key_set ? 'Paste a new key to replace' : 'gsk_…', autocomplete: 'off' });
  const saveKey = h('button', { class: 'btn mt16', type: 'button' }, 'Save Key');
  saveKey.addEventListener('click', busy(saveKey, async () => {
    if (!keyIn.value.trim()) throw new Error('Paste the Groq key first');
    await api('/calls/online-key', { method: 'PUT', body: { key: keyIn.value.trim() } });
    toast('Key saved');
    rerender();
  }));
  const removeKey = h('button', { class: 'btn small gray mt8', type: 'button' }, 'Remove Key');
  removeKey.addEventListener('click', busy(removeKey, async () => {
    if (!(await confirmAction('Remove the online AI key? New calls then wait until a key is added.', 'Remove'))) return;
    await api('/calls/online-key', { method: 'DELETE' });
    rerender();
  }));
  const st = o.status;
  f.content.append(section('2 · Online AI key (free)', h('div', { class: 'vstack' },
    st && st.ok === false && st.error ? h('div', { class: 'notice' }, st.error) : null,
    o.unreadable ? h('div', { class: 'notice' }, 'The saved key cannot be read any more (SETTINGS_SECRET or DB_PASSWORD changed). Paste it again.') : null,
    o.from_env
      ? list(h('div', { class: 'row' }, h('div', { class: 'row-body' }, h('div', { class: 'row-title' }, 'Groq API key'),
        h('div', { class: 'row-sub' }, 'Set on the server (GROQ_API_KEY)')), h('span', { class: 'chip st-won' }, 'On')))
      : h('div', {}, list(h('div', { class: 'field-row' }, h('label', {}, 'Groq key'), passwordField(keyIn))), saveKey, o.key_set ? removeKey : null)),
  { footer: 'Turns each call into text and writes the verdict, from this server — no PC needed. Free key: console.groq.com → API Keys → Create. Audio and transcripts are sent to Groq; the free plan has a daily limit.' }));

  // ---- 3. numbers + advanced (one Save) ----
  const rows = [];
  const numbersList = h('div', { class: 'list' });
  function addRow(n = { number: '', label: '' }) {
    if (rows.length >= 5) return toast('Max 5 numbers', 'error');
    const num = h('input', { type: 'tel', value: n.number, placeholder: '+91 98xxxxxxxx', maxlength: '20', autocomplete: 'off' });
    const label = h('input', { value: n.label || '', placeholder: 'Label, e.g. Office SIM', maxlength: '40', autocomplete: 'off' });
    const row = h('div', { class: 'field-row' }, num, label, h('button', { class: 'nav-btn', type: 'button', 'aria-label': 'Remove number', onClick: () => {
      rows.splice(rows.findIndex((x) => x.row === row), 1);
      row.remove();
    } }, icon('xCircle')));
    rows.push({ row, num, label });
    numbersList.append(row);
  }
  s.numbers.forEach(addRow);
  if (!s.numbers.length) addRow();
  const keep = h('select', {}, [[7, '7 days'], [30, '30 days'], [90, '90 days'], [365, '1 year'], [0, 'Forever']].map(([v, l]) => h('option', { value: v }, l)));
  keep.value = String(s.keep_audio_days);
  const onlyLeads = h('input', { type: 'checkbox', checked: s.auto_only_leads });
  const engine = h('select', {}, [['auto', 'Auto'], ['online', 'Online AI'], ['local', 'Worker PC (Ollama)'], ['claude', 'Claude (paid)']].map(([v, l]) => h('option', { value: v }, l)));
  engine.value = s.ai_engine || 'auto';
  const sttBy = h('select', {}, [['auto', 'Auto'], ['online', 'Online AI'], ['worker', 'Worker PC']].map(([v, l]) => h('option', { value: v }, l)));
  sttBy.value = s.transcribe_by || 'auto';
  const sttLang = h('select', {}, [['', 'Auto-detect'], ['hi', 'Hindi'], ['en', 'English']].map(([v, l]) => h('option', { value: v }, l)));
  sttLang.value = s.stt_language || '';
  const saveSettings = async (btn) => {
    const numbers = rows.map((x) => ({ number: x.num.value.trim(), label: x.label.value.trim() })).filter((x) => x.number);
    await busy(btn, async () => {
      await api('/calls/settings', { method: 'PUT', body: { numbers, keep_audio_days: Number(keep.value), auto_only_leads: onlyLeads.checked, ai_engine: engine.value, transcribe_by: sttBy.value, stt_language: sttLang.value } });
      toast('Saved');
      rerender();
    })();
  };
  const saveNumbers = h('button', { class: 'btn mt16', type: 'button' }, 'Save');
  saveNumbers.addEventListener('click', () => saveSettings(saveNumbers));
  f.content.append(section('3 · Company calling number', h('div', {}, numbersList,
    h('button', { class: 'btn small tinted mt8', type: 'button', onClick: () => addRow() }, icon('plus'), 'Add number'), saveNumbers),
  { footer: 'The SIM number(s) your team calls from (today your own, later the company SIM — just change it here). The CRM ignores these numbers when it reads the customer number from a recording.' }));

  // ---- contacts export: matches recordings that are named after a saved contact ----
  if (d.connected) {
    const c = d.contacts;
    f.content.append(section('Phone contacts file (optional)', h('div', { class: 'vstack' },
      c?.error ? h('div', { class: 'notice' }, c.error) : null,
      list(h('div', { class: 'row' }, h('div', { class: 'row-body' }, h('div', { class: 'row-title ellipsis' }, c?.file || 'Contacts file (.vcf)'),
        h('div', { class: 'row-sub' }, c?.names ? `${c.names} names · file from ${fmtDateTime(c.at)}` : 'Not in the Drive folder yet')),
      h('span', { class: `chip ${c?.names ? 'st-won' : ''}` }, c?.names ? 'On' : 'Off')))),
    { footer: `Not needed when leads are called with the Call button in the CRM: the CRM then knows the lead from the time of the call. For other calls with saved contacts, on the phone: Contacts → Manage contacts → Export (.vcf), then upload that file to the Drive folder "${d.folder_name}". The CRM finds the number there and matches the lead by number. Upload a new export after saving new contacts. The contacts themselves are not stored in the CRM.` }));
  }

  // ---- phone steps ----
  f.content.append(section('Each sales phone (once, 5 min)', h('div', { class: 'card subhead' }, h('ol', { class: 'rec-list' },
    h('li', {}, 'Phone app → Settings → Call recording → Always (Samsung: Record calls automatically → All calls). Pixel / Motorola / Nokia phones cannot record calls.'),
    h('li', {}, 'Install "Autosync for Google Drive" and sign in with the Gmail that owns the Drive folder.'),
    h('li', {}, `Folder pair: phone call-recordings folder (Samsung: Recordings/Call, Xiaomi: MIUI/sound_recorder/call_rec) → Drive folder "${d.folder_name || 'Client Calls'}". Sync: Upload only.`),
    h('li', {}, 'Phone Settings → Apps → Autosync → Battery → Unrestricted.'),
    h('li', {}, 'Always call a lead with the Call button on its page in this CRM. Then the recording finds the lead even if the number is saved under any name in the phone.'))),
  { footer: 'Test: call a lead for 1 minute, wait 3–5 minutes, then open Call Recordings.' }),
  h('a', { class: 'btn gray mt16', href: '#/calls' }, 'Open Call Recordings'));

  // ---- advanced (hidden by default) ----
  const seen = s.worker_last_seen ? new Date(s.worker_last_seen) : null;
  const workerOnline = seen && Date.now() - seen.getTime() < 3 * 60_000;
  const q = s.queue || {};
  const keyBox = h('div');
  const keyBtn = h('button', { class: 'btn small tinted mt8', type: 'button' }, icon('key'), s.worker_key ? 'Create New Worker Key' : 'Create Worker Key');
  keyBtn.addEventListener('click', async () => {
    if (s.worker_key && !(await confirmAction('Create a new key? The worker using the old key will stop until you update its .env file.', 'Create'))) return;
    try {
      const { key } = await api('/calls/worker-key', { method: 'POST' });
      const env = `CRM_URL=${location.origin}\nWORKER_KEY=${key}`;
      keyBox.replaceChildren(section('Worker key', h('div', { class: 'vstack' },
        h('div', { class: 'notice' }, 'Copy it now — it is shown only once. Paste these two lines in worker/.env on the PC.'),
        h('div', { class: 'code-box' }, env),
        h('button', { class: 'btn small tinted', type: 'button', onClick: () => copyText(env) }, icon('copy'), 'Copy'))));
    } catch (e) { toast(e.message, 'error'); }
  });
  const saveAdv = h('button', { class: 'btn mt16', type: 'button' }, 'Save');
  saveAdv.addEventListener('click', () => saveSettings(saveAdv));
  const advanced = h('div', { hidden: true },
    section('Recordings', list(
      h('div', { class: 'field-row' }, h('label', {}, 'Keep audio'), keep),
      h('div', { class: 'field-row' }, h('label', {}, 'Only lead calls'), h('div', { class: 'grow' }), h('label', { class: 'switch' }, onlyLeads, h('span')))),
    { footer: 'Transcripts and AI notes stay after the audio is deleted. "Only lead calls": recordings whose number is not on any lead (personal calls) are thrown away at once and never stored.' }),
    section('Who does the work', list(
      h('div', { class: 'field-row' }, h('label', {}, 'Transcript'), sttBy),
      h('div', { class: 'field-row' }, h('label', {}, 'Call language'), sttLang),
      h('div', { class: 'field-row' }, h('label', {}, 'AI verdict'), engine)),
    { footer: `Keep both on Auto (= Online AI once its key is set). Now: transcript by ${ENGINE_NAME[s.transcribe_active]}, verdict by ${ENGINE_NAME[s.ai_engine_active]}.` }),
    saveAdv,
    section('Worker PC (not needed with Online AI)', list(
      h('div', { class: 'row' }, h('div', { class: 'row-body' }, h('div', { class: 'row-title' }, 'Status'),
        h('div', { class: 'row-sub' }, seen ? `${workerOnline ? 'Online' : 'Offline'} · last seen ${relTime(seen)}${s.worker_info ? ` · ${s.worker_info}` : ''}` : 'Never connected'))),
      h('div', { class: 'row' }, h('div', { class: 'row-body' }, h('div', { class: 'row-title' }, 'Queue'),
        h('div', { class: 'row-sub' }, `${q.pending || 0} waiting · ${(q.transcribing || 0) + (q.analyzing || 0)} working · ${q.done || 0} done · ${q.failed || 0} failed`)))),
    { footer: 'Only for running Whisper + Ollama on your own PC instead of Online AI — see worker/README.md.' }),
    keyBtn, keyBox);
  const advBtn = h('button', { class: 'btn gray mt16', type: 'button' }, 'Show Advanced Settings');
  advBtn.addEventListener('click', () => {
    advanced.hidden = !advanced.hidden;
    advBtn.textContent = advanced.hidden ? 'Show Advanced Settings' : 'Hide Advanced Settings';
  });
  f.content.append(advBtn, advanced);
  return f.el;
}
