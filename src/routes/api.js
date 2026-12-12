// REST API used by the web app. Every route validates its input with zod and goes through
// the same services the MCP server uses.
import crypto from 'node:crypto';
import express from 'express';
import multer from 'multer';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { query, one } from '../db.js';
import {
  verifyLogin, createSession, destroySession, requireAuth, requireRole, hashPassword, validatePasswordStrength,
  createApiToken, audit,
} from '../security.js';
import { scoreLevels, scoreLevelsForAdmin, saveScoreLevels, levelsSchema } from '../services/score-levels.js';
import { recordCallTap } from '../services/calls.js';
import { STAGES, OUTCOMES, ACTIVITY_TYPES, ROLES } from '../constants.js';
import {
  listLeads, getLead, createLead, logActivity, updateLead, pipelineSummary, teamActivity, campaignReport, leadsPerDay, HttpError,
} from '../services/leads.js';
import { readSpreadsheet, mapRows, importLeads } from '../services/importer.js';
import { config } from '../config.js';
import { isYmd } from '../services/time.js';
import { askAssistant, askSchema, askReady } from '../services/assistant.js';
import { calls } from './calls.js';
import { mailStatus, saveMail, removeMail, MAIL_PROVIDERS } from '../services/mailer.js';
import { requestReset, resetPassword } from '../services/password-reset.js';
import { deleteLead, deleteCampaign, deleteUser, deleteAllData, dataCounts } from '../services/cleanup.js';
import { auditLogInfo, saveLogKeepDays, logKeepSchema } from '../services/audit-retention.js';

export const api = express.Router();

const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const parse = (schema, data) => {
  const r = schema.safeParse(data);
  if (!r.success) throw new HttpError(400, r.error.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; '));
  return r.data;
};
const isoDate = z.string().max(40).refine((s) => !Number.isNaN(Date.parse(s)), 'invalid date');
const ymd = z.string().refine(isYmd, 'use YYYY-MM-DD');

// ---------- auth ----------
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many login attempts. Try again in 15 minutes.' },
});

api.post('/auth/login', loginLimiter, ah(async (req, res) => {
  // "email" may also be a plain username (e.g. an admin created with `create-admin --email admin`).
  const body = parse(z.object({ email: z.string().trim().min(1).max(190), password: z.string().min(1).max(200) }), req.body);
  const r = await verifyLogin(body.email, body.password);
  if (!r.ok) {
    await audit(req, 'login_failed', 'user', null, { email: body.email.toLowerCase() });
    return res.status(401).json({ error: r.locked ? 'Account temporarily locked after too many attempts. Try again in 15 minutes.' : 'Wrong email/username or password.' });
  }
  const csrf = await createSession(res, r.user, req);
  req.user = { id: r.user.id };
  await audit(req, 'login', 'user', r.user.id);
  res.json({ user: { id: r.user.id, name: r.user.name, email: r.user.email, role: r.user.role, temp_password: Boolean(r.user.temp_password) }, csrfToken: csrf });
}));

api.post('/auth/logout', ah(async (req, res) => {
  await audit(req, 'logout', 'user', req.user?.id);
  await destroySession(req, res);
  res.json({ ok: true });
}));

/** Lists and settings every screen needs. */
async function appMeta() {
  const [campaigns, users, aiEnabled, levels] = await Promise.all([
    query('SELECT id, name, source, is_active FROM campaigns ORDER BY is_active DESC, name'),
    query('SELECT id, name, role FROM users WHERE is_active = 1 ORDER BY name'),
    askReady(),
    scoreLevels(),
  ]);
  return { stages: STAGES, outcomes: OUTCOMES, activityTypes: ACTIVITY_TYPES, roles: ROLES, campaigns, users, appOrigin: config.appOrigin, aiEnabled, scoreLevels: levels };
}

// meta comes along, so opening the app needs one request less.
api.get('/auth/me', ah(async (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  res.json({ user: req.user, csrfToken: req.session.csrf, meta: await appMeta() });
}));

