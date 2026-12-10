import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readEnvAdmin } from '../src/services/admin-login.js';
import { resetLink } from '../src/services/password-reset.js';
import { config } from '../src/config.js';

test('admin login from the environment is read and checked', () => {
  assert.equal(readEnvAdmin({}), null);
  assert.deepEqual(readEnvAdmin({ ADMIN_LOGIN: ' Boss ', ADMIN_PASSWORD: 'Abcd#1234' }), { login: 'boss', password: 'Abcd#1234' });
  // quotes typed in the hosting panel are not part of the password
  assert.equal(readEnvAdmin({ ADMIN_LOGIN: 'boss', ADMIN_PASSWORD: '"Abcd#1234"' }).password, 'Abcd#1234');
  assert.ok(readEnvAdmin({ ADMIN_LOGIN: 'boss' }).error);
  assert.ok(readEnvAdmin({ ADMIN_LOGIN: 'boss', ADMIN_PASSWORD: 'Abcd' }).error); // cut off at "#"
  assert.ok(readEnvAdmin({ ADMIN_LOGIN: 'boss', ADMIN_PASSWORD: 'onlyletters' }).error);
  assert.ok(readEnvAdmin({ ADMIN_LOGIN: "x' OR 1", ADMIN_PASSWORD: 'Abcd#1234' }).error);
});

test('reset links use the configured address and keep the token out of server logs', () => {
  assert.equal(resetLink('tok'), `${config.appOrigin}/#/reset/tok`);
});
