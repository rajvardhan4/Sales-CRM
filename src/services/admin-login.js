// Admin login from the hosting panel: ADMIN_LOGIN + ADMIN_PASSWORD (environment variables).
// On start the app creates that admin, or sets its password, ONCE per value. A password changed later in
// the app is therefore never overwritten by a redeploy. Locked out? Put a new ADMIN_PASSWORD and restart.
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { query, one } from '../db.js';
import { hashPassword, audit } from '../security.js';
import { getSetting, setSetting } from './calls.js';

// Panels differ: some keep the quotes typed around a value, some strip them.
const unquote = (v) => String(v ?? '').trim().replace(/^(["'])(.*)\1$/, '$2');

/** Reads and checks the two variables. Returns null (not set), { error } or { login, password }. */
export function readEnvAdmin(env = process.env) {
  const login = unquote(env.ADMIN_LOGIN).trim().toLowerCase();
  const password = unquote(env.ADMIN_PASSWORD);
  if (!login && !password) return null;
  if (!login || !password) return { error: 'set both ADMIN_LOGIN and ADMIN_PASSWORD' };
  if (login.length > 190 || (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(login) && !/^[a-z0-9._-]{3,40}$/.test(login))) {
    return { error: 'ADMIN_LOGIN must be an email, or a username of 3-40 letters/numbers/._-' };
  }
  // A temporary password chosen by the server owner: 8+ here, 10+ everywhere inside the app.
  if (password.length < 8 || password.length > 72 || !/[a-zA-Z]/.test(password) || !/[0-9]/.test(password)) {
    return { error: 'ADMIN_PASSWORD must be 8-72 characters with letters and numbers (a value with # needs "quotes")' };
  }
  return { login, password };
}

export async function ensureEnvAdmin(env = process.env) {
  const a = readEnvAdmin(env);
  if (!a) return null;
  if (a.error) {
    console.error(`Admin login from the environment was NOT applied: ${a.error}.`);
    return null;
  }
  // Remember which value was applied, as a bcrypt hash (never the password itself).
  const value = crypto.createHash('sha256').update(`${a.login}\n${a.password}`).digest('hex');
  const applied = await getSetting('env_admin', null);
  if (applied?.hash && await bcrypt.compare(value, applied.hash)) return 'unchanged';

  const hash = await hashPassword(a.password);
  await query(
    `INSERT INTO users (name, email, role, password_hash, temp_password) VALUES ('Admin', ?, 'admin', ?, 1)
     ON DUPLICATE KEY UPDATE password_hash = VALUES(password_hash), role = 'admin', is_active = 1,
       failed_logins = 0, locked_until = NULL, temp_password = 1`,
    [a.login, hash],
  );
  const user = await one('SELECT id FROM users WHERE email = ?', [a.login]);
  await query('DELETE FROM sessions WHERE user_id = ?', [user.id]);
  await setSetting('env_admin', { hash: await bcrypt.hash(value, 12), at: new Date().toISOString() });
  await audit({}, 'env_admin_applied', 'user', user.id);
  console.log('Admin login from the environment applied.');
  return 'applied';
}