// ---------- forgot password (signed out) ----------
const forgotLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many reset requests. Try again in 15 minutes.' },
});
const resetLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many attempts. Try again in 15 minutes.' },
});

api.post('/auth/forgot', forgotLimiter, ah(async (req, res) => {
  const b = parse(z.object({ login: z.string().trim().min(1).max(190) }).strict(), req.body);
  await requestReset(b.login);
  await audit(req, 'password_reset_requested', 'user', null, { email: b.login.toLowerCase() });
  res.json({ ok: true }); // same answer whether or not the login exists
}));

api.post('/auth/reset', resetLimiter, ah(async (req, res) => {
  const b = parse(z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'this link is not complete'), password: z.string().max(200) }).strict(), req.body);
  const user = await resetPassword(b.token, b.password);
  await audit(req, 'password_reset_done', 'user', user.id);
  res.json({ ok: true, login: user.email });
}));

// ---------- first-run setup (only when there are no users yet) ----------
// Lets you create the first admin from the browser on hosting without SSH. It is enabled only
// while the users table is empty AND the SETUP_TOKEN env var is set; the token must be typed in.
api.get('/setup/status', ah(async (_req, res) => {
  const [{ n }] = await query('SELECT COUNT(*) AS n FROM users');
  res.json({ needsSetup: Number(n) === 0, setupEnabled: Boolean(process.env.SETUP_TOKEN) });
}));

api.post('/setup', loginLimiter, ah(async (req, res) => {
  const b = parse(z.object({
    setup_token: z.string().min(1).max(200),
    name: z.string().trim().min(2).max(120),
    email: z.string().trim().toLowerCase().email().max(190),
    password: z.string().max(200),
  }), req.body);
  const expected = process.env.SETUP_TOKEN;
  if (!expected || expected.length < 16) throw new HttpError(403, 'Setup is disabled. Set SETUP_TOKEN (16+ chars) in the server environment, or use npm run create-admin.');
  const a = Buffer.from(b.setup_token);
  const e = Buffer.from(expected);
  if (a.length !== e.length || !crypto.timingSafeEqual(a, e)) throw new HttpError(403, 'Wrong setup token.');
  const weak = validatePasswordStrength(b.password);
  if (weak) throw new HttpError(400, weak);
  const hash = await hashPassword(b.password);
  // Insert only if the table is still empty (atomic).
  const r = await query(
    "INSERT INTO users (name, email, role, password_hash) SELECT ?, ?, 'admin', ? FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM users)",
    [b.name, b.email, hash],
  );
  if (!r.affectedRows) throw new HttpError(409, 'Setup already completed. Please sign in.');
  req.user = { id: r.insertId };
  await audit(req, 'setup_admin_created', 'user', r.insertId);
  const csrf = await createSession(res, { id: r.insertId }, req);
  res.json({ user: { id: r.insertId, name: b.name, email: b.email, role: 'admin' }, csrfToken: csrf });
}));

// everything below requires a signed-in user
api.use(requireAuth);

api.get('/meta', ah(async (_req, res) => res.json(await appMeta())));

// ---------- call recordings (managers + admins) ----------
api.use('/calls', calls);

// ---------- Ask AI (read-only assistant, runs as the signed-in user) ----------
const aiLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: () => config.ai.questionsPerHour,
  keyGenerator: (req) => `ai:${req.user.id}`,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'You have asked a lot of questions this hour. Please try again later.' },
});

api.post('/ai/ask', aiLimiter, ah(async (req, res) => {
  const body = parse(askSchema, req.body);
  const last = body.messages[body.messages.length - 1].content;
  const r = await askAssistant(req.user, body.messages);
  // Log that a question was asked, not its text (it may contain customer details).
  await audit(req, 'ai_ask', 'user', req.user.id, { chars: last.length, turns: body.messages.length });
  res.json(r);
}));

