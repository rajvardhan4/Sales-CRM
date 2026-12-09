// MCP server: lets Claude read and update the CRM through tools.
// Transport: Streamable HTTP at POST /mcp (stateless — a fresh server per request).
// Auth: "Authorization: Bearer crm_…" personal access token created in Settings → Claude connector.
// Each tool runs AS the token's user, so role scoping (caller vs manager) applies exactly like the app.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { query, one } from './db.js';
import { userFromBearer, audit } from './security.js';
import { STAGES, OUTCOMES, ACTIVITY_TYPES } from './constants.js';
import {
  listLeads, getLead, logActivity, updateLead, pipelineSummary, teamActivity, campaignReport, leadsPerDay, HttpError,
} from './services/leads.js';
import { localDate, isYmd } from './services/time.js';

const ymd = z.string().refine(isYmd, 'Use YYYY-MM-DD').describe('Date in YYYY-MM-DD (India time)');
const ok = (data) => ({ content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] });
const fail = (msg) => ({ content: [{ type: 'text', text: `Error: ${msg}` }], isError: true });

function compactLead(l) {
  return {
    id: l.id, name: l.full_name, phone: l.phone, email: l.email, website: l.website, campaign: l.campaign_name,
    stage: l.stage, score: l.score, score_label: l.score_label, owner: l.owner_name, calls: l.call_count,
    messages: l.message_count, last_outcome: l.last_outcome, last_contacted_at: l.last_contacted_at,
    next_followup_at: l.next_followup_at, lead_date: l.lead_created_at, ad: l.ad_name, platform: l.platform,
  };
}

async function resolveOwner(emailOrMe, user) {
  if (!emailOrMe) return undefined;
  if (emailOrMe === 'me') return user.id;
  const u = await one('SELECT id FROM users WHERE email = ? AND is_active = 1', [emailOrMe.toLowerCase()]);
  if (!u) throw new HttpError(400, `No active user with email ${emailOrMe}`);
  return u.id;
}

