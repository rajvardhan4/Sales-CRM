import test from 'node:test';
import assert from 'node:assert/strict';
process.env.DB_USER ||= 'test';
process.env.DB_NAME ||= 'test';
const { parseRecordingName, contactFromName, contactKey } = await import('../src/services/calls.js');

const ist = (s) => new Date(`${s}+05:30`).toISOString();

test('reads number and time from common Android recording names', () => {
  const cases = [
    ['+919876543210_20261209143210.m4a', '+919876543210', '2026-12-09T14:32:10'],
    ['Call recording 98765 43210_261209_143210.m4a', '98765 43210', '2026-12-09T14:32:10'],
    ['Rahul(09876543210)_20261209143210.mp3', '09876543210', '2026-12-09T14:32:10'],
    ['Call with +91 98765-43210 2026-12-09 14-32-10.amr', '+91 98765-43210', '2026-12-09T14:32:10'],
  ];
  for (const [name, phone, at] of cases) {
    const r = parseRecordingName(name);
    assert.equal(r.phone, phone, name);
    assert.equal(r.calledAt.toISOString(), ist(at), name);
  }
});

test('skips the company own number and names without a number', () => {
  const r = parseRecordingName('+919000000001_to_9876543210_20261209143210.m4a', ['+919000000001']);
  assert.equal(r.phone, '9876543210');
  const n = parseRecordingName('Rahul Sharma_20261209143210.m4a');
  assert.equal(n.phone, null);
  assert.ok(n.calledAt);
  assert.deepEqual(parseRecordingName('voice note.ogg'), { phone: null, calledAt: null });
});

test('contact name is read when the phone saved the call under a contact', () => {
  assert.equal(contactFromName('Call recording Rahul Web_261210_115300.m4a'), 'Rahul Web');
  assert.equal(contactFromName('Call Asha K_261210_115300.m4a'), 'Asha K');
  assert.equal(contactFromName('Callum Roy_20261209143210.m4a'), 'Callum Roy');
});

test('a saved contact is remembered by name only when the file has no number', () => {
  assert.equal(contactKey('Call recording Rahul Web_261210_115300.m4a'), 'rahul web');
  assert.equal(contactKey('Call Rahul WEB_261211_090000.m4a'), 'rahul web');
  assert.equal(contactKey('Call +919800000001_261210_172618.m4a'), null);
  assert.equal(contactKey('Call Unknown_261210_115300.m4a'), null);
});

test('local AI schema: reasoning fields first, no huge integer bounds', async () => {
  const { localAnalysisSchema, hasConversation } = await import('../src/services/call-analysis.js');
  const s = localAnalysisSchema();
  const keys = Object.keys(s.properties);
  assert.ok(keys.indexOf('summary') < keys.indexOf('verdict'), 'summary before verdict');
  assert.deepEqual([...s.required].sort(), [...keys].sort());
  assert.equal(s.$schema, undefined);
  assert.ok(!JSON.stringify(s).includes('maximum'));
  assert.deepEqual(s.properties.verdict.enum, ['hot', 'follow_up', 'not_interested', 'no_answer', 'wrong_number', 'unclear']);
  assert.equal(hasConversation('[00:00] Hello?\n[00:02] ...'), false);
  assert.equal(hasConversation('[00:00] Haan ji, website chahiye, budget thirty thousand'), true);
});

test('Call button time: picks the lead only when it is clear', async () => {
  const { pickTap } = await import('../src/services/calls.js');
  const t = (lead_id, full_name, ago, phone = `+91980000000${lead_id}`) => ({ lead_id, full_name, phone, ago });
  const id = (r) => r && [r.tap.lead_id, r.named];
  assert.deepEqual(id(pickTap([t(1, 'Arjun', 20)], 'Arjun I')), [1, true]);
  assert.deepEqual(id(pickTap([t(1, 'Arjun', 20)], 'Delhi Gym')), [1, false], 'any contact name right after the press');
  assert.deepEqual(id(pickTap([t(1, 'Arjun', 400)], 'Arjun I')), [1, true], 'file name has the end time of the call');
  assert.equal(pickTap([t(1, 'Arjun', 400)], 'Mummy'), null, 'a later personal call');
  assert.equal(pickTap([t(1, 'Arjun', 2000)], 'Arjun I'), null, 'too long ago');
  assert.equal(pickTap([t(1, 'Arjun', -60)], 'Arjun I'), null, 'pressed after the call');
  assert.equal(pickTap([t(1, 'Arjun', 20), t(2, 'Nisha', 30)], 'Delhi Gym'), null, 'two telecallers at once');
  assert.deepEqual(id(pickTap([t(1, 'Arjun', 20), t(2, 'Nisha', 30)], 'Just Nisha')), [2, true]);
  assert.equal(pickTap([t(1, 'Rahul Jain', 20), t(2, 'Rahul Roy', 30)], 'Rahul'), null, 'two leads with that name');
  assert.deepEqual(id(pickTap([t(1, 'Asha Client', 300)], 'New Client')), null, 'plain words do not count as a name');
  assert.equal(pickTap([], 'Arjun'), null);
});