api.post('/auth/password', ah(async (req, res) => {
  const body = parse(z.object({ current: z.string().min(1).max(200), next: z.string().max(200) }), req.body);
  const weak = validatePasswordStrength(body.next);
  if (weak) throw new HttpError(400, weak);
  const row = await one('SELECT email FROM users WHERE id = ?', [req.user.id]);
  const r = await verifyLogin(row.email, body.current);
  if (!r.ok) throw new HttpError(400, 'Current password is wrong.');
  await query('UPDATE users SET password_hash = ?, temp_password = 0 WHERE id = ?', [await hashPassword(body.next), req.user.id]);
  // sign out every other session
  await query('DELETE FROM sessions WHERE user_id = ? AND id <> ?', [req.user.id, req.session.id]);
  await audit(req, 'password_changed', 'user', req.user.id);
  res.json({ ok: true });
}));

// ---------- dashboard ----------
api.get('/dashboard', ah(async (req, res) => {
  const q = parse(z.object({ campaign_id: z.coerce.number().int().positive().optional() }), req.query);
  const [summary, today, followups, perDay, ads, hot] = await Promise.all([
    pipelineSummary(req.user, q),
    teamActivity(req.user),
    listLeads(req.user, { view: 'due', limit: 8, campaign_id: q.campaign_id }),
    leadsPerDay(req.user, { days: 30, campaign_id: q.campaign_id }),
    campaignReport(req.user, { campaign_id: q.campaign_id, group_by: 'ad_name' }),
    listLeads(req.user, { view: 'hot', limit: 5, campaign_id: q.campaign_id }),
  ]);
  res.json({ summary, today, followups: followups.leads, followupsTotal: followups.total, dueTotal: followups.due_total, hot: hot.leads, perDay, ads });
}));

api.get('/reports', ah(async (req, res) => {
  const q = parse(z.object({
    campaign_id: z.coerce.number().int().positive().optional(),
    group_by: z.enum(['ad_name', 'adset_name', 'platform', 'source_campaign', 'campaign']).default('ad_name'),
    from: ymd.optional(),
    to: ymd.optional(),
  }), req.query);
  const [rows, team] = await Promise.all([campaignReport(req.user, q), teamActivity(req.user, { from: q.from, to: q.to })]);
  res.json({ rows, team });
}));

// ---------- leads ----------
const leadListQuery = z.object({
  q: z.string().max(100).optional(),
  stage: z.string().max(30).optional(),
  campaign_id: z.coerce.number().int().positive().optional(),
  owner: z.string().max(20).optional(),
  score_label: z.enum(['hot', 'warm', 'cold']).optional(),
  view: z.enum(['due', 'followups', 'untouched', 'hot']).optional(),
  sort: z.enum(['recent', 'oldest', 'score', 'followup', 'contacted']).optional(),
  from: ymd.optional(),
  to: ymd.optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});

api.get('/leads', ah(async (req, res) => {
  res.json(await listLeads(req.user, parse(leadListQuery, req.query)));
}));

api.get('/leads/export.csv', requireRole('admin', 'manager'), ah(async (req, res) => {
  const f = parse(leadListQuery, req.query);
  const out = [];
  const cols = ['id', 'full_name', 'phone', 'email', 'website', 'campaign_name', 'stage', 'score', 'owner_name', 'call_count', 'message_count', 'last_outcome', 'last_contacted_at', 'next_followup_at', 'ad_name', 'platform', 'lead_created_at'];
  // Prevent CSV/formula injection when the file is opened in Excel / Sheets.
  const cell = (v) => {
    let s = v == null ? '' : v instanceof Date ? v.toISOString() : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return `"${s.replace(/"/g, '""')}"`;
  };
  out.push(cols.join(','));
  let offset = 0;
  for (;;) {
    const page = await listLeads(req.user, { ...f, limit: 200, offset });
    for (const l of page.leads) out.push(cols.map((c) => cell(l[c])).join(','));
    offset += 200;
    if (offset >= page.total || offset > 20000) break;
  }
  await audit(req, 'leads_exported', 'lead', null, { count: out.length - 1 });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="leads-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send(`﻿${out.join('\r\n')}`);
}));

