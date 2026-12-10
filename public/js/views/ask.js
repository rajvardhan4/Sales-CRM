// "Ask AI": chat with the CRM assistant (POST /api/ai/ask). Answers come from the user's own scoped data.
// The conversation lives only in memory for this tab (never in localStorage — it can contain customer details).
import { api, state, isAdmin } from '../api.js';
import { h, icon, emptyState } from '../ui.js';
import { frame } from './frame.js';
import { answerBlocks } from '../answer.js';

const SUGGESTIONS = [
  'Aaj kis kis ko call karna hai?',
  'Kaunse hot leads ko abhi tak call nahi hua?',
  'Aaj kis kis se baat hui aur kisse nahi?',
  'Kal kitne leads aaye aur kitno ko call hua?',
  'Kaunse ad se sabse acche leads aa rahe hain?',
];
const MAX_TURNS = 20;
const MAX_CHARS = 4000;

let convo = { userId: null, messages: [] };

// Turns "**bold**" and "#123 Name –" (lead id) into safe DOM nodes; everything else stays plain text.
function richText(text) {
  const out = [];
  const re = /\*\*([^*\n]+)\*\*|#(\d{1,9})\b((?: (?![-–—])[^\s–—:*|]+){1,6}(?= [-–—] ))?/g;
  let last = 0;
  let m;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1] !== undefined) out.push(h('strong', {}, richText(m[1])));
    else out.push(h('a', { href: `#/lead/${m[2]}`, class: 'ai-lead' }, m[3] ? m[3].trim() : `#${m[2]}`));
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function drawAnswer(text) {
  const out = [];
  let ul = null;
  for (const b of answerBlocks(text)) {
    if (b.type !== 'row') ul = null;
    if (b.type === 'title') out.push(h('div', { class: 'ai-title' }, richText(b.text)));
    else if (b.type === 'text') out.push(h('p', {}, richText(b.text)));
    else {
      if (!ul) { ul = h('ul'); out.push(ul); }
      ul.append(h('li', {}, richText(b.text), b.details.map((d) => h('div', { class: 'ai-detail' }, richText(d)))));
    }
  }
  return out;
}

function bubble(msg) {
  if (msg.role === 'user') return h('div', { class: 'ai-msg me' }, h('div', { class: 'ai-bubble' }, msg.content));
  return h('div', { class: `ai-msg bot ${msg.error ? 'err' : ''}` },
    h('div', { class: 'ai-avatar' }, icon('sparkles')),
    h('div', { class: `ai-bubble ${msg.error ? '' : 'rich'}` }, msg.error ? msg.content : drawAnswer(msg.content)));
}

function payload(messages) {
  const real = messages.filter((m) => !m.error).slice(-MAX_TURNS);
  while (real.length && real[0].role !== 'user') real.shift();
  return real.map((m) => ({ role: m.role, content: m.content.slice(0, MAX_CHARS) }));
}

export function askView() {
  if (convo.userId !== state.user.id) convo = { userId: state.user.id, messages: [] };

  const newBtn = h('button', { type: 'button', class: 'nav-btn', hidden: true, onClick: () => { convo.messages = []; draw(); input.focus(); } }, 'New');
  const f = frame({ title: 'Ask AI', subtitle: 'Ask about your leads, calls and follow-ups', right: newBtn });

  if (!state.meta.aiEnabled) {
    f.content.append(emptyState('sparkles', 'Ask AI is not set up',
      isAdmin()
        ? 'Add the free Groq key in Settings → Call Recording Setup, then reload this page.'
        : 'Your admin has not turned this on yet.'));
    return f.el;
  }

  const thread = h('div', { class: 'ai-thread', 'aria-live': 'polite' });
  const input = h('textarea', { class: 'input ai-input', rows: '1', maxlength: '2000', placeholder: 'Ask anything… e.g. aaj kisko call karu?', 'aria-label': 'Your question' });
  const send = h('button', { type: 'submit', class: 'ai-send', 'aria-label': 'Send' }, icon('arrowUp'));
  const form = h('form', { class: 'ai-composer' }, input, send);
  let busy = false;

  function draw() {
    newBtn.hidden = convo.messages.length === 0;
    if (!convo.messages.length) {
      thread.replaceChildren(
        h('div', { class: 'ai-hello' },
          h('div', { class: 'ai-hello-icon' }, icon('sparkles')),
          h('div', { class: 'title3' }, `Hi ${state.user.name.split(' ')[0]}!`),
          h('div', { class: 'subhead secondary' }, 'Hinglish ya English mein poochho. Main sirf padh sakta hu — calls aur changes lead screen se hi karo.')),
        h('div', { class: 'ai-suggest' }, SUGGESTIONS.map((s) => h('button', { type: 'button', class: 'ai-chip', onClick: () => ask(s) }, s))),
      );
    } else {
      thread.replaceChildren(...convo.messages.map(bubble));
      if (busy) thread.append(h('div', { class: 'ai-msg bot' }, h('div', { class: 'ai-avatar' }, icon('sparkles')), h('div', { class: 'ai-bubble ai-typing', 'aria-label': 'Thinking' }, h('span'), h('span'), h('span'))));
    }
    send.disabled = busy;
    // A long answer is read from its start: keep the question at the top. The browser stops at the end of a short page.
    requestAnimationFrame(() => {
      const mine = busy ? null : [...thread.querySelectorAll('.ai-msg.me')].pop();
      window.scrollTo({ top: mine ? mine.getBoundingClientRect().top + window.scrollY - 64 : document.body.scrollHeight, behavior: 'smooth' });
    });
  }

  async function ask(text) {
    const q = text.trim();
    if (!q || busy) return;
    busy = true;
    convo.messages.push({ role: 'user', content: q });
    input.value = '';
    autosize();
    draw();
    const mine = convo;
    try {
      const r = await api('/ai/ask', { method: 'POST', body: { messages: payload(convo.messages) } });
      mine.messages.push({ role: 'assistant', content: r.answer });
    } catch (e) {
      mine.messages.pop(); // give the question back so it can be sent again
      if (!input.value) input.value = q;
      mine.messages.push({ role: 'assistant', content: e.message || 'Something went wrong.', error: true });
    } finally {
      busy = false;
      if (mine === convo) { draw(); autosize(); }
    }
  }

  function autosize() {
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight, 140)}px`;
  }
  input.addEventListener('input', autosize);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && window.matchMedia('(hover: hover)').matches) {
      e.preventDefault();
      form.requestSubmit();
    }
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    // drop earlier error bubbles before a new question
    convo.messages = convo.messages.filter((m) => !m.error);
    ask(input.value);
  });

  f.content.append(thread, form);
  draw();
  return f.el;
}
