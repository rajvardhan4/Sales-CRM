// Call recordings: upload → match to a lead by phone number → transcribe (our own Whisper worker,
// see worker/) → AI verdict (call-analysis.js) → logged on the lead's history.
// Audio files live on disk in RECORDINGS_DIR (never in the public folder); only the DB row is shared.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { query, one, rawQuery, pool } from '../db.js';
import { config } from '../config.js';
import { normalizePhone } from './importer.js';
import { HttpError, loadLeadRow } from './leads.js';
import { sha256, randomToken } from '../security.js';
import { encryptSecret, decryptSecret } from './secrets.js';

export const AUDIO_TYPES = {
  '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.mp4': 'audio/mp4', '.aac': 'audio/aac', '.wav': 'audio/wav',
  '.amr': 'audio/amr', '.awb': 'audio/amr-wb', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.oga': 'audio/ogg',
  '.3gp': 'audio/3gpp', '.3gpp': 'audio/3gpp', '.flac': 'audio/flac', '.webm': 'audio/webm',
};
export const MAX_AUDIO_BYTES = 60 * 1024 * 1024;
/** Creates the audio folder. A wrong RECORDINGS_DIR must not stop the whole CRM: fall back to data/recordings. */
function audioFolder(wanted) {
  const dir = path.resolve(wanted);
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.accessSync(dir, fs.constants.W_OK);
    return dir;
  } catch (e) {
    const fallback = path.resolve('data/recordings');
    if (dir === fallback) throw e;
    console.error(`RECORDINGS_DIR ${dir} cannot be used (${e.code}); using ${fallback} instead.`);
    return audioFolder(fallback);
  }
}
export const RECORDINGS_DIR = audioFolder(config.recordingsDir);

export const VERDICTS = ['hot', 'follow_up', 'not_interested', 'no_answer', 'wrong_number', 'unclear'];
const STALE_CLAIM_MIN = 30;
const MAX_ATTEMPTS = 3;

// ---------------- settings (admin) ----------------
// auto_only_leads: auto-fetched recordings whose number is not on any lead (personal calls) are dropped, not stored.
// transcribe_by: who turns speech into text. online = Groq Whisper from this server (free key, no PC);
//   worker = worker/transcribe.py on a PC/VPS; auto = online when a Groq key is set, else worker.
// ai_engine: who writes the verdict. online = Groq from this server; local = Ollama on the worker PC;
//   claude = Claude API (ANTHROPIC_API_KEY); auto = Claude if its key is set, else online if a Groq key is set, else local.
export const AI_ENGINES = ['auto', 'online', 'local', 'claude'];
export const TRANSCRIBE_BY = ['auto', 'online', 'worker'];
const DEFAULT_SETTINGS = { numbers: [], keep_audio_days: 30, auto_only_leads: true, ai_engine: 'auto', transcribe_by: 'auto', stt_language: '' };

export async function getSetting(k, fallback = null) {
  const row = await one('SELECT v FROM app_settings WHERE k = ?', [k]);
  if (!row || row.v == null) return fallback;
  return typeof row.v === 'string' ? JSON.parse(row.v) : row.v;
}
export async function setSetting(k, v) {
  await query('INSERT INTO app_settings (k, v) VALUES (?, ?) ON DUPLICATE KEY UPDATE v = VALUES(v)', [k, JSON.stringify(v)]);
}

// ---------------- online AI key (Groq) ----------------
/** The Groq key: GROQ_API_KEY env wins, else the one an admin saved (encrypted). */
export async function groqKey() {
  if (process.env.GROQ_API_KEY) return process.env.GROQ_API_KEY;
  return decryptSecret(await getSetting('groq_key', null));
}

export async function saveGroqKey(key) {
  if (!key) return query("DELETE FROM app_settings WHERE k = 'groq_key'");
  await setSetting('groq_key', { ...encryptSecret(key), hint: key.slice(-4), saved_at: new Date().toISOString() });
}