api.post('/leads', requireRole('admin', 'manager'), ah(async (req, res) => {
  const body = parse(z.object({
    full_name: z.string().trim().min(1).max(200),
    phone: z.string().trim().min(8).max(30),
    campaign_id: z.number().int().positive().optional(),
  }).strict(), req.body);
  const r = await createLead(req.user, body);
  if (!r.existing) await audit(req, 'lead_created', 'lead', r.id);
  res.json(r);
}));

api.get('/leads/:id', ah(async (req, res) => {
  const id = parse(z.coerce.number().int().positive(), req.params.id);
  res.json(await getLead(req.user, id));
}));

// The Call button was pressed: used to match the recording when the phone names it after a saved contact.
api.post('/leads/:id/call-tap', ah(async (req, res) => {
  const id = parse(z.coerce.number().int().positive(), req.params.id);
  await recordCallTap(req.user, id);
  res.json({ ok: true });
}));

api.post('/leads/:id/activities', ah(async (req, res) => {
  const id = parse(z.coerce.number().int().positive(), req.params.id);
  const body = parse(z.object({
    type: z.enum(ACTIVITY_TYPES),
    outcome: z.enum(OUTCOMES.map((o) => o.key)).optional().nullable(),
    notes: z.string().max(5000).optional().nullable(),
    next_followup_at: isoDate.optional().nullable(),
  }), req.body);
  const r = await logActivity(req.user, id, { ...body, outcome: body.outcome || undefined });
  res.json(r);
}));

api.patch('/leads/:id', ah(async (req, res) => {
  const id = parse(z.coerce.number().int().positive(), req.params.id);
  const body = parse(z.object({
    stage: z.enum(STAGES.map((s) => s.key)).optional(),
    owner_id: z.number().int().positive().nullable().optional(),
    next_followup_at: isoDate.nullable().optional(),
    full_name: z.string().min(1).max(200).optional(),
    email: z.union([z.string().email().max(190), z.literal('')]).optional(),
    website: z.string().max(255).optional(),
    company: z.string().max(200).optional(),
  }).strict(), req.body);
  await updateLead(req.user, id, body);
  await audit(req, 'lead_updated', 'lead', id, { fields: Object.keys(body) });
  res.json({ ok: true });
}));

api.post('/leads/bulk-assign', requireRole('admin', 'manager'), ah(async (req, res) => {
  const body = parse(z.object({ lead_ids: z.array(z.number().int().positive()).min(1).max(500), owner_id: z.number().int().positive().nullable() }), req.body);
  let n = 0;
  for (const id of body.lead_ids) {
    await updateLead(req.user, id, { owner_id: body.owner_id });
    n++;
  }
  await audit(req, 'leads_bulk_assigned', 'lead', null, { count: n, owner_id: body.owner_id });
  res.json({ updated: n });
}));

// Round-robin: give every unassigned open lead of a campaign to the selected callers.
api.post('/leads/auto-assign', requireRole('admin', 'manager'), ah(async (req, res) => {
  const body = parse(z.object({ campaign_id: z.number().int().positive().optional(), user_ids: z.array(z.number().int().positive()).min(1).max(50) }), req.body);
  const leads = await listLeads(req.user, { owner: 'unassigned', stage: 'open', campaign_id: body.campaign_id, sort: 'score', limit: 200 });
  let i = 0;
  for (const l of leads.leads) {
    await updateLead(req.user, l.id, { owner_id: body.user_ids[i % body.user_ids.length] });
    i++;
  }
  await audit(req, 'leads_auto_assigned', 'lead', null, { count: i, users: body.user_ids });
  res.json({ updated: i, remaining: Math.max(leads.total - i, 0) });
}));

// ---------- import ----------
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => cb(null, /\.(xlsx|csv|tsv|txt)$/i.test(file.originalname)),
});

