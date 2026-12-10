// Server-side call pipeline (no PC needed):
//   1. syncDrive()      — every 2 min, take new recordings from the connected Google Drive folder
//                          (phone → Autosync → Drive) and add them like an upload (source 'drive').
//   2. transcribeQueue() — when "Transcription by" is online, turn waiting recordings into text with Groq.
//   3. processRecording() (call-analysis.js) — verdict + log on the lead.
// tickCalls() runs all three; server.js calls it on a timer.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { query, one } from '../db.js';
import { HttpError } from './leads.js';
import { normalizePhone } from './importer.js';
import {
  AUDIO_TYPES, MAX_AUDIO_BYTES, RECORDINGS_DIR, getSetting, setSetting, createRecordings, claimNext, audioPath,
  saveTranscript, failTranscript, groqKey, transcribeBy, parseRecordingName, contactFromName, findLeadByPhone,
  rememberContact, contactKey, contactIsLinked,
} from './calls.js';
import { encryptSecret, decryptSecret } from './secrets.js';
import { parseServiceAccount, folderIdFrom, getFolder, listFiles, downloadFile, findContactsFile, readTextFile } from './google-drive.js';
import { transcribeOnline, romanizeTranscript, needsRoman, GroqError } from './online-ai.js';
import { parseContacts, numbersOf } from './phone-contacts.js';
import { processRecording } from './call-analysis.js';

const DRIVE_BATCH = 10;          // files taken per run
const LOOKBACK_DAYS = 7;          // only look at files changed in the last week (plus the "since" date)
const ONLINE_BATCH = 3;           // recordings transcribed per run

// ---------------- Google Drive folder ----------------
async function driveConfig() {
  const d = await getSetting('drive', null);
  if (!d?.folder_id) return null;
  const json = decryptSecret(d.key);
  if (!json) return { ...d, sa: null };
  return { ...d, sa: parseServiceAccount(json) };
}

/** Connect (or change) the Drive folder. `serviceAccount` may be omitted to keep the saved key. */
export async function connectDrive({ serviceAccount, folder }) {
  const cur = await getSetting('drive', null);
  const json = serviceAccount || decryptSecret(cur?.key);
  if (!json) throw new HttpError(400, 'Paste the service-account key (JSON file from Google Cloud).');
  const sa = parseServiceAccount(json);
  const folderId = folderIdFrom(folder);
  let f;
  try {
    f = await getFolder(sa, folderId);
  } catch (e) {
    // Save the key anyway so the admin only has to share the folder and press Connect again.
    await setSetting('drive', { key: encryptSecret(json), sa_email: sa.client_email });
    throw e;
  }
  const since = cur?.folder_id === f.id && cur.since ? cur.since : new Date(Date.now() - 24 * 3600_000).toISOString();
  await setSetting('drive', {
    key: encryptSecret(json), sa_email: sa.client_email, folder_id: f.id, folder_name: f.name, since,
    connected_at: new Date().toISOString(), last_check: null, last_error: null,
  });
  return { folder_name: f.name, sa_email: sa.client_email };
}

export async function disconnectDrive() {
  await query("DELETE FROM app_settings WHERE k = 'drive'");
}

// ---------------- contacts export (.vcf) in the Drive folder ----------------
const MAX_VCF_BYTES = 20 * 1024 * 1024;
let contactsCache = { id: null, people: null }; // memory only

/** Reads the newest .vcf in the folder (again only when it changed). Returns { people, info }. */
async function loadContacts(d) {
  const f = await findContactsFile(d.sa, d.folder_id);
  if (!f) { contactsCache = { id: null, people: null }; return { people: null, info: null }; }
  const id = `${f.id}:${f.modifiedTime}`;
  if (contactsCache.id !== id) contactsCache = { id, people: parseContacts(await readTextFile(d.sa, f.id, MAX_VCF_BYTES)) };
  return { people: contactsCache.people, info: { file: f.name.slice(0, 120), at: f.modifiedTime, names: contactsCache.people.size } };
}

