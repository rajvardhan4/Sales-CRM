// Secrets an admin pastes in the app (Groq API key, Google service-account key) are stored in app_settings
// encrypted with AES-256-GCM. The key comes from SETTINGS_SECRET, or else DB_PASSWORD, so a copy of the
// database alone does not reveal them. Secrets are never sent back to the browser — only a short hint.
import crypto from 'node:crypto';

function key() {
  const base = process.env.SETTINGS_SECRET || process.env.DB_PASSWORD || `dev:${process.env.DB_NAME || 'crm'}`;
  return crypto.createHash('sha256').update(`crm-settings-v1:${base}`).digest();
}

export function encryptSecret(plain) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return { v: 1, iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') };
}

/** Returns null when the value cannot be decrypted (e.g. SETTINGS_SECRET / DB_PASSWORD changed). */
export function decryptSecret(box) {
  if (!box?.data) return null;
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(box.iv, 'base64'));
    d.setAuthTag(Buffer.from(box.tag, 'base64'));
    return Buffer.concat([d.update(Buffer.from(box.data, 'base64')), d.final()]).toString('utf8');
  } catch {
    return null;
  }
}
