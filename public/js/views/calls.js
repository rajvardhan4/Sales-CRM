// Call recordings: upload, list, detail (audio + transcript + AI verdict) and the admin setup page.
import { api, isAdmin, isManager } from '../api.js';
import { h, icon, chevron, toast, openSheet, confirmAction, emptyState, fmtDateTime, relTime, copyText, avatar, passwordField } from '../ui.js';
import { frame, section, list } from './frame.js';
import { navigate, rerender } from '../app.js';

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
      h('div', { class: 'hstack mt8 wrap' },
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
  const filter = ['all', 'unmatched', 'pending', 'failed', 'hot'].includes(q.filter) ? q.filter : 'all';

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
      { footer: skipped > 0 ? `${skipped} file(s) skipped: not an audio file.` : 'Transcription starts when the worker picks them up.' }));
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
    .map(([k, label]) => h('button', { type: 'button', class: k === filter ? 'on' : '', onClick: () => navigate(`/calls${k === 'all' ? '' : `?filter=${k}`}`) }, label)));
  const listWrap = h('div');
  f.content.append(seg, listWrap);

  let timer = null;
  async function refresh() {
    clearTimeout(timer);
    let data;
    try {
      data = await api('/calls/recordings', { query: { filter, limit: 100 } });
    } catch (e) { listWrap.replaceChildren(h('div', { class: 'card mt16' }, e.message)); return; }
    listWrap.replaceChildren(data.recordings.length
      ? section(`${data.total} recording${data.total === 1 ? '' : 's'}`, list(...data.recordings.map(recordingRow)))
      : emptyState('tray', 'No recordings here', filter === 'all' ? 'Upload call recordings from the phone to get transcripts and an AI verdict.' : null));
    const busy = data.recordings.some((r) => ['pending', 'transcribing', 'transcribed', 'analyzing'].includes(r.status) && !r.error);
    if (busy) timer = setTimeout(() => { if (listWrap.isConnected) refresh(); }, 15000);
  }
  await refresh();
  return f.el;
}

// ---------------- detail ----------------
function pickLeadSheet(rec, onPicked) {
  const q = h('input', { type: 'search', placeholder: 'Name, phone or email', value: rec.phone || '', autocomplete: 'off' });
  const results = h('div', { class: 'list mt8' });
  let seq = 0;
  async function search() {
    const my = ++seq;
    const term = q.value.trim();
    if (term.length < 2) { results.replaceChildren(); return; }
    try {
      const r = await api('/leads', { query: { q: term.replace(/^\+?91/, ''), limit: 15 } });
      if (my !== seq) return;
      results.replaceChildren(...(r.leads.length ? r.leads.map((l) => h('button', { type: 'button', class: 'row with-avatar', onClick: async () => {
        try {
          await api(`/calls/recordings/${rec.id}`, { method: 'PATCH', body: { lead_id: l.id } });
          toast(`Linked to ${l.full_name}`);
          sheet.close();
          onPicked();
        } catch (e) { toast(e.message, 'error'); }
      } }, avatar(l.full_name), h('div', { class: 'row-body' }, h('div', { class: 'row-title' }, l.full_name), h('div', { class: 'row-sub' }, [l.phone, l.campaign_name].filter(Boolean).join(' · ')))))
        : [h('div', { class: 'row' }, h('div', { class: 'row-body secondary' }, 'No leads found'))]));
    } catch (e) { toast(e.message, 'error'); }
  }
  let t;
  q.addEventListener('input', () => { clearTimeout(t); t = setTimeout(search, 250); });
  const sheet = openSheet({ title: 'Link to Lead', content: h('div', {}, h('div', { class: 'search mt8' }, icon('search'), q), results) });
  search();
}