/** The engine that writes verdicts right now: 'online', 'local' or 'claude'. */
export async function aiEngine() {
  const s = await getSetting('calls', {});
  const e = AI_ENGINES.includes(s?.ai_engine) ? s.ai_engine : 'auto';
  if (e !== 'auto') return e;
  if (config.ai.enabled) return 'claude';
  return (await groqKey()) ? 'online' : 'local';
}

/** Who transcribes right now: 'online' (this server, Groq) or 'worker' (PC/VPS). */
export async function transcribeBy() {
  const s = await getSetting('calls', {});
  const t = TRANSCRIBE_BY.includes(s?.transcribe_by) ? s.transcribe_by : 'auto';
  if (t !== 'auto') return t;
  return (await groqKey()) ? 'online' : 'worker';
}

export async function getCallSettings() {
  const s = { ...DEFAULT_SETTINGS, ...(await getSetting('calls', {})) };
  const key = await getSetting('worker_key', null);
  const seen = await getSetting('worker_seen', null);
  const counts = await query('SELECT status, COUNT(*) AS n FROM call_recordings GROUP BY status');
  return {
    numbers: s.numbers,
    keep_audio_days: s.keep_audio_days,
    auto_only_leads: s.auto_only_leads !== false,
    worker_key: key ? { prefix: key.prefix, created_at: key.created_at } : null,
    worker_last_seen: seen?.at || null,
    worker_info: seen?.info || null,
    ai_enabled: config.ai.enabled,
    ai_engine: AI_ENGINES.includes(s.ai_engine) ? s.ai_engine : 'auto',
    ai_engine_active: await aiEngine(),
    transcribe_by: TRANSCRIBE_BY.includes(s.transcribe_by) ? s.transcribe_by : 'auto',
    transcribe_active: await transcribeBy(),
    stt_language: s.stt_language || '',
    online: await onlineStatus(),
    drive: await driveStatus(),
    queue: Object.fromEntries(counts.map((c) => [c.status, Number(c.n)])),
  };
}

async function onlineStatus() {
  const saved = await getSetting('groq_key', null);
  const fromEnv = Boolean(process.env.GROQ_API_KEY);
  const usable = fromEnv || Boolean(decryptSecret(saved));
  return {
    key_set: usable,
    from_env: fromEnv,
    hint: fromEnv ? null : saved?.hint || null,
    unreadable: Boolean(saved && !fromEnv && !usable),
    status: await getSetting('online_status', null),
  };
}

async function driveStatus() {
  const d = await getSetting('drive', null);
  if (!d?.folder_id) return { connected: false, sa_email: d?.sa_email || null };
  const n = await one("SELECT COUNT(*) AS n FROM drive_files WHERE status = 'fetched'");
  return {
    connected: true, folder_id: d.folder_id, folder_name: d.folder_name, sa_email: d.sa_email, since: d.since,
    last_check: d.last_check || null, last_error: d.last_error || null, fetched: Number(n?.n || 0), contacts: d.contacts || null,
  };
}

export async function saveCallSettings(input) {
  const numbers = [];
  for (const n of input.numbers) {
    const { normalized } = normalizePhone(n.number);
    if (!normalized) throw new HttpError(400, `"${n.number}" is not a valid phone number.`);
    if (!numbers.some((x) => x.number === normalized)) numbers.push({ number: normalized, label: n.label || '' });
  }
  const cur = { ...DEFAULT_SETTINGS, ...(await getSetting('calls', {})) };
  await setSetting('calls', {
    ...cur, numbers, keep_audio_days: input.keep_audio_days,
    auto_only_leads: input.auto_only_leads ?? cur.auto_only_leads,
    ai_engine: input.ai_engine ?? cur.ai_engine,
    transcribe_by: input.transcribe_by ?? cur.transcribe_by,
    stt_language: input.stt_language ?? cur.stt_language,
  });
  // Engine changed → calls waiting with the old engine's error (e.g. "AI is off") are picked up at once.
  if (input.ai_engine && input.ai_engine !== (cur.ai_engine || 'auto')) {
    await query("UPDATE call_recordings SET error = NULL, ai_attempts = 0 WHERE status = 'transcribed'");
  }
  return getCallSettings();
}