/** The lead's number behind a contact-named recording, or null. A lead picked by hand for this contact wins. */
async function numberFromContacts(people, fileName) {
  if (!people || !contactKey(fileName) || await contactIsLinked(fileName)) return null;
  const onLeads = [];
  for (const n of numbersOf(people, contactFromName(fileName))) if ((await findLeadByPhone(n)).lead) onLeads.push(n);
  return onLeads.length === 1 ? onLeads[0] : null;
}

/** The phone book knows this one person, and none of their numbers is a lead: a personal call. */
async function isSomebodyElse(people, fileName) {
  const numbers = contactKey(fileName) ? numbersOf(people, contactFromName(fileName)) : [];
  for (const n of numbers) if ((await findLeadByPhone(n)).lead) return false;
  return numbers.length > 0;
}

async function numberIsOnLead(fileName) {
  const own = ((await getSetting('calls', {})).numbers || []).map((n) => n.number);
  const { phone } = parseRecordingName(fileName, own);
  return phone ? Boolean((await findLeadByPhone(normalizePhone(phone).normalized)).lead) : false;
}

/** Drive calls of the last 7 days that were left out because no lead could be found from the file name. */
export async function listSkipped() {
  if (!(await getSetting('drive', null))?.folder_id) return [];
  const rows = await query(
    `SELECT file_id, name, created_at FROM drive_files
     WHERE status = 'skipped' AND created_at > UTC_TIMESTAMP() - INTERVAL 7 DAY ORDER BY created_at DESC LIMIT 50`,
  );
  return rows.map((r) => {
    const { phone, calledAt } = parseRecordingName(r.name);
    return { file_id: r.file_id, contact: phone || contactFromName(r.name) || 'Unknown', has_number: Boolean(phone), called_at: calledAt || r.created_at };
  });
}

/** Take one skipped Drive call after all, on the lead the admin picked. The contact is
 *  remembered, so its next calls go to this lead by themselves (older skipped ones stay: they may be personal). */
export async function takeSkipped(user, fileId, leadId) {
  const row = await one("SELECT file_id, name FROM drive_files WHERE file_id = ? AND status = 'skipped'", [fileId]);
  if (!row) throw new HttpError(404, 'This call is not in the skipped list any more.');
  if (!(await one('SELECT id FROM leads WHERE id = ?', [leadId]))) throw new HttpError(404, 'Lead not found.');
  const d = await driveConfig();
  if (!d?.sa) throw new HttpError(400, 'Google Drive is not connected.');
  const ext = path.extname(row.name).toLowerCase();
  if (!AUDIO_TYPES[ext]) throw new HttpError(400, 'This file is not an audio file.');
  const dest = path.join(RECORDINGS_DIR, `${crypto.randomUUID()}${ext}`);
  const size = await downloadFile(d.sa, row.file_id, dest, MAX_AUDIO_BYTES);
  const [r] = await createRecordings(user, [{ path: dest, originalname: row.name, size }], { source: 'drive', leadId });
  if (!r.id) throw new HttpError(500, 'Could not save this recording.');
  await query("UPDATE drive_files SET status = ?, note = 'lead picked by hand', recording_id = ? WHERE file_id = ?",
    [r.status === 'created' ? 'fetched' : 'duplicate', r.id, row.file_id]);
  const contact = await rememberContact(row.name, leadId);
  return { id: r.id, remembered: Boolean(contact) };
}

/** Take calls off the "not linked" list for good (personal calls). The CRM can only read Drive, so the files stay there;
 *  the rows stay too, marked 'dismissed', or the next check would bring them back. Returns how many were removed. */
export async function dismissSkipped(fileIds) {
  const r = await query(
    `UPDATE drive_files SET status = 'dismissed', note = 'removed by hand' WHERE status = 'skipped' AND file_id IN (${fileIds.map(() => '?').join(',')})`,
    fileIds,
  );
  if (!r.affectedRows) throw new HttpError(404, 'This call is not in the list any more.');
  return r.affectedRows;
}

let driveRunning = false;

