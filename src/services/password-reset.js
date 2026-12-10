// "Forgot password?" — the reset link for ANY member goes to the one admin mailbox (owner's choice), so the
// admin decides who gets back in. Links are single-use, last 30 minutes, and only their SHA-256 is stored.
import { query, one } from '../db.js';
import { config } from '../config.js';
import { hashPassword, validatePasswordStrength, randomToken, sha256 } from '../security.js';
import { HttpError } from './leads.js';
import { mailReady, sendToAdmin } from './mailer.js';

export const RESET_MINUTES = 30;
const MAX_PER_HOUR = 3; // per member, so nobody can flood the mailbox

// The link uses APP_ORIGIN, never the Host header (which a visitor could fake).
export const resetLink = (token) => `${config.appOrigin}/#/reset/${token}`;

/**
 * Never tells whether the login exists. Resolves before the email is sent, so timing does not tell either;
 * `sending` settles when it is done (tests use it).
 */
export async function requestReset(login) {
  if (!(await mailReady())) throw new HttpError(503, 'Reset emails are not set up yet. Ask your admin to set a new password in Settings → Team & Access.');
  const sending = (async () => {
    const user = await one('SELECT id, name, email, role FROM users WHERE email = ? AND is_active = 1', [login.trim().toLowerCase()]);
    if (!user) return false;
    await query('DELETE FROM password_resets WHERE created_at < UTC_TIMESTAMP() - INTERVAL 1 DAY');
    const [{ n }] = await query('SELECT COUNT(*) AS n FROM password_resets WHERE user_id = ? AND created_at > UTC_TIMESTAMP() - INTERVAL 1 HOUR', [user.id]);
    if (Number(n) >= MAX_PER_HOUR) return false;
    const token = randomToken(32);
    await query('INSERT INTO password_resets (token_hash, user_id, expires_at) VALUES (?, ?, UTC_TIMESTAMP() + INTERVAL ? MINUTE)', [sha256(token), user.id, String(RESET_MINUTES)]);
    await sendToAdmin({
      subject: `CRM password reset: ${user.name}`,
      text: `Someone asked for a new CRM password for:\n\nName: ${user.name}\nLogin: ${user.email}\nRole: ${user.role}\n\n`
        + `Set a new password here (works once, for ${RESET_MINUTES} minutes):\n${resetLink(token)}\n\n`
        + 'If this was not you or your team, ignore this email. The old password keeps working.\n',
    });
    return true;
  })().catch((e) => {
    console.error('Password reset email failed:', e.message);
    return false;
  });
  return { sending };
}

/** Uses up the link and sets the password. Signs the member out everywhere. */
export async function resetPassword(token, next) {
  const weak = validatePasswordStrength(next);
  if (weak) throw new HttpError(400, weak);
  const hash = sha256(token);
  const used = await query('UPDATE password_resets SET used_at = UTC_TIMESTAMP() WHERE token_hash = ? AND used_at IS NULL AND expires_at > UTC_TIMESTAMP()', [hash]);
  const user = used.affectedRows === 1
    ? await one('SELECT u.id, u.email FROM password_resets r JOIN users u ON u.id = r.user_id WHERE r.token_hash = ? AND u.is_active = 1', [hash])
    : null;
  if (!user) throw new HttpError(400, 'This reset link has expired or was already used. Ask for a new one.');
  await query('UPDATE users SET password_hash = ?, temp_password = 0, failed_logins = 0, locked_until = NULL WHERE id = ?', [await hashPassword(next), user.id]);
  await query('DELETE FROM sessions WHERE user_id = ?', [user.id]);
  await query('UPDATE password_resets SET used_at = UTC_TIMESTAMP() WHERE user_id = ? AND used_at IS NULL', [user.id]);
  return user;
}
