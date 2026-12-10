// Authentication, sessions, CSRF protection, role checks and audit logging.
//
// Web UI: an opaque random session token in an HttpOnly + SameSite=Strict cookie. Only its
//   SHA-256 hash is stored in the database, so a database leak does not leak live sessions.
//   Every state-changing request must also send the per-session CSRF token in X-CSRF-Token
//   and come from our own Origin.
// MCP / API clients: "Bearer crm_..." personal access tokens, also stored only as SHA-256 hashes.
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { config } from './config.js';
import { query, one } from './db.js';

export const SESSION_COOKIE = config.isProd ? '__Host-crm_sid' : 'crm_sid';
const BCRYPT_COST = 12;
const MAX_FAILED_LOGINS = 8;
const LOCK_MINUTES = 15;

export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');

export function hashPassword(pw) {
  return bcrypt.hash(pw, BCRYPT_COST);
}

export function validatePasswordStrength(pw) {
  if (typeof pw !== 'string' || pw.length < 10) return 'Password must be at least 10 characters.';
  if (pw.length > 200) return 'Password is too long.';
  if (!/[a-zA-Z]/.test(pw) || !/[0-9]/.test(pw)) return 'Password must contain letters and numbers.';
  return null;
}

// A real bcrypt hash used to keep login timing constant when the email does not exist.
const DUMMY_HASH = bcrypt.hashSync('dummy-password-for-timing', BCRYPT_COST);

export async function verifyLogin(email, password) {
  const user = await one('SELECT * FROM users WHERE email = ?', [String(email).trim().toLowerCase()]);
  if (!user) {
    await bcrypt.compare(password, DUMMY_HASH);
    return { ok: false };
  }
  if (user.locked_until && new Date(user.locked_until) > new Date()) {
    return { ok: false, locked: true };
  }
  const match = await bcrypt.compare(password, user.password_hash);
  if (!match || !user.is_active) {
    const fails = user.failed_logins + 1;
    const lock = fails >= MAX_FAILED_LOGINS ? new Date(Date.now() + LOCK_MINUTES * 60000) : null;
    await query('UPDATE users SET failed_logins = ?, locked_until = ? WHERE id = ?', [lock ? 0 : fails, lock, user.id]);
    return { ok: false, locked: Boolean(lock) };
  }
  await query('UPDATE users SET failed_logins = 0, locked_until = NULL, last_login_at = UTC_TIMESTAMP() WHERE id = ?', [user.id]);
  return { ok: true, user };
}

export async function createSession(res, user, req) {
  const token = randomToken(32);
  const csrf = randomToken(32);
  const expires = new Date(Date.now() + config.sessionDays * 86400000);
  await query(
    'INSERT INTO sessions (id, user_id, csrf_token, ip, user_agent, expires_at) VALUES (?, ?, ?, ?, ?, ?)',
    [sha256(token), user.id, csrf, req.ip, String(req.get('user-agent') || '').slice(0, 255), expires],
  );
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: config.isProd,
    sameSite: 'strict',
    path: '/',
    expires,
  });
  // Opportunistic cleanup of expired sessions.
  query('DELETE FROM sessions WHERE expires_at < UTC_TIMESTAMP()').catch(() => {});
  return csrf;
}

function readCookie(req, name) {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i === -1) continue;
    if (part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

export async function destroySession(req, res) {
  const token = readCookie(req, SESSION_COOKIE);
  if (token) await query('DELETE FROM sessions WHERE id = ?', [sha256(token)]);
  res.clearCookie(SESSION_COOKIE, { path: '/', httpOnly: true, secure: config.isProd, sameSite: 'strict' });
}

const PUBLIC_USER_FIELDS = (u) => ({ id: u.id, name: u.name, email: u.email, role: u.role, temp_password: Boolean(u.temp_password) });

// Loads req.user from the session cookie (if any). Does not reject — use requireAuth for that.
export async function loadSession(req, _res, next) {
  try {
    const token = readCookie(req, SESSION_COOKIE);
    if (token && token.length < 200) {
      const row = await one(
        `SELECT s.id AS sid, s.csrf_token, u.* FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.id = ? AND s.expires_at > UTC_TIMESTAMP() AND u.is_active = 1`,
        [sha256(token)],
      );
      if (row) {
        req.user = PUBLIC_USER_FIELDS(row);
        req.session = { id: row.sid, csrf: row.csrf_token };
      }
    }
    next();
  } catch (e) {
    next(e);
  }
}

export function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  next();
}

export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
    if (!roles.includes(req.user.role)) return res.status(403).json({ error: 'You do not have permission for this.' });
    next();
  };
}

// CSRF: for cookie-authenticated, state-changing requests require (1) same Origin and
// (2) the X-CSRF-Token header matching this session's token.
export function csrfProtect(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.get('origin');
  if (origin && origin !== config.appOrigin && origin !== `${req.protocol}://${req.get('host')}`) {
    return res.status(403).json({ error: 'Cross-origin request blocked.' });
  }
  if (!req.session) return next(); // no session cookie = nothing to forge; login has its own rate limits
  const sent = String(req.get('x-csrf-token') || '');
  const expected = req.session.csrf;
  const ok = sent.length === expected.length && crypto.timingSafeEqual(Buffer.from(sent), Buffer.from(expected));
  if (!ok) {
    return res.status(403).json({ error: 'Security token expired. Please reload the page.' });
  }
  next();
}

// ---- Personal access tokens (used by the MCP connector) ----

export async function createApiToken(userId, name) {
  const raw = `crm_${randomToken(32)}`;
  await query('INSERT INTO api_tokens (user_id, name, token_hash, token_prefix) VALUES (?, ?, ?, ?)', [
    userId,
    name,
    sha256(raw),
    raw.slice(0, 10),
  ]);
  return raw;
}

export async function userFromBearer(req) {
  const h = req.get('authorization') || '';
  const m = /^Bearer\s+(crm_[A-Za-z0-9_-]{20,100})$/.exec(h);
  if (!m) return null;
  const row = await one(
    `SELECT t.id AS token_id, u.* FROM api_tokens t JOIN users u ON u.id = t.user_id
     WHERE t.token_hash = ? AND t.revoked_at IS NULL AND u.is_active = 1`,
    [sha256(m[1])],
  );
  if (!row) return null;
  query('UPDATE api_tokens SET last_used_at = UTC_TIMESTAMP() WHERE id = ?', [row.token_id]).catch(() => {});
  return PUBLIC_USER_FIELDS(row);
}

export async function audit(req, action, entity = null, entityId = null, meta = null) {
  try {
    await query('INSERT INTO audit_log (user_id, action, entity, entity_id, meta, ip) VALUES (?, ?, ?, ?, ?, ?)', [
      req.user?.id ?? null,
      action,
      entity,
      entityId == null ? null : String(entityId),
      meta ? JSON.stringify(meta) : null,
      req.ip ?? null,
    ]);
  } catch {
    /* audit must never break the request */
  }
}
