// Sales Pipeline CRM — entry point (Hostinger Node.js app: set "server.js" as the entry file).
import express from 'express';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './src/config.js';
import { migrate } from './src/migrate.js';
import { loadSession, csrfProtect } from './src/security.js';
import { api } from './src/routes/api.js';
import { handleMcp } from './src/mcp.js';
import { worker } from './src/routes/worker.js';
import { sweepRecordings } from './src/services/call-analysis.js';
import { tickCalls } from './src/services/call-pipeline.js';
import { cleanupOldAudio } from './src/services/calls.js';
import { ensureEnvAdmin } from './src/services/admin-login.js';
import { HttpError } from './src/services/leads.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();

app.disable('x-powered-by');
app.set('trust proxy', config.trustProxy);

// Redirect plain HTTP to HTTPS in production. Only when the proxy explicitly says the original
// request was http — avoids redirect loops on hosts whose proxy does not send the header.
if (config.isProd) {
  app.use((req, res, next) => {
    if (req.get('x-forwarded-proto') === 'http' && req.path !== '/healthz') {
      return res.redirect(301, `https://${req.get('host')}${req.originalUrl}`);
    }
    next();
  });
}

app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: true,
    directives: {
      'default-src': ["'self'"],
      'script-src': ["'self'"],
      'style-src': ["'self'"],
      'img-src': ["'self'", 'data:'],
      'font-src': ["'self'"],
      'connect-src': ["'self'"],
      'frame-ancestors': ["'none'"],
      'form-action': ["'self'"],
      'base-uri': ["'none'"],
      'object-src': ["'none'"],
      'upgrade-insecure-requests': config.isProd ? [] : null,
    },
  },
  strictTransportSecurity: config.isProd ? { maxAge: 31536000, includeSubDomains: true } : false,
  referrerPolicy: { policy: 'no-referrer' },
  crossOriginEmbedderPolicy: false,
}));
app.use((_req, res, next) => {
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  next();
});

app.get('/healthz', (_req, res) => res.json({ ok: true }));

// ---- MCP endpoint (Claude connector). Bearer-token auth, no cookies, no CSRF needed. ----
const mcpLimiter = rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: 'draft-8', legacyHeaders: false });
app.post('/mcp', mcpLimiter, express.json({ limit: '1mb' }), async (req, res, next) => {
  try {
    await handleMcp(req, res);
  } catch (e) {
    next(e);
  }
});
app.all('/mcp', (_req, res) => res.status(405).set('Allow', 'POST').json({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed.' }, id: null }));

// ---- Transcription worker (worker/transcribe.py). Worker-key auth, no cookies, no CSRF. ----
const workerLimiter = rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: 'draft-8', legacyHeaders: false });
app.use('/worker', workerLimiter, express.json({ limit: '2mb' }), worker);
app.use('/worker', (_req, res) => res.status(404).json({ error: 'Not found.' }));

// ---- Web API ----
const apiLimiter = rateLimit({ windowMs: 60_000, limit: 300, standardHeaders: 'draft-8', legacyHeaders: false });
app.use('/api', apiLimiter, express.json({ limit: '200kb' }), loadSession, csrfProtect, (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
}, api);
app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found.' }));

// ---- Static web app ----
app.use(express.static(path.join(__dirname, 'public'), {
  index: 'index.html',
  maxAge: config.isProd ? '1h' : 0,
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache');
  },
}));
app.get(/^\/(?!api|mcp|worker).*/, (_req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// ---- Errors: never leak stack traces or SQL to the client ----
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, _next) => {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'Request too large.' });
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON.' });
  if (err?.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: /^\/(api\/calls|worker)/.test(req.path) ? 'Audio file too large (max 60 MB).' : 'File too large (max 8 MB).' });
  if (err?.code === 'LIMIT_FILE_COUNT') return res.status(413).json({ error: 'Too many files at once (max 20).' });
  console.error(`[${new Date().toISOString()}] ${req.method} ${req.path}`, err);
  res.status(500).json({ error: 'Something went wrong. Please try again.' });
});

async function start() {
  await migrate();
  await ensureEnvAdmin().catch((e) => console.error('Admin login from the environment failed:', e.message));
  // Background jobs for call recordings: AI step for transcribed calls, and old-audio cleanup.
  setInterval(() => sweepRecordings().catch((e) => console.error('sweepRecordings', e)), 2 * 60_000).unref();
  // Google Drive folder → new recordings; online (Groq) transcription. Every 2 min, first run after 20 s.
  setTimeout(() => tickCalls().catch((e) => console.error('tickCalls', e)), 20_000).unref();
  setInterval(() => tickCalls().catch((e) => console.error('tickCalls', e)), 2 * 60_000).unref();
  setInterval(() => cleanupOldAudio().catch((e) => console.error('cleanupOldAudio', e)), 60 * 60_000).unref();
  app.listen(config.port, () => {
    console.log(`Sales Pipeline CRM running on port ${config.port} (${config.env}) — ${config.appOrigin}`);
  });
}

start().catch((e) => {
  console.error('Failed to start:', e.message);
  process.exit(1);
});
