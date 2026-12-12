// Unit tests for the pure logic (no database needed): run with `npm test`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { zipSync, strToU8 } from 'fflate';

process.env.DB_USER ||= 'test';
process.env.DB_NAME ||= 'test';

const { scoreLead, isJunkWebsite } = await import('../src/services/scoring.js');
const { mapRows, normalizePhone, cleanAnswer, readSpreadsheet } = await import('../src/services/importer.js');
const { stageAfterOutcome } = await import('../src/constants.js');
const { dayRange } = await import('../src/services/time.js');
const { logKeepSchema, LOG_KEEP_DAYS } = await import('../src/services/audit-retention.js');

const META_HEADER = ['id', 'created_time', 'ad_id', 'ad_name', 'adset_id', 'adset_name', 'campaign_id', 'campaign_name', 'form_id', 'form_name', 'is_organic', 'platform',
  'what_is_your_current_monthly_revenue?', 'what_are_you_looking_for_help_with?', "what's_your_goal_revenue_for_your_d2c_brand?",
  "what's_the_one_struggle_we_should_focus_on_in_this_call_to_help_you_grow?", 'full_name', 'phone_number', 'work_email', 'website'];
const row = (o = {}) => ['l:111', '2026-10-28T20:01:10+05:30', 'ag:1', 'Test Ad', 'as:1', 'Set A', 'c:1', 'Camp A', 'f:1', 'Form 1', false, 'ig',
  o.rev ?? '₹15_lakh_–_₹20_lakh_', 'meta_&_google_ads_', o.goal ?? '₹50L / month', o.struggle ?? 'Improving ROAS on meta ads consistently',
  o.name ?? 'Test Person', o.phone ?? 'p:+919800000001', o.email ?? 'owner@teststore.in', o.site ?? 'www.teststore.in'];

test('phone normalisation', () => {
  assert.equal(normalizePhone('p:+919812345678').normalized, '+919812345678');
  assert.equal(normalizePhone('98123 45678').normalized, '+919812345678');
  assert.equal(normalizePhone('09812345678').normalized, '+919812345678');
  assert.equal(normalizePhone('abc').normalized, null);
});

test('meta option values are cleaned', () => {
  assert.equal(cleanAnswer('₹15_lakh_–_₹20_lakh_'), '₹15 lakh – ₹20 lakh');
  assert.equal(cleanAnswer('meta_&_google_ads_'), 'Meta & google ads');
  assert.equal(cleanAnswer('Improving ROAS'), 'Improving ROAS');
  assert.equal(cleanAnswer(false), 'No');
});

test('maps a Meta lead export: fields, answers, prefixes, empty rows', () => {
  const { leads, skippedEmpty, columns } = mapRows([{ name: 'OCT', rows: [META_HEADER, row(), [], [null, null], row({ phone: '', email: '' })] }]);
  assert.equal(leads.length, 1);
  assert.equal(skippedEmpty, 3);
  const l = leads[0];
  assert.equal(l.external_id, '111');
  assert.equal(l.phone_normalized, '+919800000001');
  assert.equal(l.full_name, 'Test Person');
  assert.equal(l.ad_name, 'Test Ad');
  assert.equal(l.source_campaign, 'Camp A');
  assert.equal(l.platform, 'ig');
  assert.equal(l.source_meta.ad_id, '1');
  assert.equal(Object.keys(l.answers).length, 4);
  assert.ok(l.answers['What is your current monthly revenue?']);
  assert.ok(l.lead_created_at instanceof Date);
  assert.equal(l.lead_created_at.toISOString(), '2026-10-28T14:31:10.000Z');
  assert.ok(columns.some((c) => c.kind === 'answer'));
});

test('scoring rewards real businesses and penalises junk', () => {
  const good = scoreLead({ website: 'www.teststore.in', email: 'owner@teststore.in', answers: { 'What is your current monthly revenue?': 'Above ₹1 crore', 'Struggle': 'Our ROAS dropped after scaling meta ads past 2 lakh/day' } });
  const junk = scoreLead({ website: 'na.com', email: 'abc@gmail.com', answers: { 'Struggle': 'bdc', 'Goal revenue': '-' } });
  assert.ok(good.score >= 70, `good=${good.score}`);
  assert.ok(junk.score < 40, `junk=${junk.score}`);
  assert.ok(junk.isJunk);
  assert.ok(isJunkWebsite('-----.com'));
  assert.ok(!isJunkWebsite('https://shop.example.com/'));
});