api.post('/import', requireRole('admin', 'manager'), upload.single('file'), ah(async (req, res) => {
  if (!req.file) throw new HttpError(400, 'Choose a .xlsx or .csv file (max 8 MB).');
  const body = parse(z.object({
    campaign_id: z.coerce.number().int().positive().optional(),
    new_campaign: z.string().trim().min(2).max(160).optional(),
    dry_run: z.enum(['0', '1']).default('1'),
  }), req.body);
  let sheets;
  try {
    sheets = readSpreadsheet(req.file.buffer, req.file.originalname);
  } catch (e) {
    throw new HttpError(400, `Could not read the file: ${e.message}`);
  }
  const mapped = mapRows(sheets);
  if (!mapped.leads.length) throw new HttpError(400, 'No leads found. The file needs a header row and a phone or email column.');
  if (mapped.leads.length > 20000) throw new HttpError(400, 'Too many rows in one file (max 20,000).');

  let campaignId = body.campaign_id;
  const dryRun = body.dry_run === '1';
  if (!campaignId && !body.new_campaign) throw new HttpError(400, 'Pick a campaign or type a new campaign name.');
  if (!campaignId && !dryRun) {
    const ex = await one('SELECT id FROM campaigns WHERE name = ?', [body.new_campaign]);
    if (ex) campaignId = ex.id;
    else {
      const r = await query('INSERT INTO campaigns (name, source, created_by) VALUES (?, ?, ?)', [body.new_campaign, 'meta', req.user.id]);
      campaignId = r.insertId;
      await audit(req, 'campaign_created', 'campaign', campaignId, { name: body.new_campaign });
    }
  }
  const summary = await importLeads({ campaignId, leads: mapped.leads, dryRun });
  if (!dryRun) await audit(req, 'leads_imported', 'campaign', campaignId, { file: req.file.originalname.slice(0, 100), ...summary });
  res.json({
    dryRun,
    campaign_id: campaignId || null,
    sheets: sheets.map((s) => s.name),
    columns: mapped.columns,
    skippedEmptyRows: mapped.skippedEmpty,
    summary,
    sample: mapped.leads.slice(0, 3).map((l) => ({ full_name: l.full_name, phone: l.phone_normalized, email: l.email, answers: Object.keys(l.answers).length })),
  });
}));

// ---------- campaigns ----------
api.get('/campaigns', ah(async (_req, res) => {
  const rows = await query(
    `SELECT c.id, c.name, c.source, c.description, c.is_active, c.created_at,
       COUNT(l.id) AS leads, SUM(l.stage = 'won') AS won, SUM(l.call_count + l.message_count > 0) AS contacted
     FROM campaigns c LEFT JOIN leads l ON l.campaign_id = c.id GROUP BY c.id ORDER BY c.is_active DESC, c.created_at DESC`,
  );
  res.json(rows.map((r) => ({ ...r, leads: Number(r.leads), won: Number(r.won || 0), contacted: Number(r.contacted || 0) })));
}));

const campaignBody = z.object({
  name: z.string().trim().min(2).max(160),
  source: z.enum(['meta', 'google', 'website', 'referral', 'manual', 'other']).default('meta'),
  description: z.string().max(2000).optional().nullable(),
  is_active: z.boolean().optional(),
});

api.post('/campaigns', requireRole('admin', 'manager'), ah(async (req, res) => {
  const b = parse(campaignBody, req.body);
  const ex = await one('SELECT id FROM campaigns WHERE name = ?', [b.name]);
  if (ex) throw new HttpError(409, 'A campaign with this name already exists.');
  const r = await query('INSERT INTO campaigns (name, source, description, created_by) VALUES (?, ?, ?, ?)', [b.name, b.source, b.description || null, req.user.id]);
  await audit(req, 'campaign_created', 'campaign', r.insertId, { name: b.name });
  res.json({ id: r.insertId });
}));

api.patch('/campaigns/:id', requireRole('admin', 'manager'), ah(async (req, res) => {
  const id = parse(z.coerce.number().int().positive(), req.params.id);
  const b = parse(campaignBody.partial(), req.body);
  const sets = [];
  const params = [];
  for (const [k, v] of Object.entries(b)) {
    sets.push(`${k} = ?`);
    params.push(typeof v === 'boolean' ? (v ? 1 : 0) : v);
  }
  if (sets.length) await query(`UPDATE campaigns SET ${sets.join(', ')} WHERE id = ?`, [...params, id]);
  await audit(req, 'campaign_updated', 'campaign', id, { fields: Object.keys(b) });
  res.json({ ok: true });
}));

