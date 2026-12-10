// Ask AI on the free online AI (Groq) — used when no ANTHROPIC_API_KEY is set. Same read-only tools and the same
// scoping as the Claude version (assistant.js). The free plan allows few tokens per minute, so tool results are
// trimmed and a second model (own limit) takes over when the first one is busy.
import { z } from 'zod';
import { READ_TOOLS } from './crm-tools.js';
import { HttpError } from './leads.js';
import { localTimes } from './time.js';
import { chatOnline, GroqError, GROQ_CHAT_MODEL } from './online-ai.js';

const BACKUP_MODEL = process.env.GROQ_BACKUP_MODEL || 'openai/gpt-oss-20b';
const MAX_STEPS = 6;
const RESULT_CHARS = 5000;
const HISTORY = 8;

let toolDefs = null;
const tools = () => (toolDefs ??= READ_TOOLS.map((t) => {
  // Same shape Claude gets; zod's huge safe-integer bounds only cost tokens.
  const parameters = JSON.parse(JSON.stringify(z.toJSONSchema(z.object(t.shape), { io: 'input' }), (k, v) => (k === '$schema' || Math.abs(v) === Number.MAX_SAFE_INTEGER ? undefined : v)));
  // These models write null for "not set", and Groq refuses that unless the schema allows it (runTool drops the nulls).
  for (const [k, p] of Object.entries(parameters.properties || {})) {
    if (parameters.required?.includes(k)) continue;
    if (typeof p.type === 'string') p.type = [p.type, 'null'];
    if (p.enum) p.enum = [...p.enum, null];
  }
  return { type: 'function', function: { name: t.name, description: t.description, parameters } };
}));

/** JSON without empty fields, with the longest lists shortened until it fits. Stays valid JSON. */
export function fitResult(value, max = RESULT_CHARS) {
  const clean = JSON.parse(JSON.stringify(value ?? null, (k, v) => (v === null || v === '' ? undefined : typeof v === 'string' && v.length > 600 ? `${v.slice(0, 600)}…` : localTimes(k, v))) ?? 'null');
  let text = JSON.stringify(clean);
  let cut = false;
  while (text.length > max) {
    let longest = null;
    const walk = (x) => {
      if (Array.isArray(x) && x.length > 1 && (!longest || JSON.stringify(x).length > JSON.stringify(longest).length)) longest = x;
      if (x && typeof x === 'object') Object.values(x).forEach(walk);
    };
    walk(clean);
    if (!longest) return JSON.stringify({ note: 'Result too long, ask for something more specific.', start: text.slice(0, max - 200) });
    longest.length = Math.max(1, Math.floor(longest.length * 0.7));
    cut = true;
    text = JSON.stringify(clean);
  }
  return cut ? `${text}\n(List shortened: say that only the first ones are shown.)` : text;
}

async function runTool(user, call) {
  const t = READ_TOOLS.find((x) => x.name === call.function?.name);
  if (!t) return 'Error: unknown tool.';
  let args;
  try { args = JSON.parse(call.function.arguments || '{}') ?? {}; } catch { return 'Error: the arguments were not valid JSON.'; }
  // Models send null for "not set".
  args = Object.fromEntries(Object.entries(args).filter(([, v]) => v !== null && v !== ''));
  const p = z.object(t.shape).safeParse(args);
  if (!p.success) return `Error: ${p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`;
  try {
    return fitResult(await t.run(user, p.data));
  } catch (e) {
    if (e instanceof HttpError) return `Error: ${e.message}`;
    console.error('assistant tool error', t.name, e);
    return 'Error: the CRM could not run this lookup.';
  }
}

const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

async function complete(key, body) {
  let last;
  for (const model of [GROQ_CHAT_MODEL, BACKUP_MODEL, GROQ_CHAT_MODEL]) {
    try {
      return await chatOnline(key, { model, ...body }, 45_000);
    } catch (e) {
      if (!(e instanceof GroqError)) throw e;
      last = e;
      // 429/413 = this model's free limit; 400 = it wrote a broken tool call; 5xx = busy. Try the other one.
      if (![400, 413, 429].includes(e.status) && e.status < 500) break;
      if (model === BACKUP_MODEL) await wait(Math.min((e.retryAfter || 3) * 1000, 12_000));
    }
  }
  if (last.status === 401 || last.status === 403) throw new HttpError(503, 'Ask AI is not working: the Groq key was rejected. Ask your admin to check it in Call Recording Setup.');
  if (last.status === 429 || last.status === 413) throw new HttpError(429, 'Ask AI has reached the free limit for now. Please try again in a minute.');
  if (last.status === 0) throw new HttpError(503, 'Could not reach the AI service. Please try again.');
  console.error('Ask AI (online):', last.status, last.message);
  throw new HttpError(502, 'The AI service returned an error. Please try again.');
}

export async function askOnline(key, user, system, messages) {
  const recent = messages.slice(-HISTORY);
  while (recent[0].role !== 'user') recent.shift();
  const chat = [{ role: 'system', content: `${system}\nUse small limits (10 or fewer) unless the user asks for a long list. Remember: Hinglish in English letters only, in the LAYOUT above.` }, ...recent.map((m) => ({ role: m.role, content: m.content }))];
  for (let step = 0; step < MAX_STEPS; step++) {
    const out = await complete(key, {
      messages: chat, tools: tools(), tool_choice: step === MAX_STEPS - 1 ? 'none' : 'auto', temperature: 0.2, max_completion_tokens: 2000,
    });
    const m = out.choices?.[0]?.message || {};
    if (!m.tool_calls?.length) {
      const text = String(m.content || '').trim();
      return { answer: text || 'I could not find an answer. Please ask in a different way.', model: out.model };
    }
    const asked = m.tool_calls.slice(0, 4);
    chat.push({ role: 'assistant', content: m.content || '', tool_calls: asked });
    for (const c of asked) chat.push({ role: 'tool', tool_call_id: c.id, content: await runTool(user, c) });
  }
  return { answer: 'That took too many steps. Please ask a shorter or more specific question.' };
}