test('engagement changes score', () => {
  const base = { website: 'x.in', email: 'a@x.in', answers: {} };
  assert.ok(scoreLead({ ...base, last_outcome: 'meeting_booked' }).score > scoreLead(base).score);
  assert.ok(scoreLead({ ...base, last_outcome: 'not_interested' }).score < scoreLead(base).score);
});

test('pipeline moves forward only', () => {
  assert.equal(stageAfterOutcome('new', 'no_answer'), 'attempted');
  assert.equal(stageAfterOutcome('qualified', 'no_answer'), 'qualified');
  assert.equal(stageAfterOutcome('attempted', 'interested'), 'qualified');
  assert.equal(stageAfterOutcome('connected', 'not_interested'), 'lost');
  assert.equal(stageAfterOutcome('meeting_booked', 'not_interested'), 'meeting_booked');
  assert.equal(stageAfterOutcome('lost', 'interested'), 'qualified');
  assert.equal(stageAfterOutcome('won', 'no_answer'), 'won');
  assert.equal(stageAfterOutcome('new', 'wrong_number'), 'junk');
});

test('India day range is 18:30 UTC to 18:30 UTC', () => {
  const r = dayRange('2026-12-09');
  assert.equal(r.start.toISOString(), '2026-12-08T18:30:00.000Z');
  assert.equal(r.end.toISOString(), '2026-12-09T18:30:00.000Z');
});

test('reads multi-sheet xlsx and csv', () => {
  const xml = (s) => strToU8(s);
  const zip = zipSync({
    'xl/workbook.xml': xml('<workbook xmlns:r="r"><sheets><sheet name="AUG &amp; SEP" sheetId="1" r:id="rId1"/><sheet name="OCT" sheetId="2" r:id="rId2"/></sheets></workbook>'),
    'xl/_rels/workbook.xml.rels': xml('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/></Relationships>'),
    'xl/sharedStrings.xml': xml('<sst><si><t>full_name</t></si><si><t>phone</t></si><si><r><t>Ra</t></r><r><t>vi &amp; Co</t></r></si></sst>'),
    'xl/worksheets/sheet1.xml': xml('<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="C2"><v>42</v></c><c r="B2" t="inlineStr"><is><t>9812345678</t></is></c></row></sheetData></worksheet>'),
    'xl/worksheets/sheet2.xml': xml('<worksheet><sheetData/></worksheet>'),
  });
  const sheets = readSpreadsheet(Buffer.from(zip), 'leads.xlsx');
  assert.equal(sheets.length, 2);
  assert.equal(sheets[0].name, 'AUG & SEP');
  assert.deepEqual(sheets[0].rows[1], ['Ravi & Co', '9812345678', 42]);

  const csv = readSpreadsheet(Buffer.from('﻿Name,Phone,Budget\n"Shah, Amit",9812345678,5L\n'), 'x.csv');
  const m = mapRows(csv);
  assert.equal(m.leads[0].full_name, 'Shah, Amit');
  assert.equal(m.leads[0].answers.Budget, '5L');
});

test('rejects unknown file types', () => {
  assert.throws(() => readSpreadsheet(Buffer.from('x'), 'evil.exe'));
});

test('finds the header under a title and totals, and still reads plain sheets', () => {
  const head = ['', 'Lead Status', 'Full Name', 'Phone Number', 'Work Email', 'Service Needed', 'Lead ID'];
  const row = ['', 'New', 'Asha', '+919800000001', 'asha@example.com', 'Ads', 'X1'];
  const designed = [['', 'SALES PIPELINE'], ['', 'Total Leads', '', 'Instagram Leads'], ['', '58', '', '48'], head, row];
  const { leads } = mapRows([{ name: 'Sales Pipeline', rows: designed }]);
  assert.equal(leads.length, 1);
  assert.equal(leads[0].full_name, 'Asha');
  assert.equal(leads[0].phone_normalized, '+919800000001');
  assert.equal(leads[0].external_id, 'X1');
  assert.equal(mapRows([{ name: 'Plain', rows: [head, row] }]).leads.length, 1);
});