/** Take new recordings from the Drive folder. Returns how many were added. */
export async function syncDrive() {
  if (driveRunning) return 0;
  driveRunning = true;
  const d = await driveConfig().catch(() => null);
  if (!d) { driveRunning = false; return 0; }
  const status = async (patch) => setSetting('drive', { ...(await getSetting('drive', {})), ...patch });
  let added = 0;
  try {
    if (!d.sa) throw new HttpError(400, 'The saved Google key cannot be read (SETTINGS_SECRET or DB_PASSWORD changed). Paste it again.');
    const floor = Math.max(Date.parse(d.since) || 0, Date.now() - LOOKBACK_DAYS * 86400_000);
    const files = await listFiles(d.sa, d.folder_id, new Date(floor).toISOString());
    // Needed only when a recording is named after a contact. A bad contacts file must not stop the calls.
    let people = null;
    let contacts = d.contacts || null;
    if (files.some((f) => contactKey(f.name))) {
      try {
        ({ people, info: contacts } = await loadContacts(d));
      } catch (e) {
        contacts = { error: (e instanceof HttpError ? e.message : 'The contacts file could not be read.').slice(0, 200) };
        if (!(e instanceof HttpError)) console.error('contacts file', e);
      }
    }
    const known = new Set();
    if (files.length) {
      const rows = await query(`SELECT file_id, status, name FROM drive_files WHERE file_id IN (${files.map(() => '?').join(',')})`, files.map((f) => f.id));
      for (const r of rows) {
        // Skipped earlier, but its number has been added as a lead since: take it now.
        if (r.status === 'skipped' && (await numberIsOnLead(r.name) || await numberFromContacts(people, r.name))) await query("DELETE FROM drive_files WHERE file_id = ? AND status = 'skipped'", [r.file_id]);
        else known.add(r.file_id);
      }
    }
    let taken = 0;
    for (const f of files) {
      if (known.has(f.id) || taken >= DRIVE_BATCH) continue;
      // Still uploading from the phone? Wait for the next run.
      if (Date.now() - Date.parse(f.modifiedTime) < 30_000) continue;
      const ext = path.extname(f.name).toLowerCase();
      const mark = (st, note = null, rid = null) => query(
        'INSERT IGNORE INTO drive_files (file_id, name, status, recording_id, note) VALUES (?, ?, ?, ?, ?)',
        [f.id, f.name.slice(0, 255), st, rid, note],
      );
      if (!AUDIO_TYPES[ext]) { await mark('ignored', 'not an audio file'); continue; }
      if (f.size > MAX_AUDIO_BYTES) { await mark('ignored', 'larger than 60 MB'); continue; }
      taken++;
      const dest = path.join(RECORDINGS_DIR, `${crypto.randomUUID()}${ext}`);
      const size = await downloadFile(d.sa, f.id, dest, MAX_AUDIO_BYTES);
      const [r] = await createRecordings(null, [{ path: dest, originalname: f.name, size }], {
        source: 'drive', modified: [Date.parse(f.modifiedTime)], phone: await numberFromContacts(people, f.name) || undefined,
        notLead: await isSomebodyElse(people, f.name),
      });
      await mark(r.status === 'created' ? 'fetched' : r.status === 'duplicate' ? 'duplicate' : r.status === 'skipped' ? 'skipped' : 'error',
        r.reason || r.error || null, r.id || null);
      if (r.status === 'created') added++;
    }
    await status({ last_check: new Date().toISOString(), last_error: null, contacts });
  } catch (e) {
    if (!(e instanceof HttpError)) console.error('drive sync failed', e);
    await status({ last_check: new Date().toISOString(), last_error: (e instanceof HttpError ? e.message : 'Could not read the Drive folder.').slice(0, 300) });
  } finally {
    driveRunning = false;
  }
  return added;
}

// ---------------- online transcription (Groq) ----------------
let sttRunning = false;
let sttPausedUntil = 0;

async function onlineStatus(patch) {
  await setSetting('online_status', { at: new Date().toISOString(), ...patch });
}

const ROMAN_TRIES = 3;

