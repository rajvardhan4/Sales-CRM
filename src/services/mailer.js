// Sends the password-reset emails. An admin connects one mailbox in Settings → Password Reset Email.
// Only known providers (no free host field, so the server cannot be pointed at other machines). The mailbox
// password is stored encrypted and never sent back to the browser.
import nodemailer from 'nodemailer';
import { query } from '../db.js';
import { config } from '../config.js';
import { getSetting, setSetting } from './calls.js';
import { encryptSecret, decryptSecret } from './secrets.js';
import { HttpError } from './leads.js';

export const MAIL_PROVIDERS = {
  gmail: { host: 'smtp.gmail.com', port: 465, secure: true },
  hostinger: { host: 'smtp.hostinger.com', port: 465, secure: true },
};

function transport({ provider, user, pass }) {
  // Local testing only: a fake mail server on this machine.
  const test = !config.isProd && process.env.MAIL_TEST_PORT;
  const server = test ? { host: '127.0.0.1', port: Number(test), secure: false, ignoreTLS: true } : MAIL_PROVIDERS[provider];
  return nodemailer.createTransport({
    ...server, auth: { user, pass }, connectionTimeout: 12_000, greetingTimeout: 12_000, socketTimeout: 20_000,
    disableFileAccess: true, disableUrlAccess: true,
  });
}

async function loadMail() {
  const m = await getSetting('mail', null);
  const pass = decryptSecret(m?.pass);
  return m && pass ? { provider: m.provider, user: m.user, to: m.to, pass } : null;
}

export const mailReady = async () => Boolean(await loadMail());

/** What the settings page may see (no password). */
export async function mailStatus() {
  const m = await getSetting('mail', null);
  const last = await getSetting('mail_last', null);
  return {
    connected: await mailReady(),
    needs_password: Boolean(m) && !decryptSecret(m.pass),
    provider: m?.provider || 'gmail', user: m?.user || '', to: m?.to || '',
    last_at: last?.at || null, last_error: last?.error || null,
  };
}

const friendly = (e) => {
  if (e.code === 'EAUTH') return 'The mailbox rejected the sign-in. For Gmail use a 16-letter App Password, not your normal password.';
  if (['ETIMEDOUT', 'ECONNECTION', 'ESOCKET', 'EDNS', 'ECONNREFUSED'].includes(e.code)) return 'Could not reach the mail server. Try again in a minute.';
  return 'The email could not be sent. Check the address and try again.';
};

async function deliver(m, { subject, text }) {
  const t = transport(m);
  try {
    await t.sendMail({ from: { name: 'Sales Pipeline CRM', address: m.user }, to: m.to, subject, text });
    await setSetting('mail_last', { at: new Date().toISOString() });
  } catch (e) {
    const error = friendly(e);
    console.error('Email failed:', e.code || e.message);
    await setSetting('mail_last', { at: new Date().toISOString(), error });
    throw new HttpError(502, error);
  } finally {
    t.close();
  }
}

/** Sends a test email with the new details first; saves them only when it was accepted. */
export async function saveMail({ provider, user, to, password }) {
  const old = await loadMail();
  const same = old && old.user === user && old.provider === provider;
  const pass = provider === 'gmail' ? (password || '').replace(/\s+/g, '') : password;
  if (!pass && !same) throw new HttpError(400, 'Enter the mailbox password.');
  const m = { provider, user, to, pass: pass || old.pass };
  await deliver(m, {
    subject: 'CRM password reset emails are on',
    text: `This is a test. Password reset links for your CRM will arrive at this address.\n\n${config.appOrigin}\n`,
  });
  await setSetting('mail', { provider, user, to, pass: encryptSecret(m.pass) });
}

export const removeMail = () => query("DELETE FROM app_settings WHERE k IN ('mail', 'mail_last')");

export async function sendToAdmin(message) {
  const m = await loadMail();
  if (!m) throw new HttpError(503, 'Reset emails are not set up.');
  await deliver(m, message);
}