test('hot / warm / cold follow the limits an admin sets', async () => {
  const { scoreLabel, levelsSchema } = await import('../src/services/score-levels.js');
  assert.deepEqual([70, 69, 50, 49].map((x) => scoreLabel(x)), ['hot', 'warm', 'warm', 'cold']);
  assert.deepEqual([70, 85, 30, 29].map((x) => scoreLabel(x, { hot: 85, warm: 30 })), ['warm', 'hot', 'warm', 'cold']);
  assert.ok(levelsSchema.safeParse({ hot: 80, warm: 40 }).success);
  for (const bad of [{ hot: 50, warm: 50 }, { hot: 30, warm: 60 }, { hot: 101, warm: 5 }, { hot: 80 }]) assert.ok(!levelsSchema.safeParse(bad).success);
});

test('Ask AI answer is split into titles, rows and details', async () => {
  const { answerBlocks } = await import('../public/js/answer.js');
  assert.deepEqual(answerBlocks('Aaj 2 se baat hui.\n\n**Baat hui (1)**\n• #12 Ravi – Busy tha  \n  kal 11 am call\n\n**Baat nahi hui (0)**\n• Koi nahi'), [
    { type: 'text', text: 'Aaj 2 se baat hui.' },
    { type: 'title', text: 'Baat hui (1)' },
    { type: 'row', text: '#12 Ravi – Busy tha', details: ['kal 11 am call'] },
    { type: 'title', text: 'Baat nahi hui (0)' },
    { type: 'row', text: 'Koi nahi', details: [] },
  ]);
  assert.deepEqual(answerBlocks('• #5 Asha – Naya lead, abhi tak call nahi hua\n  abhi tak call nahi hua\n• #6 Ravi –\n  Score 90'),
    [{ type: 'row', text: '#5 Asha – Naya lead, abhi tak call nahi hua', details: [] }, { type: 'row', text: '#6 Ravi', details: ['Score 90'] }]);
  // what models write when they forget the layout
  assert.deepEqual(answerBlocks('## Ads\n- A\n1. B\n| Ad | Leads |\n|---|---|\n| C | 4 |\n---').map((b) => [b.type, b.text]),
    [['title', 'Ads'], ['row', 'A'], ['row', 'B'], ['row', 'Ad – Leads'], ['row', 'C – 4']]);
});

test('times for the AI are in India time', async () => {
  const { localTimes } = await import('../src/services/time.js');
  assert.equal(JSON.stringify({ at: new Date('2026-12-10T20:00:00Z'), name: '2026 plan' }, localTimes), '{"at":"2026-12-11 1:30 am","name":"2026 plan"}');
});

test('Ask AI never says "phone nahi uthaya" for a lead nobody called', async () => {
  const { leadResult } = await import('../src/services/crm-tools.js');
  assert.match(leadResult({ call_count: 0, message_count: 0 }), /call nahi hua/);
  assert.equal(leadResult({ call_count: 0, message_count: 0, tapped_at: new Date() }), 'Call kiya, jawab nahi mila');
  assert.equal(leadResult({ call_count: 1, last_contacted_at: new Date(), last_outcome: 'no_answer' }), 'Phone nahi uthaya');
});

test('security log keeps entries only for the offered times, never under 30 days', () => {
  for (const d of LOG_KEEP_DAYS) assert.equal(logKeepSchema.safeParse({ keep_days: d }).success, true);
  for (const d of [1, 7, 29, -1, 31, 1000]) assert.equal(logKeepSchema.safeParse({ keep_days: d }).success, false);
  assert.equal(logKeepSchema.safeParse({ keep_days: 30, extra: 1 }).success, false);
  assert.ok(LOG_KEEP_DAYS.filter(Boolean).every((d) => d >= 30));
});
