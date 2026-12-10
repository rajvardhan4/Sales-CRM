import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { encryptSecret, decryptSecret } from '../src/services/secrets.js';
import { isRealSpeech } from '../src/services/online-ai.js';
import { folderIdFrom, parseServiceAccount } from '../src/services/google-drive.js';

test('admin secrets are encrypted and tamper-proof', () => {
  const box = encryptSecret('gsk_secret_value_123');
  assert.ok(!JSON.stringify(box).includes('gsk_secret'));
  assert.equal(decryptSecret(box), 'gsk_secret_value_123');
  assert.equal(decryptSecret({ ...box, data: Buffer.from('x').toString('base64') }), null);
  assert.equal(decryptSecret(null), null);
});

test('Drive folder links and ids are understood', () => {
  assert.equal(folderIdFrom('https://drive.google.com/drive/folders/1AbC_dEf-GhIjKlMnOp?usp=sharing'), '1AbC_dEf-GhIjKlMnOp');
  assert.equal(folderIdFrom('https://drive.google.com/drive/u/0/folders/1AbC_dEf-GhIjKlMnOp'), '1AbC_dEf-GhIjKlMnOp');
  assert.equal(folderIdFrom('1AbC_dEf-GhIjKlMnOp'), '1AbC_dEf-GhIjKlMnOp');
  assert.throws(() => folderIdFrom('Client Calls'));
});

test('only real service-account keys are accepted', () => {
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 1024 });
  const sa = { type: 'service_account', client_email: 'x@p.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
  assert.equal(parseServiceAccount(JSON.stringify(sa)).token_uri, 'https://oauth2.googleapis.com/token');
  assert.throws(() => parseServiceAccount('{not json'));
  assert.throws(() => parseServiceAccount({ ...sa, type: 'authorized_user' }));
  assert.throws(() => parseServiceAccount({ ...sa, private_key: '-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----' }));
});

test('invented speech on noisy audio is dropped, clear speech is kept', () => {
  assert.equal(isRealSpeech({ no_speech_prob: 0.54, avg_logprob: -0.97 }), false);
  assert.equal(isRealSpeech({ no_speech_prob: 0.54, avg_logprob: -0.2 }), true);
  assert.equal(isRealSpeech({ no_speech_prob: 0.02, avg_logprob: -0.8 }), true);
  assert.equal(isRealSpeech({}), true);
});

test('a long unreadable call is "unclear", a short empty one is "no answer"', async () => {
  const { ruleVerdict } = await import('../src/services/call-analysis.js');
  assert.equal(ruleVerdict(29).verdict, 'unclear');
  assert.equal(ruleVerdict(29).outcome, null);
  assert.equal(ruleVerdict(6).verdict, 'no_answer');
  assert.equal(ruleVerdict(null).verdict, 'no_answer');
});