function buildServer(user, req) {
  const server = new McpServer(
    { name: 'sales-pipeline-crm', version: '1.0.0' },
    {
      instructions:
        `You are connected to the company's Sales Pipeline CRM as ${user.name} (${user.role}). ` +
        `Today is ${localDate()} (India time). Leads come from ad campaigns (mostly Meta lead forms) and are worked by telecallers. ` +
        'Stages: ' + STAGES.map((s) => s.key).join(', ') + '. Scores are 0-100 (hot >= 70, warm 50-69, cold < 50) from rules; ' +
        'read the lead form answers yourself to judge real intent — the revenue answer is often the form default and unreliable. ' +
        'Never invent numbers: always call a tool. Ask before logging activities or changing stages unless the user clearly asked you to.',
    },
  );

  const wrap = (fn) => async (args) => {
    try {
      return ok(await fn(args));
    } catch (e) {
      if (e instanceof HttpError || e?.name === 'ZodError') return fail(e.message);
      console.error('MCP tool error', e);
      return fail('Internal error while running this tool.');
    }
  };

  server.registerTool('list_campaigns', {
    title: 'List campaigns',
    description: 'All campaigns (lead sources) with lead counts. Use the id to filter other tools.',
    inputSchema: {},
    annotations: { readOnlyHint: true },
  }, wrap(async () => {
    const rows = await query(
      `SELECT c.id, c.name, c.source, c.is_active, COUNT(l.id) AS leads, MIN(l.lead_created_at) AS first_lead, MAX(l.lead_created_at) AS last_lead
       FROM campaigns c LEFT JOIN leads l ON l.campaign_id = c.id GROUP BY c.id ORDER BY c.created_at DESC`,
    );
    return rows.map((r) => ({ ...r, leads: Number(r.leads), is_active: Boolean(r.is_active) }));
  }));

  server.registerTool('pipeline_summary', {
    title: 'Pipeline summary',
    description: 'Headline numbers: total leads, how many were called / messaged / not touched yet, hot leads, follow-ups due, count per stage and conversion. Optional filters by campaign and lead date range.',
    inputSchema: {
      campaign_id: z.number().int().positive().optional(),
      from: ymd.optional(),
      to: ymd.optional(),
    },
    annotations: { readOnlyHint: true },
  }, wrap(async (a) => pipelineSummary(user, a)));

  server.registerTool('search_leads', {
    title: 'Search / filter leads',
    description: 'Find leads by text (name, phone, email, website) and filters. view=followups gives leads due for follow-up today or overdue; view=untouched gives leads nobody has contacted; view=hot gives open hot leads.',
    inputSchema: {
      query: z.string().max(100).optional().describe('Name, phone digits, email or website'),
      stage: z.enum(['open', ...STAGES.map((s) => s.key)]).optional(),
      campaign_id: z.number().int().positive().optional(),
      score_label: z.enum(['hot', 'warm', 'cold']).optional(),
      view: z.enum(['followups', 'untouched', 'hot']).optional(),
      owner: z.string().max(190).optional().describe('"me", "unassigned" or a user email'),
      from: ymd.optional().describe('Lead created on/after'),
      to: ymd.optional().describe('Lead created on/before'),
      sort: z.enum(['recent', 'oldest', 'score', 'followup', 'contacted']).optional(),
      limit: z.number().int().min(1).max(100).default(25),
      offset: z.number().int().min(0).default(0),
    },
    annotations: { readOnlyHint: true },
  }, wrap(async (a) => {
    let owner = a.owner;
    if (owner && owner !== 'me' && owner !== 'unassigned') owner = String(await resolveOwner(owner, user));
    const r = await listLeads(user, { ...a, q: a.query, owner });
    return { total: r.total, returned: r.leads.length, offset: r.offset, leads: r.leads.map(compactLead) };
  }));

  server.registerTool('get_lead', {
    title: 'Get lead details',
    description: 'Full profile of one lead: contact info, every form answer, score with reasons, owner, and the complete call/message history with notes.',
    inputSchema: { lead_id: z.number().int().positive() },
    annotations: { readOnlyHint: true },
  }, wrap(async ({ lead_id }) => {
    const l = await getLead(user, lead_id);
    return {
      ...compactLead(l),
      company: l.company, adset: l.adset_name, source_campaign: l.source_campaign, form: l.form_name,
      answers: l.answers, score_reasons: l.score_reasons, possible_duplicates: l.duplicates,
      history: l.activities.map((x) => ({ at: x.created_at, by: x.user_name, type: x.type, outcome: x.outcome, notes: x.notes, change: x.meta, via: x.via })),
    };
  }));

  server.registerTool('followups_due', {
    title: "Today's call list",
    description: 'Leads whose follow-up is due today or overdue (oldest first), then — if include_untouched — the best uncontacted leads. Use this to plan a telecaller\'s day.',
    inputSchema: {
      owner: z.string().max(190).optional().describe('"me" or a user email; default = everyone you can see'),
      include_untouched: z.boolean().default(true),
      limit: z.number().int().min(1).max(100).default(30),
    },
    annotations: { readOnlyHint: true },
  }, wrap(async (a) => {
    const owner = a.owner ? String(await resolveOwner(a.owner, user)) : undefined;
    const due = await listLeads(user, { view: 'followups', owner, limit: a.limit });
    const out = { today: localDate(), followups_due: due.total, followups: due.leads.map(compactLead) };
    if (a.include_untouched) {
      const fresh = await listLeads(user, { view: 'untouched', owner, limit: Math.max(a.limit - due.leads.length, 5) });
      out.untouched_total = fresh.total;
      out.best_untouched = fresh.leads.map(compactLead);
    }
    return out;
  }));

  server.registerTool('team_activity', {
    title: 'Team activity',
    description: 'Calls, messages, connects, interested and meetings per telecaller for a date range (default today).',
    inputSchema: { from: ymd.optional(), to: ymd.optional() },
    annotations: { readOnlyHint: true },
  }, wrap(async (a) => ({ from: a.from || localDate(), to: a.to || a.from || localDate(), team: await teamActivity(user, a) })));

  server.registerTool('campaign_report', {
    title: 'Campaign / ad quality report',
    description: 'Lead quality grouped by ad, ad set, platform, source campaign or CRM campaign: leads, average score, hot, contacted, qualified, meetings, won, junk. Shows which ads bring leads that actually convert.',
    inputSchema: {
      campaign_id: z.number().int().positive().optional(),
      group_by: z.enum(['ad_name', 'adset_name', 'platform', 'source_campaign', 'campaign']).default('ad_name'),
    },
    annotations: { readOnlyHint: true },
  }, wrap(async (a) => campaignReport(user, a)));

  server.registerTool('leads_per_day', {
    title: 'Leads per day',
    description: 'Number of new leads per day for the last N days.',
    inputSchema: { days: z.number().int().min(1).max(180).default(30), campaign_id: z.number().int().positive().optional() },
    annotations: { readOnlyHint: true },
  }, wrap(async (a) => leadsPerDay(user, a)));

  server.registerTool('log_activity', {
    title: 'Log a call / message / note',
    description: 'Record what happened with a lead. Outcome moves the lead through the pipeline automatically (e.g. interested -> qualified, not_interested -> lost). Optionally set the next follow-up time (ISO 8601, e.g. 2026-12-10T17:00:00+05:30).',
    inputSchema: {
      lead_id: z.number().int().positive(),
      type: z.enum(ACTIVITY_TYPES),
      outcome: z.enum(OUTCOMES.map((o) => o.key)).optional(),
      notes: z.string().max(5000).optional(),
      next_followup_at: z.string().max(40).optional().describe('ISO 8601 datetime, or omit'),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  }, wrap(async (a) => {
    if (a.next_followup_at && Number.isNaN(Date.parse(a.next_followup_at))) throw new HttpError(400, 'next_followup_at is not a valid date');
    const r = await logActivity(user, a.lead_id, { ...a, via: 'claude' });
    await audit(req, 'mcp_log_activity', 'lead', a.lead_id, { type: a.type, outcome: a.outcome });
    return { ok: true, lead_id: a.lead_id, stage_now: r.stage };
  }));

  server.registerTool('update_lead', {
    title: 'Update a lead',
    description: 'Change stage, owner (by user email, or "unassigned") and/or next follow-up time of one lead.',
    inputSchema: {
      lead_id: z.number().int().positive(),
      stage: z.enum(STAGES.map((s) => s.key)).optional(),
      owner_email: z.string().max(190).optional().describe('User email, "me", or "unassigned"'),
      next_followup_at: z.string().max(40).nullable().optional().describe('ISO 8601 datetime or null to clear'),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  }, wrap(async (a) => {
    const input = {};
    if (a.stage) input.stage = a.stage;
    if (a.owner_email) input.owner_id = a.owner_email === 'unassigned' ? null : await resolveOwner(a.owner_email, user);
    if (a.next_followup_at !== undefined) {
      if (a.next_followup_at && Number.isNaN(Date.parse(a.next_followup_at))) throw new HttpError(400, 'next_followup_at is not a valid date');
      input.next_followup_at = a.next_followup_at;
    }
    await updateLead(user, a.lead_id, input, 'claude');
    await audit(req, 'mcp_update_lead', 'lead', a.lead_id, { fields: Object.keys(input) });
    return { ok: true, lead_id: a.lead_id };
  }));

  server.registerPrompt('daily_call_plan', {
    title: 'Plan my calls for today',
    description: 'Builds a prioritised call list with talking points for each lead.',
  }, () => ({
    messages: [{
      role: 'user',
      content: {
        type: 'text',
        text: 'Use followups_due (owner "me") and get_lead for the top leads. Give me a prioritised call list for today: ' +
          'overdue follow-ups first, then the hottest untouched leads. For each lead write one line on why they matter ' +
          '(from their form answers and history) and one suggested opening question. End with the pipeline_summary numbers.',
      },
    }],
  }));

  server.registerPrompt('weekly_report', {
    title: 'Weekly sales report',
    description: 'Summary of the last 7 days for the boss.',
  }, () => ({
    messages: [{
      role: 'user',
      content: {
        type: 'text',
        text: 'Write a short weekly sales report: use pipeline_summary, team_activity for the last 7 days, campaign_report by ad_name, ' +
          'and leads_per_day for 7 days. Cover: new leads, how many were contacted, who did what, which ads bring the best leads, ' +
          'stuck leads, and 3 concrete recommendations.',
      },
    }],
  }));

  return server;
}

export async function handleMcp(req, res) {
  const user = await userFromBearer(req);
  if (!user) {
    res.setHeader('WWW-Authenticate', 'Bearer realm="sales-pipeline-crm"');
    return res.status(401).json({ jsonrpc: '2.0', error: { code: -32001, message: 'Missing or invalid access token. Create one in CRM → Settings → Claude connector.' }, id: null });
  }
  req.user = user;
  const server = buildServer(user, req);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on('close', () => {
    transport.close();
    server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
}
