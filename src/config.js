// Central configuration. Every value comes from environment variables (.env in dev,
// the hosting panel in production). The app refuses to start if something required is missing.
import 'dotenv/config';
import os from 'node:os';
import path from 'node:path';

function required(name) {
  const v = process.env[name];
  if (v === undefined || v === '') {
    throw new Error(`Missing required environment variable: ${name} (see .env.example)`);
  }
  return v;
}

const env = process.env.NODE_ENV || 'development';

export const config = {
  env,
  isProd: env === 'production',
  port: Number(process.env.PORT || 3000),
  // Public URL of the app, e.g. https://crm.yourcompany.com — used for the Origin check (CSRF)
  // and shown in the MCP connection instructions.
  appOrigin: (process.env.APP_ORIGIN || `http://localhost:${process.env.PORT || 3000}`).replace(/\/$/, ''),
  // Number of reverse proxies in front of the app (Hostinger / nginx = 1). Needed for correct client IPs.
  trustProxy: Number(process.env.TRUST_PROXY ?? (env === 'production' ? 1 : 0)),
  sessionDays: Number(process.env.SESSION_DAYS || 7),
  db: {
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3306),
    user: required('DB_USER'),
    password: process.env.DB_PASSWORD ?? '',
    database: required('DB_NAME'),
    connectionLimit: Number(process.env.DB_POOL || 10),
    // DB_SSL=true when the database is on another server (remote MySQL). Uses TLS with certificate checks.
    ...(process.env.DB_SSL === 'true' ? { ssl: { rejectUnauthorized: process.env.DB_SSL_INSECURE !== 'true' } } : {}),
    // MySQL 8 "caching_sha2_password" over a non-TLS connection needs the server's public key.
    // That is only safe when the DB is on the same machine (no network path to tamper with).
    allowPublicKeyRetrieval: ['localhost', '127.0.0.1', '::1'].includes(process.env.DB_HOST || '127.0.0.1') && process.env.DB_SSL !== 'true',
  },
  // Default country code used to normalise 10-digit phone numbers.
  defaultCountryCode: process.env.DEFAULT_COUNTRY_CODE || '91',
  // Where uploaded call recordings are stored (outside the public folder). On Hostinger, point this
  // outside the app folder so redeploys do not delete it.
  // Production default is outside the app folder, so a redeploy does not delete the audio.
  recordingsDir: process.env.RECORDINGS_DIR || (env === 'production' ? path.join(os.homedir(), 'crm-recordings') : 'data/recordings'),
  // In-app "Ask AI" assistant (Claude API). Off unless ANTHROPIC_API_KEY is set.
  ai: {
    enabled: Boolean(process.env.ANTHROPIC_API_KEY),
    model: process.env.AI_MODEL || 'claude-opus-5-5',
    effort: ['low', 'medium', 'high', 'xhigh', 'max'].includes(process.env.AI_EFFORT) ? process.env.AI_EFFORT : 'low',
    questionsPerHour: Number(process.env.AI_QUESTIONS_PER_HOUR || 30),
  },
};
