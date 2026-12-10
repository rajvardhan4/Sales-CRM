import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

process.env.DB_USER ||= 'test';
process.env.DB_NAME ||= 'test';
// A fake online AI on this machine; `reply` decides what it answers.
let reply;
const server = http.createServer((req, res) => {
  let b = '';
  req.on('data', (d) => { b += d; });
  req.on('end', () => {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(reply(JSON.parse(b))) } }] }));
  });
});
await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
process.env.GROQ_API_BASE = `http://127.0.0.1:${server.address().port}`;
const { romanizeTranscript, needsRoman } = await import('../src/services/online-ai.js');
const { parseContacts, numbersOf } = await import('../src/services/phone-contacts.js');
const { fitResult } = await import('../src/services/assistant-online.js');
test.after(() => server.close());

const lines = (body) => JSON.parse(body.messages[1].content).lines;

test('Hindi lines become Hinglish; times and English lines stay exactly as they are', async () => {
  let sent;
  reply = (b) => { sent = lines(b); return { lines: ['haan ji boliye'] }; };
  const out = await romanizeTranscript('k', '[00:00] Hello, is this Asha?\n[00:04] हाँ जी बोलिए');
  assert.deepEqual(sent, ['हाँ जी बोलिए']);
  assert.equal(out, '[00:00] Hello, is this Asha?\n[00:04] haan ji boliye');
  assert.equal(needsRoman('haan ji'), false);
});

test('an answer that lost a line, kept Hindi letters or grew a lot is refused', async () => {
  const text = '[00:00] हाँ\n[00:02] नहीं';
  for (const bad of [['haan'], ['haan', 'नहीं'], ['haan', ''], ['haan', 'x'.repeat(500)]]) {
    reply = () => ({ lines: bad });
    await assert.rejects(romanizeTranscript('k', text));
  }
});

test('contacts export: numbers are found by name in old and new vCard files', () => {
  const p = parseContacts([
    'BEGIN:VCARD', 'VERSION:2.1', 'N:I;Arjun;;;', 'FN:Arjun I', 'TEL;CELL:+91 98000-00001', 'END:VCARD',
    'BEGIN:VCARD', 'VERSION:2.1', 'FN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:=E0=A4=86=E0=A4=B6=', '=E0=A4=BE', 'TEL;CELL:09800000002', 'END:VCARD',
    'BEGIN:VCARD', 'VERSION:3.0', 'N:Shah;Mini;;;', 'item1.TEL;TYPE=CELL:98000', ' 00003', 'END:VCARD',
    'BEGIN:VCARD', 'FN:Rahul', 'TEL:9800000004', 'END:VCARD', 'BEGIN:VCARD', 'FN:rahul', 'TEL:9800000005', 'END:VCARD',
    'BEGIN:VCARD', 'FN:Twin', 'TEL:9800000006', 'END:VCARD', 'BEGIN:VCARD', 'FN:Twin', 'TEL:+919800000006', 'TEL:9800000007', 'END:VCARD',
    'BEGIN:VCARD', 'FN:🌻', 'TEL:9800000008', 'END:VCARD',
  ].join('\r\n'));
  assert.deepEqual(numbersOf(p, 'arjun i'), ['+919800000001']);
  assert.deepEqual(numbersOf(p, 'आशा'), ['+919800000002']);
  assert.deepEqual(numbersOf(p, 'Mini Shah'), ['+919800000003']);
  assert.deepEqual(numbersOf(p, 'Rahul'), [], 'two different people with one name');
  assert.equal(numbersOf(p, 'Twin').length, 2);
  assert.deepEqual(numbersOf(p, '🌻'), ['+919800000008']);
  assert.deepEqual(numbersOf(p, 'Nobody'), []);
  assert.deepEqual(numbersOf(null, 'Arjun'), []);
});

test('long tool results are shortened but stay readable JSON', () => {
  const t = fitResult({ total: 500, empty: null, leads: Array.from({ length: 200 }, (_, i) => ({ id: i, name: `Lead ${i}` })) }, 1000);
  const [json, note] = t.split('\n');
  assert.ok(json.length <= 1000 && JSON.parse(json).total === 500 && !('empty' in JSON.parse(json)));
  assert.match(note, /shortened/);
});
