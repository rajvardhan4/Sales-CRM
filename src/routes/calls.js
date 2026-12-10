// /api/calls/* — call recordings for managers and admins (session + CSRF, mounted in routes/api.js).
import crypto from 'node:crypto';
import path from 'node:path';
import express from 'express';
import multer from 'multer';
import { z } from 'zod';
import { requireRole, audit } from '../security.js';
import { HttpError } from '../services/leads.js';
import {
  AUDIO_TYPES, AI_ENGINES, TRANSCRIBE_BY, MAX_AUDIO_BYTES, RECORDINGS_DIR, saveGroqKey, getCallSettings, saveCallSettings, rotateWorkerKey, createRecordings,
  listRecordings, getRecording, audioPath, assignLead, retryRecording, deleteRecording, listContacts, forgetContact,
} from '../services/calls.js';
import { processRecording, logRecordingOnLead } from '../services/call-analysis.js';
import { connectDrive, disconnectDrive, tickCalls, listSkipped, takeSkipped, dismissSkipped } from '../services/call-pipeline.js';
import { checkGroqKey } from '../services/online-ai.js';

const kick = () => tickCalls().catch((e) => console.error('tickCalls', e));

export const calls = express.Router();
const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const parse = (schema, data) => {
  const r = schema.safeParse(data);
  if (!r.success) throw new HttpError(400, r.error.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; '));
  return r.data;
};
const id = (req) => parse(z.coerce.number().int().positive(), req.params.id);

calls.use(requireRole('admin', 'manager'));

// ---------- settings ----------
calls.get('/settings', ah(async (_req, res) => res.json(await getCallSettings())));

calls.put('/settings', requireRole('admin'), ah(async (req, res) => {
  const body = parse(z.object({
    numbers: z.array(z.object({ number: z.string().trim().min(6).max(30), label: z.string().trim().max(40).optional() })).max(5),
    keep_audio_days: z.number().int().min(0).max(3650),
    auto_only_leads: z.boolean().optional(),
    ai_engine: z.enum(AI_ENGINES).optional(),
    transcribe_by: z.enum(TRANSCRIBE_BY).optional(),
    stt_language: z.enum(['', 'hi', 'en']).optional(),
  }), req.body);
  const out = await saveCallSettings(body);
  await audit(req, 'calls_settings', 'settings', 'calls', {
    numbers: out.numbers.length, keep_audio_days: out.keep_audio_days, ai_engine: out.ai_engine, transcribe_by: out.transcribe_by,
  });
  kick();
  res.json(out);
}));

// Free online AI (Groq) key — checked with Groq, stored encrypted, never sent back.
calls.put('/online-key', requireRole('admin'), ah(async (req, res) => {
  const { key } = parse(z.object({ key: z.string().trim().regex(/^[A-Za-z0-9_-]{20,200}$/, 'That does not look like an API key.') }), req.body);
  await checkGroqKey(key);
  await saveGroqKey(key);
  await audit(req, 'online_ai_key_saved', 'settings', 'groq_key');
  kick();
  res.json(await getCallSettings());
}));

calls.delete('/online-key', requireRole('admin'), ah(async (req, res) => {
  await saveGroqKey(null);
  await audit(req, 'online_ai_key_removed', 'settings', 'groq_key');
  res.json(await getCallSettings());
}));

// Google Drive folder the phones sync recordings into (service account, read-only).
calls.put('/drive', requireRole('admin'), ah(async (req, res) => {
  const body = parse(z.object({
    service_account: z.string().trim().max(20_000).optional(),
    folder: z.string().trim().min(10).max(500),
  }), req.body);
  const out = await connectDrive({ serviceAccount: body.service_account || undefined, folder: body.folder });
  await audit(req, 'drive_connected', 'settings', 'drive', { folder: out.folder_name, sa: out.sa_email });
  kick();
  res.json(await getCallSettings());
}));

calls.delete('/drive', requireRole('admin'), ah(async (req, res) => {
  await disconnectDrive();
  await audit(req, 'drive_disconnected', 'settings', 'drive');
  res.json(await getCallSettings());
}));

// Drive calls left out because the file name had no lead's number. Admin only: the names can be personal contacts.
calls.get('/skipped', requireRole('admin'), ah(async (_req, res) => res.json({ calls: await listSkipped(), contacts: await listContacts() })));

calls.delete('/contacts/:id', requireRole('admin'), ah(async (req, res) => {
  const cid = id(req);
  await forgetContact(cid);
  await audit(req, 'call_contact_forgotten', 'contact_link', cid);
  res.json({ ok: true });
}));

calls.post('/skipped', requireRole('admin'), ah(async (req, res) => {
  const body = parse(z.object({
    file_id: z.string().regex(/^[A-Za-z0-9_-]{5,128}$/),
    lead_id: z.number().int().positive(),
  }).strict(), req.body);
  const { id: rid, remembered } = await takeSkipped(req.user, body.file_id, body.lead_id);
  await audit(req, 'recording_take_skipped', 'call_recording', rid, { lead_id: body.lead_id });
  kick();
  res.json({ id: rid, remembered });
}));

calls.post('/skipped/dismiss', requireRole('admin'), ah(async (req, res) => {
  const { file_ids } = parse(z.object({ file_ids: z.array(z.string().regex(/^[A-Za-z0-9_-]{5,128}$/)).min(1).max(50) }).strict(), req.body);
  const removed = await dismissSkipped(file_ids);
  await audit(req, 'recordings_dismissed', 'drive_file', null, { count: removed });
  res.json({ removed });
}));

calls.post('/check-now', ah(async (_req, res) => {
  await tickCalls();
  res.json(await getCallSettings());
}));

calls.post('/worker-key', requireRole('admin'), ah(async (req, res) => {
  const key = await rotateWorkerKey(req.user.id);
  await audit(req, 'worker_key_created', 'settings', 'worker_key');
  res.json({ key });
}));

// ---------- upload ----------
export const recordingUpload = multer({
  storage: multer.diskStorage({
    destination: RECORDINGS_DIR,
    filename: (_req, file, cb) => cb(null, `${crypto.randomUUID()}${path.extname(file.originalname).toLowerCase()}`),
  }),
  limits: { fileSize: MAX_AUDIO_BYTES, files: 20, fields: 30 },
  defParamCharset: 'utf8', // keep Hindi / emoji contact names in file names readable
  fileFilter: (_req, file, cb) => cb(null, Boolean(AUDIO_TYPES[path.extname(file.originalname).toLowerCase()])),
});

calls.post('/recordings', recordingUpload.array('files', 20), ah(async (req, res) => {
  const files = req.files || [];
  if (!files.length) throw new HttpError(400, `Choose audio files (${Object.keys(AUDIO_TYPES).join(', ')}), max 60 MB each.`);
  const body = parse(z.object({
    phone: z.string().trim().max(30).optional(),
    test: z.enum(['0', '1']).default('0'),
    modified: z.string().max(2000).optional(),
  }), req.body);
  let modified = [];
  try { modified = body.modified ? JSON.parse(body.modified) : []; } catch { modified = []; }
  const results = await createRecordings(req.user, files, {
    phone: body.phone || undefined,
    test: body.test === '1',
    modified: Array.isArray(modified) ? modified.slice(0, files.length) : [],
  });
  await audit(req, 'recordings_upload', 'call_recording', null, {
    created: results.filter((r) => r.status === 'created').length, test: body.test === '1',
  });
  kick();
  res.json({ results });
}));

// ---------- read ----------
calls.get('/recordings', ah(async (req, res) => {
  const q = parse(z.object({
    filter: z.enum(['all', 'unmatched', 'failed', 'pending', 'hot']).default('all'),
    lead_id: z.coerce.number().int().positive().optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
    offset: z.coerce.number().int().min(0).default(0),
  }), req.query);
  res.json(await listRecordings(q));
}));

calls.get('/recordings/:id', ah(async (req, res) => res.json(await getRecording(id(req)))));

calls.get('/recordings/:id/audio', ah(async (req, res) => {
  const a = await audioPath(id(req));
  res.setHeader('Content-Type', a.mime);
  res.setHeader('Content-Disposition', 'inline');
  res.setHeader('Cache-Control', 'private, no-store');
  res.sendFile(a.file);
}));

// ---------- fixes ----------
calls.patch('/recordings/:id', ah(async (req, res) => {
  const rid = id(req);
  const body = parse(z.object({ lead_id: z.number().int().positive() }), req.body);
  await assignLead(rid, body.lead_id);
  await audit(req, 'recording_assign', 'call_recording', rid, { lead_id: body.lead_id });
  // Already analysed while unmatched → log it on the lead now.
  try { await logRecordingOnLead(rid); } catch (e) { console.error('log after assign failed', e); }
  res.json(await getRecording(rid));
}));

calls.post('/recordings/:id/retry', ah(async (req, res) => {
  const rid = id(req);
  const status = await retryRecording(rid);
  if (status === 'transcribed') await processRecording(rid);
  else kick();
  res.json(await getRecording(rid));
}));

calls.delete('/recordings/:id', requireRole('admin'), ah(async (req, res) => {
  const rid = id(req);
  await deleteRecording(rid);
  await audit(req, 'recording_delete', 'call_recording', rid);
  res.json({ ok: true });
}));