/** New key for the transcription worker. Only the hash is stored; the key is shown once. */
export async function rotateWorkerKey(userId) {
  const raw = `crmw_${randomToken(32)}`;
  await setSetting('worker_key', { hash: sha256(raw), prefix: raw.slice(0, 10), created_at: new Date().toISOString(), created_by: userId });
  return raw;
}

export async function verifyWorkerKey(req) {
  const m = /^Bearer\s+(crmw_[A-Za-z0-9_-]{20,100})$/.exec(req.get('authorization') || '');
  if (!m) return false;
  const key = await getSetting('worker_key', null);
  if (!key?.hash) return false;
  const a = Buffer.from(sha256(m[1]), 'hex');
  const b = Buffer.from(key.hash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

let lastSeenWrite = 0;
export async function markWorkerSeen(info) {
  if (Date.now() - lastSeenWrite < 60_000) return;
  lastSeenWrite = Date.now();
  await setSetting('worker_seen', { at: new Date().toISOString(), info: info ? String(info).slice(0, 120) : null });
}

// ---------------- file name parsing ----------------
// Android call recorders put the number and/or the time in the file name, e.g.
//   "+919876543210_20261209143210.m4a", "Call recording 98765 43210_261209_143210.m4a",
//   "Rahul(09876543210)_20261209143210.mp3", "Call with +91 98765-43210 2026-12-09 14-32-10.amr"
const DATE_PATTERNS = [
  // 2026-12-09 14-32-10 / 20261209143210 / 20261209_143210
  /(?<!\d)(20\d{2})[-_.]?(\d{2})[-_.]?(\d{2})[ _T-]?(\d{2})[-_.:]?(\d{2})[-_.:]?(\d{2})(?!\d)/,
  // 261209_143210 (Samsung)
  /(?<!\d)(\d{2})(\d{2})(\d{2})[_-](\d{2})(\d{2})(\d{2})(?!\d)/,
  // 2026-12-09 (date only)
  /(?<!\d)(20\d{2})[-_.](\d{2})[-_.](\d{2})(?!\d)/,
];

function validDateParts(y, mo, d, h = 0, mi = 0, s = 0) {
  return mo >= 1 && mo <= 12 && d >= 1 && d <= 31 && h < 24 && mi < 60 && s < 60 && y >= 2015 && y <= 2100;
}

/** Local phone time (assumed India, +05:30) → Date. */
function istDate(y, mo, d, h = 0, mi = 0, s = 0) {
  const p = (n) => String(n).padStart(2, '0');
  return new Date(`${y}-${p(mo)}-${p(d)}T${p(h)}:${p(mi)}:${p(s)}+05:30`);
}

export function parseRecordingName(fileName, ownNumbers = []) {
  let rest = String(fileName || '').replace(/\.[A-Za-z0-9]{1,5}$/, '');
  let calledAt = null;
  for (const re of DATE_PATTERNS) {
    const m = re.exec(rest);
    if (!m) continue;
    let [y, mo, d, h = '0', mi = '0', s = '0'] = m.slice(1);
    if (y.length === 2) y = `20${y}`;
    const nums = [y, mo, d, h, mi, s].map(Number);
    if (!validDateParts(...nums)) continue;
    calledAt = istDate(...nums);
    rest = rest.slice(0, m.index) + ' ' + rest.slice(m.index + m[0].length);
    break;
  }
  let phone = null;
  const phoneRe = /(?<![\d+])\+?\d(?:[\s-]?\d){9,12}(?!\d)/g;
  for (const m of rest.matchAll(phoneRe)) {
    const { normalized } = normalizePhone(m[0]);
    if (normalized && !ownNumbers.includes(normalized)) {
      phone = m[0].trim();
      break;
    }
  }
  return { phone, calledAt };
}

/** "Call recording Rahul Web_261210_115300.m4a" → "Rahul Web": the saved contact the phone put in the file name. */
export function contactFromName(fileName) {
  let rest = String(fileName || '').replace(/\.[A-Za-z0-9]{1,5}$/, '');
  for (const re of DATE_PATTERNS) {
    const m = re.exec(rest);
    if (m) { rest = `${rest.slice(0, m.index)} ${rest.slice(m.index + m[0].length)}`; break; }
  }
  return rest.replace(/^\s*(call\s*recording|call|recording)\b/i, '').replace(/[_\s]+/g, ' ').replace(/^[\s-]+|[\s-]+$/g, '');
}

// ---------------- matching ----------------
/** Key under which a saved phone contact is remembered; null when the name says nothing about who it is. */
export function contactKey(fileName) {
  if (parseRecordingName(fileName).phone) return null; // the number decides, not the name
  const c = contactFromName(fileName).normalize('NFC').toLowerCase().slice(0, 190);
  return !c || /^(unknown|private|withheld|no caller id|hidden)\b/.test(c) ? null : c;
}

/** Remember that calls saved under this contact name belong to this lead (set when an admin picks the lead). */
export async function rememberContact(fileName, leadId) {
  const key = contactKey(fileName);
  if (!key) return null;
  await query('INSERT INTO contact_links (contact, lead_id) VALUES (?, ?) ON DUPLICATE KEY UPDATE lead_id = VALUES(lead_id)', [key, leadId]);
  return key;
}

async function findLeadByContact(fileName) {
  const key = contactKey(fileName);
  return key ? one('SELECT l.id, l.full_name FROM contact_links c JOIN leads l ON l.id = c.lead_id WHERE c.contact = ?', [key]) : null;
}

export const contactIsLinked = async (fileName) => Boolean(await findLeadByContact(fileName));

export const listContacts = () => query(
  'SELECT c.id, c.contact, c.lead_id, l.full_name AS lead_name FROM contact_links c JOIN leads l ON l.id = c.lead_id ORDER BY c.contact LIMIT 200',
);

export async function forgetContact(id) {
  const r = await query('DELETE FROM contact_links WHERE id = ?', [id]);
  if (!r.affectedRows) throw new HttpError(404, 'This contact is not remembered any more.');
}

// ---- Call button times ----
// A recording named after a contact still has the time in its name. When somebody pressed Call on a lead in the CRM
// just before that, the recording belongs to that lead.
const TAP_CLOSE_SEC = 75;        // press → ring → answer: enough on its own
const TAP_NAMED_SEC = 15 * 60;   // when the contact name also fits the lead (some phones write the END time of the call)
const CLOCK_SKEW_SEC = 10;
const PLAIN_WORDS = new Set(['lead', 'leads', 'client', 'customer', 'call', 'new', 'sir', 'mam', 'maam', 'madam', 'web', 'website', 'the', 'and', 'kumar', 'singh']);

/** Somebody pressed Call on a lead they can see. */
export async function recordCallTap(user, leadId) {
  const l = await loadLeadRow(user, leadId);
  if (!l.phone_normalized) throw new HttpError(400, 'This lead has no phone number.');
  await query('INSERT INTO call_taps (lead_id, user_id, tapped_at) VALUES (?, ?, UTC_TIMESTAMP())', [l.id, user.id]);
}

const nameWords = (s) => String(s || '').normalize('NFC').toLowerCase().split(/[^\p{L}\p{M}]+/u).filter((w) => w.length >= 3 && !PLAIN_WORDS.has(w));

/** taps: [{ lead_id, full_name, phone, ago }] (ago = seconds between the press and the recording time).
 *  Returns { tap, named } or null when it is not clear which lead it was — never a guess. */
export function pickTap(taps, contact) {
  const words = new Set(nameWords(contact));
  const near = taps.filter((t) => t.ago >= -CLOCK_SKEW_SEC);
  const onlyOne = (list) => (list.length && new Set(list.map((t) => t.phone)).size === 1 ? list.reduce((a, b) => (b.ago < a.ago ? b : a)) : null);
  const named = near.filter((t) => t.ago <= TAP_NAMED_SEC && nameWords(t.full_name).some((w) => words.has(w)));
  if (named.length) {
    const tap = onlyOne(named);
    return tap && { tap, named: true };
  }
  const tap = onlyOne(near.filter((t) => t.ago <= TAP_CLOSE_SEC));
  return tap && { tap, named: false };
}

async function findLeadByTap(fileName, calledAt) {
  if (!calledAt || !contactKey(fileName)) return null;
  const taps = await query(
    `SELECT t.lead_id, l.full_name, l.phone_normalized AS phone, TIMESTAMPDIFF(SECOND, t.tapped_at, ?) AS ago
     FROM call_taps t JOIN leads l ON l.id = t.lead_id
     WHERE t.recording_id IS NULL AND t.tapped_at BETWEEN ? AND ?`,
    [calledAt, new Date(calledAt.getTime() - TAP_NAMED_SEC * 1000), new Date(calledAt.getTime() + CLOCK_SKEW_SEC * 1000)],
  );
  const hit = pickTap(taps.map((t) => ({ ...t, ago: Number(t.ago) })), contactFromName(fileName));
  return hit && { id: hit.tap.lead_id, full_name: hit.tap.full_name, named: hit.named };
}

/** One press = one call: later recordings (maybe personal) must not use it again. */
const useTaps = (leadId, calledAt, recordingId) => query(
  'UPDATE call_taps SET recording_id = ? WHERE lead_id = ? AND recording_id IS NULL AND tapped_at BETWEEN ? AND ?',
  [recordingId, leadId, new Date(calledAt.getTime() - TAP_NAMED_SEC * 1000), new Date(calledAt.getTime() + CLOCK_SKEW_SEC * 1000)],
);

/** Remember the contact after a match by time: at once when the name fits the lead, else on the second such call. */
async function learnContact(fileName, lead, recordingId) {
  if (!lead.named) {
    const key = contactKey(fileName);
    const before = await query("SELECT file_name FROM call_recordings WHERE lead_id = ? AND match_status = 'time' AND id <> ? ORDER BY id DESC LIMIT 50", [lead.id, recordingId]);
    if (!before.some((r) => contactKey(r.file_name) === key)) return;
  }
  await rememberContact(fileName, lead.id);
}

export async function findLeadByPhone(normalized) {
  if (!normalized) return { lead: null, count: 0 };
  const rows = await query(
    `SELECT id, full_name, duplicate_of FROM leads WHERE phone_normalized = ?
     ORDER BY (duplicate_of IS NULL) DESC, id ASC LIMIT 5`,
    [normalized],
  );
  return { lead: rows[0] || null, count: rows.length };
}

// ---------------- create ----------------
function hashFile(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(file).on('data', (c) => h.update(c)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
  });
}

const safeName = (n) => String(n || 'recording').replace(/[\u0000-\u001f<>"\\|?*]/g, '').slice(0, 200) || 'recording';

/**
 * files: multer disk files. opts: { phone?, test?, company_number?, modified?: number[] (ms, same order), source?: 'upload'|'auto' }
 * user may be null (auto-fetch by the worker). Returns one result per file: created / duplicate / skipped / error.
 * Auto-fetched files with no matching lead are deleted at once when auto_only_leads is on (personal calls).
 */
export async function createRecordings(user, files, opts = {}) {
  const settings = { ...DEFAULT_SETTINGS, ...(await getSetting('calls', {})) };
  const own = settings.numbers.map((n) => n.number);
  const company = opts.company_number || own[0] || null;
  const out = [];
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    const name = safeName(f.originalname);
    try {
      const hash = await hashFile(f.path);
      const dup = await one('SELECT id FROM call_recordings WHERE content_hash = ?', [hash]);
      if (dup) {
        fs.rmSync(f.path, { force: true });
        out.push({ file: name, status: 'duplicate', id: dup.id });
        continue;
      }
      const parsed = parseRecordingName(name, own);
      const rawPhone = opts.phone || parsed.phone;
      const { phone, normalized } = rawPhone ? normalizePhone(rawPhone) : { phone: null, normalized: null };
      const modified = Number(opts.modified?.[i]);
      const calledAt = parsed.calledAt || (Number.isFinite(modified) && modified > 0 ? new Date(modified) : null);
      let { lead, count } = opts.leadId
        ? { lead: await one('SELECT id, full_name FROM leads WHERE id = ?', [opts.leadId]), count: 0 }
        : await findLeadByPhone(normalized);
      const automatic = opts.source === 'auto' || opts.source === 'drive';
      // No number in the file name: is it a contact an admin already linked to a lead?
      const byContact = !lead && automatic && !normalized ? await findLeadByContact(name) : null;
      if (byContact) lead = byContact;
      // Or did somebody press Call on a lead just before? (notLead: the phone book says it is somebody else)
      const byTime = !lead && automatic && !normalized && !opts.notLead ? await findLeadByTap(name, parsed.calledAt) : null;
      if (byTime) lead = byTime;
      if (!lead && automatic && settings.auto_only_leads !== false) {
        fs.rmSync(f.path, { force: true });
        out.push({ file: name, status: 'skipped', reason: normalized ? 'number is not on any lead' : 'no number in the file name' });
        continue;
      }
      const ext = path.extname(f.path).toLowerCase();
      const r = await query(
        `INSERT INTO call_recordings (lead_id, uploaded_by, source, company_number, phone, phone_normalized, match_status, called_at,
          file_name, content_hash, storage_key, mime, size_bytes, is_test)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [lead?.id ?? null, user?.id ?? null, automatic ? opts.source : 'upload', company, phone, normalized, lead ? (opts.leadId ? 'manual' : byContact ? 'contact' : byTime ? 'time' : count > 1 ? 'multiple' : 'matched') : 'unmatched',
          calledAt, name, hash, path.basename(f.path), AUDIO_TYPES[ext] || 'application/octet-stream', f.size, opts.test ? 1 : 0],
      );
      if (lead && automatic && parsed.calledAt) await useTaps(lead.id, parsed.calledAt, r.insertId);
      if (byTime) await learnContact(name, byTime, r.insertId);
      out.push({ file: name, status: 'created', id: r.insertId, phone: normalized, lead: lead ? { id: lead.id, name: lead.full_name } : null });
    } catch (e) {
      fs.rmSync(f.path, { force: true });
      console.error('recording upload failed', e);
      out.push({ file: name, status: 'error', error: 'Could not save this file.' });
    }
  }
  return out;
}

// ---------------- read ----------------
const LIST_COLS = `r.id, r.lead_id, r.source, r.phone, r.phone_normalized, r.match_status, r.called_at, r.duration_sec, r.file_name,
  r.status, r.verdict, r.is_test, r.error, r.created_at, r.processed_at, r.audio_deleted_at,
  JSON_UNQUOTE(JSON_EXTRACT(r.analysis, '$.summary')) AS summary, l.full_name AS lead_name, u.name AS uploaded_by_name`;

export async function listRecordings({ filter = 'all', lead_id, limit = 50, offset = 0 } = {}) {
  const where = [];
  const params = [];
  if (filter === 'unmatched') where.push("r.lead_id IS NULL AND r.is_test = 0");
  if (filter === 'failed') where.push("r.status = 'failed'");
  if (filter === 'pending') where.push("r.status IN ('pending','transcribing','transcribed')");
  if (filter === 'hot') where.push("r.verdict = 'hot'");
  if (lead_id) { where.push('r.lead_id = ?'); params.push(lead_id); }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [rows, total] = await Promise.all([
    rawQuery(`SELECT ${LIST_COLS} FROM call_recordings r LEFT JOIN leads l ON l.id = r.lead_id LEFT JOIN users u ON u.id = r.uploaded_by
      ${w} ORDER BY COALESCE(r.called_at, r.created_at) DESC, r.id DESC LIMIT ? OFFSET ?`, [...params, limit, offset]),
    rawQuery(`SELECT COUNT(*) AS n FROM call_recordings r ${w}`, params),
  ]);
  return { total: Number(total[0].n), recordings: rows.map((x) => ({ ...x, is_test: Boolean(x.is_test) })) };
}

export async function getRecording(id) {
  const r = await one(
    `SELECT r.*, l.full_name AS lead_name, l.phone AS lead_phone, u.name AS uploaded_by_name
     FROM call_recordings r LEFT JOIN leads l ON l.id = r.lead_id LEFT JOIN users u ON u.id = r.uploaded_by WHERE r.id = ?`,
    [id],
  );
  if (!r) throw new HttpError(404, 'Recording not found.');
  delete r.content_hash;
  delete r.storage_key;
  return { ...r, is_test: Boolean(r.is_test), analysis: typeof r.analysis === 'string' ? JSON.parse(r.analysis) : r.analysis };
}

/** Absolute path of a recording's audio, or throws 404/410. onlyClaimed: the worker may only fetch what it claimed. */
export async function audioPath(id, { onlyClaimed = false } = {}) {
  const r = await one('SELECT storage_key, mime, file_name, audio_deleted_at, status FROM call_recordings WHERE id = ?', [id]);
  if (!r || (onlyClaimed && r.status !== 'transcribing')) throw new HttpError(404, 'Recording not found.');
  if (r.audio_deleted_at || !r.storage_key) throw new HttpError(410, 'The audio was deleted (only the transcript is kept).');
  const file = path.join(RECORDINGS_DIR, path.basename(r.storage_key));
  if (!fs.existsSync(file)) throw new HttpError(410, 'The audio file is missing on the server.');
  return { file, mime: r.mime, name: r.file_name };
}

// ---------------- manual fixes ----------------
export async function assignLead(id, leadId) {
  const lead = await one('SELECT id FROM leads WHERE id = ?', [leadId]);
  if (!lead) throw new HttpError(404, 'Lead not found.');
  const r = await one('SELECT id, activity_id FROM call_recordings WHERE id = ?', [id]);
  if (!r) throw new HttpError(404, 'Recording not found.');
  if (r.activity_id) throw new HttpError(409, 'This recording is already logged on a lead.');
  await query("UPDATE call_recordings SET lead_id = ?, match_status = 'manual' WHERE id = ?", [leadId, id]);
  // A corrected lead also corrects the remembered contact, so the next call goes to the right place.
  const rec = await one('SELECT file_name FROM call_recordings WHERE id = ?', [id]);
  const key = rec ? contactKey(rec.file_name) : null;
  if (key) await query('UPDATE contact_links SET lead_id = ? WHERE contact = ?', [leadId, key]);
}

/** Re-run whatever is left: transcription if no transcript yet, otherwise the AI step. */
export async function retryRecording(id) {
  const r = await one('SELECT id, transcript, audio_deleted_at FROM call_recordings WHERE id = ?', [id]);
  if (!r) throw new HttpError(404, 'Recording not found.');
  if (r.transcript == null) {
    if (r.audio_deleted_at) throw new HttpError(410, 'The audio was deleted, so it cannot be transcribed again.');
    await query("UPDATE call_recordings SET status = 'pending', attempts = 0, error = NULL WHERE id = ?", [id]);
    return 'pending';
  }
  await query("UPDATE call_recordings SET status = 'transcribed', ai_attempts = 0, error = NULL WHERE id = ?", [id]);
  return 'transcribed';
}

export async function deleteRecording(id) {
  const r = await one('SELECT storage_key FROM call_recordings WHERE id = ?', [id]);
  if (!r) throw new HttpError(404, 'Recording not found.');
  if (r.storage_key) fs.rmSync(path.join(RECORDINGS_DIR, path.basename(r.storage_key)), { force: true });
  await query('DELETE FROM call_recordings WHERE id = ?', [id]);
}

// ---------------- worker queue ----------------
/** Atomically claim the oldest recording waiting for a transcript. */
export async function claimNext() {
  const [res] = await pool.query(
    `UPDATE call_recordings SET status = 'transcribing', claimed_at = UTC_TIMESTAMP(), attempts = attempts + 1, id = LAST_INSERT_ID(id)
     WHERE storage_key IS NOT NULL AND audio_deleted_at IS NULL AND attempts < ?
       AND (status = 'pending' OR (status = 'transcribing' AND claimed_at < UTC_TIMESTAMP() - INTERVAL ? MINUTE))
     ORDER BY id LIMIT 1`,
    [MAX_ATTEMPTS, STALE_CLAIM_MIN],
  );
  if (!res.affectedRows) return null;
  return one('SELECT id, file_name, mime, size_bytes, attempts FROM call_recordings WHERE id = ?', [res.insertId]);
}

export async function saveTranscript(id, { text, language, duration_sec }) {
  const r = await one("SELECT id, status FROM call_recordings WHERE id = ?", [id]);
  if (!r) throw new HttpError(404, 'Recording not found.');
  if (r.status !== 'transcribing') throw new HttpError(409, 'This recording is not waiting for a transcript.');
  await query(
    `UPDATE call_recordings SET transcript = ?, transcript_original = NULL, roman_tries = 0, language = ?, duration_sec = ?, status = 'transcribed', error = NULL WHERE id = ?`,
    [text, language || null, duration_sec == null ? null : Math.round(duration_sec), id],
  );
}

export async function failTranscript(id, error) {
  const r = await one('SELECT attempts FROM call_recordings WHERE id = ?', [id]);
  if (!r) throw new HttpError(404, 'Recording not found.');
  const status = r.attempts >= MAX_ATTEMPTS ? 'failed' : 'pending';
  await query('UPDATE call_recordings SET status = ?, error = ? WHERE id = ?', [status, String(error || 'Transcription failed').slice(0, 500), id]);
}

// ---------------- housekeeping ----------------
/** Delete audio files of finished recordings older than keep_audio_days (transcripts stay). */
export async function clearjunOldAudio() {
  await query('DELETE FROM call_taps WHERE tapped_at < UTC_TIMESTAMP() - INTERVAL 30 DAY');
  const s = { ...DEFAULT_SETTINGS, ...(await getSetting('calls', {})) };
  if (!s.keep_audio_days) return 0;
  const rows = await query(
    `SELECT id, storage_key FROM call_recordings
     WHERE audio_deleted_at IS NULL AND storage_key IS NOT NULL AND status IN ('done', 'failed')
       AND created_at < UTC_TIMESTAMP() - INTERVAL ? DAY LIMIT 500`,
    [s.keep_audio_days],
  );
  for (const r of rows) {
    fs.rmSync(path.join(RECORDINGS_DIR, path.basename(r.storage_key)), { force: true });
    await query('UPDATE call_recordings SET audio_deleted_at = UTC_TIMESTAMP() WHERE id = ?', [r.id]);
  }
  return rows.length;
}
