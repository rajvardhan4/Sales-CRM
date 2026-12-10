// MCP server: lets Claude read and update the CRM through tools.
// Transport: Streamable HTTP at POST /mcp (stateless — a fresh server per request).
// Auth: "Authorization: Bearer crm_…" personal access token created in Settings → Claude connector.
// Each tool runs AS the token's user, so role scoping (caller vs manager) applies exactly like the app.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { userFromBearer, audit } from './security.js';
import { STAGES, OUTCOMES, ACTIVITY_TYPES } from './constants.js';
import { logActivity, updateLead, HttpError } from './services/leads.js';
import { localDate } from './services/time.js';
import { scoreLevels } from './services/score-levels.js';
import { READ_TOOLS, resolveOwner } from './services/crm-tools.js';

const ok = (data) => ({ content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] });
const fail = (msg) => ({ content: [{ type: 'text', text: `Error: ${msg}` }], isError: true });

function buildServer(user, req, { hot, warm }) {
  const server = new McpServer(
    { name: 'sales-pipeline-crm', version: '1.0.0' },
    {
      instructions:
        `You are connected to the company's Sales Pipeline CRM as ${user.name} (${user.role}). ` +
        `Today is ${localDate()} (India time). Leads come from ad campaigns (mostly Meta lead forms) and are worked by telecallers. ` +
        'Stages: ' + STAGES.map((s) => s.key).join(', ') + `. Scores are 0-100 (hot >= ${hot}, warm ${warm}-${hot - 1}, cold < ${warm}) from rules; ` +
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

  // Read-only tools (shared with the in-app assistant).
  for (const t of READ_TOOLS) {
    server.registerTool(t.name, {
      title: t.title,
      description: t.description,
      inputSchema: t.shape,
      annotations: { readOnlyHint: true },
    }, wrap(async (args) => t.run(user, args)));
  }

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
  const server = buildServer(user, req, await scoreLevels());
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on('close', () => {
    transport.close();
    server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
}
