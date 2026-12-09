// /worker/* — used only by the transcription worker (worker/transcribe.py) running on a PC or VPS.
// Auth: "Authorization: Bearer crmw_…" worker key (Settings → Call Recording). No cookies, no CSRF.
// The worker can only fetch queued audio and post transcripts back; it cannot read leads or users.
// With the local AI engine it also gets the review prompt for one claimed call (that call's lead details
// and transcript only) and posts its model's answer back, which is validated before it is used.
import express from 'express';
import { z } from 'zod';
import { HttpError } from '../services/leads.js';
import { verifyWorkerKey, markWorkerSeen, claimNext, audioPath, saveTranscript, failTranscript, createRecordings, transcribeBy } from '../services/calls.js';
import { recordingUpload } from './calls.js';
import { processRecording, claimLocalAnalysis, saveLocalAnalysis, failLocalAnalysis } from '../services/call-analysis.js';

export const worker = express.Router();
const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const id = (req) => {
  const r = z.coerce.number().int().positive().safeParse(req.params.id);
  if (!r.success) throw new HttpError(400, 'Bad id.');
  return r.data;
};

worker.use(ah(async (req, res, next) => {
  if (!(await verifyWorkerKey(req))) {
    res.setHeader('WWW-Authenticate', 'Bearer realm="crm-worker"');
    throw new HttpError(401, 'Invalid worker key. Create one in CRM → Settings → Call Recording.');
  }
  res.setHeader('Cache-Control', 'no-store');
  await markWorkerSeen(req.get('x-worker-info'));
  next();
}));

// Auto-fetch: the worker watches a synced folder (phone → Google Drive → PC) and sends new recordings here.
worker.post('/upload', recordingUpload.single('file'), ah(async (req, res) => {
  if (!req.file) throw new HttpError(400, 'Send one audio file in the "file" field.');
  const r = z.object({ modified: z.coerce.number().int().min(0).optional() }).safeParse(req.body || {});
  const [result] = await createRecordings(null, [req.file], {
    source: 'auto',
    modified: r.success && r.data.modified ? [r.data.modified] : [],
  });
  res.json(result);
}));

worker.post('/next', ah(async (_req, res) => {
  // When the server transcribes online (Groq), the worker has nothing to do here.
  const job = (await transcribeBy()) === 'worker' ? await claimNext() : null;
  if (!job) return res.status(204).end();
  res.json({ ...job, audio_url: `/worker/recordings/${job.id}/audio` });
}));

worker.get('/recordings/:id/audio', ah(async (req, res) => {
  const a = await audioPath(id(req), { onlyClaimed: true });
  res.setHeader('Content-Type', a.mime);
  res.sendFile(a.file);
}));

worker.post('/recordings/:id/transcript', ah(async (req, res) => {
  const rid = id(req);
  const r = z.object({
    text: z.string().max(400_000),
    language: z.string().max(10).optional(),
    duration_sec: z.number().min(0).max(36_000).optional(),
  }).safeParse(req.body);
  if (!r.success) throw new HttpError(400, 'Invalid transcript payload.');
  await saveTranscript(rid, r.data);
  res.json({ ok: true });
  processRecording(rid).catch((e) => console.error('processRecording', rid, e));
}));

worker.post('/recordings/:id/fail', ah(async (req, res) => {
  const r = z.object({ error: z.string().max(500).default('Transcription failed') }).safeParse(req.body || {});
  await failTranscript(id(req), r.success ? r.data.error : 'Transcription failed');
  res.json({ ok: true });
}));

// ---------- local AI (Ollama on the worker PC) ----------
worker.post('/next-analysis', ah(async (_req, res) => {
  const job = await claimLocalAnalysis();
  if (!job) return res.status(204).end();
  res.json(job);
}));

worker.post('/recordings/:id/analysis', ah(async (req, res) => {
  const rid = id(req);
  const r = z.object({
    analysis: z.record(z.string(), z.unknown()),
    model: z.string().max(80).optional(),
  }).safeParse(req.body);
  if (!r.success) throw new HttpError(400, 'Invalid analysis payload.');
  await saveLocalAnalysis(rid, r.data.analysis, r.data.model);
  res.json({ ok: true });
}));

worker.post('/recordings/:id/analysis-fail', ah(async (req, res) => {
  const r = z.object({ error: z.string().max(400).default('failed') }).safeParse(req.body || {});
  const status = await failLocalAnalysis(id(req), r.success ? r.data.error : 'failed');
  res.json({ ok: true, status });
}));
