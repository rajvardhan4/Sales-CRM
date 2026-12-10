// Free online AI for call recordings (Groq — https://console.groq.com, free plan with daily limits).
//   transcribe: Whisper large-v3 on Groq (speech → text, good Hindi/Hinglish)
//   analyze:    an open model on Groq that answers in the CRM's JSON schema (verdict, summary …)
// Runs on the CRM server itself, so no worker PC is needed. Key: GROQ_API_KEY env, or pasted by an admin
// in Settings → Call Recording Setup (stored encrypted). The audio and transcript are sent to Groq.
import fs from 'node:fs';
import path from 'node:path';
import { HttpError } from './leads.js';

const API = (process.env.GROQ_API_BASE || 'https://api.groq.com/openai/v1').replace(/\/$/, '');
export const GROQ_STT_MODEL = process.env.GROQ_STT_MODEL || 'whisper-large-v3';
export const GROQ_CHAT_MODEL = process.env.GROQ_MODEL || 'openai/gpt-oss-120b';
export const GROQ_MAX_BYTES = 25 * 1024 * 1024; // free plan limit per file
// Formats Groq accepts. .opus/.oga are Ogg files, so they are sent as .ogg.
const GROQ_EXT = { '.flac': '.flac', '.mp3': '.mp3', '.mp4': '.mp4', '.m4a': '.m4a', '.ogg': '.ogg', '.opus': '.ogg', '.oga': '.ogg', '.wav': '.wav', '.webm': '.webm', '.aac': '.m4a' };

/** Error with the HTTP status of Groq's answer (429 = rate limit; retryAfter in seconds). */
export class GroqError extends Error {
  constructor(status, message, retryAfter = null) {
    super(message);
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

async function groqFetch(key, urlPath, init, timeoutMs) {
  let res;
  try {
    res = await fetch(API + urlPath, { ...init, headers: { Authorization: `Bearer ${key}`, ...(init.headers || {}) }, signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    throw new GroqError(0, `Online AI not reachable (${e.name === 'TimeoutError' ? 'timeout' : e.message}).`);
  }
  if (res.ok) return res.json();
  const text = await res.text().catch(() => '');
  let msg = text.slice(0, 300);
  try { msg = JSON.parse(text).error?.message || msg; } catch { /* not JSON */ }
  const retryAfter = Number(res.headers.get('retry-after')) || null;
  if (res.status === 401 || res.status === 403) throw new GroqError(res.status, 'The Groq API key was rejected. Check it in Call Recording Setup.');
  if (res.status === 429) throw new GroqError(429, 'Online AI free limit reached for now; it will continue automatically.', retryAfter);
  throw new GroqError(res.status, `Online AI error (${res.status}): ${String(msg).slice(0, 200)}`);
}

/** Cheap call to check a key before saving it. */
export async function checkGroqKey(key) {
  try {
    await groqFetch(key, '/models', { method: 'GET' }, 15_000);
  } catch (e) {
    if (e instanceof GroqError) throw new HttpError(e.status === 401 || e.status === 403 ? 400 : 502, e.status === 401 || e.status === 403 ? 'Groq did not accept this key.' : e.message);
    throw e;
  }
}

const mmss = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** Whisper invents words when the sound is noise or too faint; its own scores give that away. */
export const isRealSpeech = (seg) => !(Number(seg.no_speech_prob) > 0.5 && Number(seg.avg_logprob) < -0.5);

/** Speech → text. No "prompt" is sent: on unclear audio Whisper returns the prompt itself as the transcript.
 *  Returns { text: "[mm:ss] …" lines, language, duration_sec }. */
export async function transcribeOnline(key, file, fileName, { language } = {}) {
  const ext = path.extname(fileName || file).toLowerCase();
  const sendExt = GROQ_EXT[ext];
  if (!sendExt) throw new HttpError(415, `Online transcription cannot read ${ext || 'this'} files. Set the phone to record in m4a/mp3, or use the worker PC.`);
  const size = fs.statSync(file).size;
  if (size > GROQ_MAX_BYTES) throw new HttpError(413, 'Recording is larger than 25 MB (online AI free limit). Use the worker PC for this one.');
  const form = new FormData();
  form.append('file', await fs.openAsBlob(file), `audio${sendExt}`);
  form.append('model', GROQ_STT_MODEL);
  form.append('response_format', 'verbose_json');
  form.append('temperature', '0');
  if (language) form.append('language', language);
  const out = await groqFetch(key, '/audio/transcriptions', { method: 'POST', body: form }, 300_000);
  const segs = Array.isArray(out.segments) ? out.segments : [];
  const text = segs.length
    ? segs.filter(isRealSpeech).map((s) => ({ t: Number(s.start) || 0, x: String(s.text || '').trim() })).filter((s) => s.x).map((s) => `[${mmss(s.t)}] ${s.x}`).join('\n')
    : String(out.text || '').trim();
  const lastEnd = segs.length ? Number(segs[segs.length - 1].end) || 0 : 0;
  return {
    text: text.slice(0, 400_000),
    language: typeof out.language === 'string' ? out.language.slice(0, 10) : null,
    duration_sec: Number(out.duration) || lastEnd || null,
  };
}

/** Prompt + JSON schema → parsed JSON object (validated by the caller). */
export async function analyzeOnline(key, { system, prompt, schema }) {
  const body = {
    model: GROQ_CHAT_MODEL,
    messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }],
    temperature: 0,
    max_completion_tokens: 4000,
    response_format: { type: 'json_schema', json_schema: { name: 'call_review', strict: true, schema } },
  };
  const send = (b) => groqFetch(key, '/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }, 120_000);
  let out;
  try {
    out = await send(body);
  } catch (e) {
    // Model without JSON-schema support → plain JSON mode (the prompt lists the fields; we validate after).
    if (!(e instanceof GroqError) || e.status !== 400 || !/response_format|json_schema|schema/i.test(e.message)) throw e;
    out = await send({ ...body, response_format: { type: 'json_object' } });
  }
  const content = out.choices?.[0]?.message?.content;
  try {
    return { data: JSON.parse(content), model: out.model || GROQ_CHAT_MODEL };
  } catch {
    throw new GroqError(502, 'Online AI answer was not valid JSON. It will be retried.');
  }
}