/** Rewrite one transcript in Hinglish. The speech-to-text original is kept in transcript_original. */
async function toHinglish(key, id) {
  const r = await one('SELECT transcript FROM call_recordings WHERE id = ?', [id]);
  if (!needsRoman(r?.transcript)) {
    await query('UPDATE call_recordings SET roman_tries = ? WHERE id = ?', [ROMAN_TRIES, id]);
    return;
  }
  try {
    const roman = await romanizeTranscript(key, r.transcript);
    await query('UPDATE call_recordings SET transcript_original = transcript, transcript = ?, roman_tries = ? WHERE id = ? AND transcript = ?', [roman, ROMAN_TRIES, id, r.transcript]);
  } catch (e) {
    // Limit reached / service down: try again later without using up a try.
    if (!(e instanceof GroqError && (e.status === 429 || e.status === 0))) await query('UPDATE call_recordings SET roman_tries = roman_tries + 1 WHERE id = ?', [id]);
    throw e;
  }
}

/** Transcripts that are still in Hindi letters (older calls, or the limit was reached): a few per run. */
export async function romanizeQueue(limit = 2) {
  const key = await groqKey();
  if (!key || Date.now() < sttPausedUntil) return;
  const rows = await query("SELECT id FROM call_recordings WHERE transcript IS NOT NULL AND roman_tries < ? AND status IN ('done', 'failed') ORDER BY id DESC LIMIT 20", [ROMAN_TRIES]);
  for (const r of rows.slice(0, limit)) {
    try { await toHinglish(key, r.id); } catch (e) { console.error('hinglish transcript', r.id, e.message); break; }
  }
}

/** Transcribe waiting recordings on this server with the free online AI. */
export async function transcribeQueue(limit = ONLINE_BATCH) {
  if (sttRunning || Date.now() < sttPausedUntil) return 0;
  if ((await transcribeBy()) !== 'online') return 0;
  const key = await groqKey();
  if (!key) return 0;
  sttRunning = true;
  let done = 0;
  try {
    const calls = await getSetting('calls', {});
    for (let i = 0; i < limit; i++) {
      const job = await claimNext();
      if (!job) break;
      try {
        const a = await audioPath(job.id);
        const t = await transcribeOnline(key, a.file, job.file_name, { language: calls.stt_language || undefined });
        await saveTranscript(job.id, t);
        await onlineStatus({ ok: true, error: null });
        done++;
        await toHinglish(key, job.id).catch((e) => console.error('hinglish transcript', job.id, e.message)); // later again by romanizeQueue
        processRecording(job.id).catch((e) => console.error('processRecording', job.id, e));
      } catch (e) {
        if (e instanceof GroqError && (e.status === 429 || e.status === 0 || e.status >= 500)) {
          // Limit reached / service down: put it back without using up an attempt, pause a while.
          await query("UPDATE call_recordings SET status = 'pending', attempts = GREATEST(attempts - 1, 0), error = ? WHERE id = ?", [e.message.slice(0, 500), job.id]);
          sttPausedUntil = Date.now() + Math.min(Math.max((e.retryAfter || 60) * 1000, 30_000), 30 * 60_000);
          await onlineStatus({ ok: false, error: e.message });
          break;
        }
        const msg = e instanceof HttpError || e instanceof GroqError ? e.message : 'Online transcription failed.';
        if (!(e instanceof HttpError || e instanceof GroqError)) console.error('online transcription failed', job.id, e);
        if (e instanceof GroqError && (e.status === 401 || e.status === 403)) await onlineStatus({ ok: false, error: e.message });
        // A file the online AI can never read (format, size) → straight to failed.
        if (e instanceof HttpError && (e.status === 413 || e.status === 415)) {
          await query("UPDATE call_recordings SET status = 'failed', error = ? WHERE id = ?", [msg.slice(0, 500), job.id]);
        } else {
          await failTranscript(job.id, msg);
        }
      }
    }
  } finally {
    sttRunning = false;
  }
  return done;
}

let current = null;
/** One round of the server-side pipeline (timer, after uploads, "Check now"). A call made while a round
 *  is running waits for that round instead of starting a second one. */
export function tickCalls() {
  current ??= (async () => {
    await syncDrive();
    await transcribeQueue();
    await romanizeQueue();
  })().finally(() => { current = null; });
  return current;
}