function aiBy(by) {
  if (!by) return null;
  if (by === 'rule') return 'No talk on the call (no AI needed)';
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
      h('div', { class: 'row-body' }, h('div', { class: 'row-title' }, r.lead_name), h('div', { class: 'row-sub' }, r.match_status === 'manual' ? 'Linked by hand' : r.match_status === 'multiple' ? 'Matched by number (number is on more than one lead)' : 'Matched by phone number')),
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
  f.content.append(section('Transcript', r.transcript
    ? h('div', { class: 'card rec-transcript' }, r.transcript)
    : h('div', { class: 'card subhead secondary' }, r.status === 'failed' ? 'Transcription failed.' : 'Not transcribed yet. This happens automatically in a few minutes.'),
  { footer: r.language ? `Language detected: ${r.language} · speech-to-text by Whisper` : null }));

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
export async function callSettingsView() {
  const f = frame({ title: 'Call Recording', back: { href: '#/settings', label: 'Settings' } });
  if (!isAdmin()) {
    f.content.append(h('div', { class: 'card' }, 'Only admins can change call recording settings.'));
    return f.el;
  }
  const s = await api('/calls/settings');
  appendAutoSetup(f, s);

  // calling numbers
  const rows = [];
  const numbersList = h('div', { class: 'list' });
  function addRow(n = { number: '', label: '' }) {
    if (rows.length >= 5) return toast('Max 5 numbers', 'error');
    const num = h('input', { type: 'tel', value: n.number, placeholder: '+91 98xxxxxxxx', maxlength: '20', autocomplete: 'off' });
    const label = h('input', { value: n.label || '', placeholder: 'e.g. Office SIM', maxlength: '40', autocomplete: 'off' });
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
  const engine = h('select', {}, [['auto', 'Auto'], ['online', 'Online AI (free)'], ['local', 'Worker PC (Ollama)'], ['claude', 'Claude']].map(([v, l]) => h('option', { value: v }, l)));
  engine.value = s.ai_engine || 'auto';
  const sttBy = h('select', {}, [['auto', 'Auto'], ['online', 'Online AI (free)'], ['worker', 'Worker PC']].map(([v, l]) => h('option', { value: v }, l)));
  sttBy.value = s.transcribe_by || 'auto';
  const sttLang = h('select', {}, [['', 'Auto-detect'], ['hi', 'Hindi'], ['en', 'English']].map(([v, l]) => h('option', { value: v }, l)));
  sttLang.value = s.stt_language || '';
  const save = h('button', { class: 'btn mt16', type: 'button' }, 'Save');
  save.addEventListener('click', async () => {
    const numbers = rows.map((x) => ({ number: x.num.value.trim(), label: x.label.value.trim() })).filter((x) => x.number);
    save.disabled = true;
    try {
      await api('/calls/settings', { method: 'PUT', body: { numbers, keep_audio_days: Number(keep.value), auto_only_leads: onlyLeads.checked, ai_engine: engine.value, transcribe_by: sttBy.value, stt_language: sttLang.value } });
      toast('Saved');
      rerender();
    } catch (e) { toast(e.message, 'error'); } finally { save.disabled = false; }
  });
  f.content.append(
    section('Company calling numbers', h('div', {}, numbersList,
      h('button', { class: 'btn small tinted mt8', type: 'button', onClick: () => addRow() }, icon('plus'), 'Add number')),
    { footer: 'The SIM number(s) your team calls from. Today your own number, later the new company SIM — just change it here. Used so the CRM never mistakes your own number for the customer’s.' }),
    section('Keep audio files', list(h('div', { class: 'field-row' }, h('label', {}, 'Delete after'), keep)),
      { footer: 'Old audio is deleted to save space and protect privacy. Transcripts and AI notes stay.' }),
    section('Auto-fetch', list(h('div', { class: 'field-row' }, h('label', {}, 'Only lead calls'), h('div', { class: 'grow' }),
      h('label', { class: 'switch' }, onlyLeads, h('span')))),
    { footer: 'On: recordings fetched automatically whose number is not on any lead (personal calls) are thrown away at once and never stored. Manual uploads are always kept.' }),
    section('Who does the work', list(
      h('div', { class: 'field-row' }, h('label', {}, 'Transcript'), sttBy),
      h('div', { class: 'field-row' }, h('label', {}, 'Call language'), sttLang),
      h('div', { class: 'field-row' }, h('label', {}, 'AI verdict'), engine)),
    { footer: `Online AI: this server does it with the free Groq key — no PC needed. Worker PC: worker/transcribe.py (Whisper + Ollama) on a PC. Claude: paid key on the server. Auto picks Online AI when its key is set. Now: transcript by ${ENGINE_NAME[s.transcribe_active]}, verdict by ${ENGINE_NAME[s.ai_engine_active]}.` }),
    save,
  );

  // worker
  const seen = s.worker_last_seen ? new Date(s.worker_last_seen) : null;
  const online = seen && Date.now() - seen.getTime() < 3 * 60_000;
  const q = s.queue || {};
  const keyBox = h('div');
  const keyBtn = h('button', { class: 'btn tinted mt8', type: 'button' }, icon('key'), s.worker_key ? 'Create New Worker Key' : 'Create Worker Key');
  keyBtn.addEventListener('click', async () => {
    if (s.worker_key && !(await confirmAction('Create a new key? The worker using the old key will stop until you update its .env file.', 'Create'))) return;
    try {
      const { key } = await api('/calls/worker-key', { method: 'POST' });
      const env = `CRM_URL=${location.origin}\nWORKER_KEY=${key}`;
      keyBox.replaceChildren(section('Worker key', h('div', { class: 'vstack' },
        h('div', { class: 'notice' }, 'Copy it now — it is shown only once. Paste these two lines in worker/.env on the transcription PC.'),
        h('div', { class: 'code-box' }, env),
        h('button', { class: 'btn small tinted', type: 'button', onClick: () => copyText(env) }, icon('copy'), 'Copy'))));
    } catch (e) { toast(e.message, 'error'); }
  });
  f.content.append(
    section('Worker PC (optional)', list(
      h('div', { class: 'row' }, h('div', { class: 'row-body' }, h('div', { class: 'row-title' }, 'Status'),
        h('div', { class: 'row-sub' }, seen ? `${online ? 'Online' : 'Offline'} · last seen ${relTime(seen)}${s.worker_info ? ` · ${s.worker_info}` : ''}` : 'Never connected')),
      h('span', { class: `chip ${online ? 'st-won' : 'overdue'}` }, online ? 'Online' : 'Offline')),
      h('div', { class: 'row' }, h('div', { class: 'row-body' }, h('div', { class: 'row-title' }, 'Key'),
        h('div', { class: 'row-sub' }, s.worker_key ? `${s.worker_key.prefix}… · created ${fmtDateTime(s.worker_key.created_at)}` : 'No key yet'))),
      h('div', { class: 'row' }, h('div', { class: 'row-body' }, h('div', { class: 'row-title' }, 'Queue'),
        h('div', { class: 'row-sub' }, `${q.pending || 0} waiting · ${(q.transcribing || 0) + (q.analyzing || 0)} working · ${q.done || 0} done · ${q.failed || 0} failed`))),
      h('div', { class: 'row' }, h('div', { class: 'row-body' }, h('div', { class: 'row-title' }, 'AI verdict'),
        h('div', { class: 'row-sub' }, s.ai_engine_active === 'local'
          ? (/ \+ \S+/.test(s.worker_info || '') ? `Local AI on the worker PC (${s.worker_info.split(' + ').pop()})` : 'Local AI — waiting for the worker with Ollama (see worker/README.md)')
          : s.ai_engine_active === 'online' ? (s.online.key_set ? 'Online AI (Groq) on this server' : 'Online AI — add the free key above')
            : s.ai_enabled ? 'Claude (API key set)' : 'Claude — add ANTHROPIC_API_KEY on the server, or choose Online AI.')))),
    { footer: 'Optional. Only needed when Transcript is "Worker PC": run worker/transcribe.py on an always-on PC or VPS — see worker/README.md.' }),
    keyBtn, keyBox,
    section('Each sales phone (once, 5 min)', h('div', { class: 'card subhead' }, h('ol', { class: 'rec-list' },
      h('li', {}, 'Phone app → Settings → Call recording → Always (Samsung: Record calls automatically → All calls). Samsung, Xiaomi/Redmi, Realme, Oppo, OnePlus work; Pixel / Motorola / Nokia (Google Phone app) do not.'),
      h('li', {}, 'Install "Autosync for Google Drive", sign in with the company Gmail (the Drive that has the connected folder).'),
      h('li', {}, `Create a folder pair: phone folder = call recordings (Samsung: Recordings/Call, Xiaomi: MIUI/sound_recorder/call_rec) → Drive folder = ${s.drive.folder_name || 'the connected folder'}. Sync method: Upload only, instant sync on.`),
      h('li', {}, 'Phone Settings → Apps → Autosync → Battery → Unrestricted.'),
      h('li', {}, 'Done. Call leads normally; each call reaches the lead with transcript, verdict and follow-up in a few minutes.'))),
    { footer: 'Do not save leads as phone contacts: many phones then put the contact name instead of the number in the file name, and the CRM cannot match it.' }),
    h('a', { class: 'btn gray mt16', href: '#/calls' }, 'Open Call Recordings'),
  );
  return f.el;
}

const ENGINE_NAME = { online: 'Online AI (Groq)', worker: 'Worker PC', local: 'Worker PC (Ollama)', claude: 'Claude' };

/** Top of the setup page: the two things that make it fully automatic without any PC. */
function appendAutoSetup(f, s) {
  const d = s.drive || {};
  const o = s.online || {};
  const busy = (btn, fn) => async () => {
    btn.disabled = true;
    try { await fn(); } catch (e) { toast(e.message, 'error'); } finally { btn.disabled = false; }
  };

  // 1. Google Drive folder
  const keyFile = h('input', { type: 'file', accept: '.json,application/json' });
  const keyText = h('textarea', { placeholder: 'Or paste the service-account key (JSON) here', rows: '3', autocomplete: 'off', spellcheck: 'false' });
  keyFile.addEventListener('change', async () => { if (keyFile.files[0]) keyText.value = await keyFile.files[0].text(); });
  const folder = h('input', { type: 'url', placeholder: 'https://drive.google.com/drive/folders/…', value: d.folder_id ? `https://drive.google.com/drive/folders/${d.folder_id}` : '', autocomplete: 'off' });
  const connect = h('button', { class: 'btn small mt8', type: 'button' }, d.connected ? 'Save Folder' : 'Connect Drive');
  connect.addEventListener('click', busy(connect, async () => {
    await api('/calls/drive', { method: 'PUT', body: { folder: folder.value.trim(), ...(keyText.value.trim() ? { service_account: keyText.value.trim() } : {}) } });
    toast('Drive folder connected');
    rerender();
  }));
  const driveRows = [];
  if (d.connected) {
    driveRows.push(h('div', { class: 'row' }, h('div', { class: 'row-body' }, h('div', { class: 'row-title' }, `Connected · ${d.folder_name}`),
      h('div', { class: 'row-sub' }, `${d.last_check ? `checked ${relTime(new Date(d.last_check))}` : 'first check within 2 min'} · ${d.fetched} calls taken`)),
    h('span', { class: `chip ${d.last_error ? 'overdue' : 'st-won'}` }, d.last_error ? 'Problem' : 'On')));
  }
  if (d.sa_email) {
    driveRows.push(h('div', { class: 'row' },
      h('div', { class: 'row-body' }, h('div', { class: 'row-title' }, 'Share the folder with'), h('div', { class: 'row-sub ellipsis' }, d.sa_email)),
      h('button', { class: 'nav-btn', type: 'button', 'aria-label': 'Copy email', onClick: () => copyText(d.sa_email) }, icon('copy'))));
  }
  const checkNow = h('button', { class: 'btn small tinted', type: 'button' }, icon('waveform'), 'Check Now');
  checkNow.addEventListener('click', busy(checkNow, async () => { await api('/calls/check-now', { method: 'POST' }); toast('Checked'); rerender(); }));
  const disconnect = h('button', { class: 'btn small gray', type: 'button' }, 'Disconnect');
  disconnect.addEventListener('click', busy(disconnect, async () => {
    if (!(await confirmAction('Stop taking recordings from this Drive folder? Recordings already in the CRM stay.', 'Disconnect'))) return;
    await api('/calls/drive', { method: 'DELETE' });
    rerender();
  }));
  f.content.append(section('1 · Google Drive folder', h('div', { class: 'vstack' },
    d.last_error ? h('div', { class: 'notice' }, d.last_error) : null,
    driveRows.length ? list(...driveRows) : null,
    h('div', { class: 'card vstack' },
      d.connected ? null : h('div', { class: 'subhead' }, 'The phones sync call recordings into one Google Drive folder; the CRM takes new ones from there every 2 minutes.'),
      h('div', { class: 'footnote secondary' }, d.sa_email ? 'Google key saved. To change it, choose a new file:' : 'Google service-account key (.json):'),
      keyFile, keyText,
      h('div', { class: 'footnote secondary' }, 'Drive folder link:'), folder, connect),
    d.connected ? h('div', { class: 'hstack' }, checkNow, disconnect) : null),
  { footer: 'One-time: Google Cloud console → new project → enable "Google Drive API" → Service accounts → create → Keys → Add key → JSON. Then in Google Drive share the folder (e.g. Client Calls) with the service account email as Viewer. The CRM can read only that folder.' }));

  // 2. Online AI key
  const keyIn = h('input', { type: 'password', placeholder: o.key_set ? `Saved key …${o.hint || ''} — paste a new one to change` : 'gsk_…', autocomplete: 'off' });
  const saveKey = h('button', { class: 'btn small mt8', type: 'button' }, 'Save Key');
  saveKey.addEventListener('click', busy(saveKey, async () => {
    await api('/calls/online-key', { method: 'PUT', body: { key: keyIn.value.trim() } });
    toast('Key saved');
    rerender();
  }));
  const removeKey = h('button', { class: 'btn small gray mt8', type: 'button' }, 'Remove Key');
  removeKey.addEventListener('click', busy(removeKey, async () => {
    if (!(await confirmAction('Remove the online AI key? New calls then wait until a key is added or a worker PC runs.', 'Remove'))) return;
    await api('/calls/online-key', { method: 'DELETE' });
    rerender();
  }));
  const st = o.status;
  f.content.append(section('2 · Online AI (free)', h('div', { class: 'vstack' },
    st && st.ok === false && st.error ? h('div', { class: 'notice' }, st.error) : null,
    o.unreadable ? h('div', { class: 'notice' }, 'The saved key cannot be read any more (SETTINGS_SECRET or DB_PASSWORD changed). Paste it again.') : null,
    list(h('div', { class: 'row' }, h('div', { class: 'row-body' }, h('div', { class: 'row-title' }, 'Groq API key'),
      h('div', { class: 'row-sub' }, o.from_env ? 'Set on the server (GROQ_API_KEY)' : o.key_set ? `Saved (…${o.hint || ''})` : 'Not set')),
    h('span', { class: `chip ${o.key_set ? 'st-won' : 'overdue'}` }, o.key_set ? 'On' : 'Off'))),
    o.from_env ? null : h('div', { class: 'card vstack' }, passwordField(keyIn), h('div', { class: 'hstack' }, saveKey, o.key_set ? removeKey : null))),
  { footer: 'Free key: console.groq.com → sign in with Google → API Keys → Create. It turns calls into text (Whisper) and writes the verdict, from this server — no PC needed. Audio and transcripts are sent to Groq; the free plan has a daily limit.' }));
}