// ---------- users (admin) ----------
api.get('/users', requireRole('admin', 'manager'), ah(async (_req, res) => {
  res.json(await query('SELECT id, name, email, role, is_active, last_login_at, created_at FROM users ORDER BY is_active DESC, name'));
}));

api.post('/users', requireRole('admin'), ah(async (req, res) => {
  const b = parse(z.object({
    name: z.string().trim().min(2).max(120),
    email: z.string().trim().toLowerCase().email().max(190),
    role: z.enum(ROLES),
    password: z.string().max(200),
  }), req.body);
  const weak = validatePasswordStrength(b.password);
  if (weak) throw new HttpError(400, weak);
  if (await one('SELECT id FROM users WHERE email = ?', [b.email])) throw new HttpError(409, 'A user with this email already exists.');
  const r = await query('INSERT INTO users (name, email, role, password_hash) VALUES (?, ?, ?, ?)', [b.name, b.email, b.role, await hashPassword(b.password)]);
  await audit(req, 'user_created', 'user', r.insertId, { role: b.role });
  res.json({ id: r.insertId });
}));

api.patch('/users/:id', requireRole('admin'), ah(async (req, res) => {
  const id = parse(z.coerce.number().int().positive(), req.params.id);
  const b = parse(z.object({
    name: z.string().trim().min(2).max(120).optional(),
    role: z.enum(ROLES).optional(),
    is_active: z.boolean().optional(),
    password: z.string().max(200).optional(),
  }).strict(), req.body);
  if (id === req.user.id && (b.role && b.role !== 'admin' || b.is_active === false)) {
    throw new HttpError(400, 'You cannot remove your own admin access.');
  }
  const sets = [];
  const params = [];
  if (b.name) { sets.push('name = ?'); params.push(b.name); }
  if (b.role) { sets.push('role = ?'); params.push(b.role); }
  if (b.is_active !== undefined) { sets.push('is_active = ?'); params.push(b.is_active ? 1 : 0); }
  if (b.password) {
    const weak = validatePasswordStrength(b.password);
    if (weak) throw new HttpError(400, weak);
    sets.push('password_hash = ?', 'temp_password = 0', 'failed_logins = 0', 'locked_until = NULL');
    params.push(await hashPassword(b.password));
  }
  if (sets.length) await query(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`, [...params, id]);
  if (b.is_active === false || b.password || b.role) {
    await query('DELETE FROM sessions WHERE user_id = ?', [id]);
    if (b.is_active === false) await query('UPDATE api_tokens SET revoked_at = UTC_TIMESTAMP() WHERE user_id = ? AND revoked_at IS NULL', [id]);
  }
  await audit(req, 'user_updated', 'user', id, { fields: Object.keys(b).filter((k) => k !== 'password'), password_reset: Boolean(b.password) });
  res.json({ ok: true });
}));

// ---------- password reset email (admin) ----------
// ---------- from which score a lead is hot / warm / cold (admin) ----------
api.get('/score-levels', requireRole('admin'), ah(async (_req, res) => res.json(await scoreLevelsForAdmin())));

api.put('/score-levels', requireRole('admin'), ah(async (req, res) => {
  const b = parse(levelsSchema, req.body);
  await saveScoreLevels(b);
  await audit(req, 'score_levels_saved', 'settings', null, b);
  res.json(await scoreLevelsForAdmin());
}));

api.get('/mail', requireRole('admin'), ah(async (_req, res) => res.json(await mailStatus())));

api.put('/mail', requireRole('admin'), ah(async (req, res) => {
  const b = parse(z.object({
    provider: z.enum(Object.keys(MAIL_PROVIDERS)),
    user: z.string().trim().toLowerCase().email().max(190),
    to: z.string().trim().toLowerCase().email().max(190),
    password: z.string().max(200).optional(),
  }).strict(), req.body);
  await saveMail(b);
  await audit(req, 'reset_mail_saved', 'settings', null, { provider: b.provider });
  res.json(await mailStatus());
}));

api.delete('/mail', requireRole('admin'), ah(async (req, res) => {
  await removeMail();
  await audit(req, 'reset_mail_removed', 'settings');
  res.json(await mailStatus());
}));

// ---------- permanent deletes (admin) ----------
const rowId = (req) => parse(z.coerce.number().int().positive(), req.params.id);

api.delete('/leads/:id', requireRole('admin'), ah(async (req, res) => {
  const id = rowId(req);
  const r = await deleteLead(id);
  await audit(req, 'lead_deleted', 'lead', id, r);
  res.json({ ok: true });
}));

api.delete('/campaigns/:id', requireRole('admin'), ah(async (req, res) => {
  const id = rowId(req);
  const r = await deleteCampaign(id);
  await audit(req, 'campaign_deleted', 'campaign', id, r);
  res.json(r);
}));

api.delete('/users/:id', requireRole('admin'), ah(async (req, res) => {
  const id = rowId(req);
  await deleteUser(id, req.user.id);
  await audit(req, 'user_deleted', 'user', id);
  res.json({ ok: true });
}));

api.get('/data/counts', requireRole('admin'), ah(async (_req, res) => res.json(await dataCounts())));

api.post('/data/delete-all', requireRole('admin'), ah(async (req, res) => {
  parse(z.object({ confirm: z.literal('DELETE') }).strict(), req.body);
  const r = await deleteAllData();
  await audit(req, 'all_data_deleted', 'data', null, r);
  res.json(r);
}));

// ---------- personal access tokens (for Claude / MCP) ----------
api.get('/tokens', ah(async (req, res) => {
  res.json(await query('SELECT id, name, token_prefix, last_used_at, created_at FROM api_tokens WHERE user_id = ? AND revoked_at IS NULL ORDER BY created_at DESC', [req.user.id]));
}));

api.post('/tokens', ah(async (req, res) => {
  const b = parse(z.object({ name: z.string().trim().min(2).max(80) }), req.body);
  const [{ n }] = await query('SELECT COUNT(*) AS n FROM api_tokens WHERE user_id = ? AND revoked_at IS NULL', [req.user.id]);
  if (Number(n) >= 10) throw new HttpError(400, 'Maximum 10 active tokens. Revoke an old one first.');
  const token = await createApiToken(req.user.id, b.name);
  await audit(req, 'api_token_created', 'user', req.user.id, { name: b.name });
  res.json({ token, mcpUrl: `${config.appOrigin}/mcp` });
}));

api.delete('/tokens/:id', ah(async (req, res) => {
  const id = parse(z.coerce.number().int().positive(), req.params.id);
  await query('UPDATE api_tokens SET revoked_at = UTC_TIMESTAMP() WHERE id = ? AND user_id = ?', [id, req.user.id]);
  await audit(req, 'api_token_revoked', 'api_token', id);
  res.json({ ok: true });
}));

// How long the Security Log keeps entries (admin). The change itself is logged and is never older than the chosen time.
api.get('/audit/settings', requireRole('admin'), ah(async (_req, res) => res.json(await auditLogInfo())));

api.put('/audit/settings', requireRole('admin'), ah(async (req, res) => {
  const b = parse(logKeepSchema, req.body);
  const out = await saveLogKeepDays(b.keep_days);
  await audit(req, 'audit_retention_saved', 'settings', null, { keep_days: b.keep_days, removed: out.removed });
  res.json(out);
}));

api.get('/audit', requireRole('admin'), ah(async (_req, res) => {
  res.json(await query(
    `SELECT a.id, a.action, a.entity, a.entity_id, a.meta, a.ip, a.created_at, u.name AS user_name
     FROM audit_log a LEFT JOIN users u ON u.id = a.user_id ORDER BY a.id DESC LIMIT 200`,
  ));
}));
