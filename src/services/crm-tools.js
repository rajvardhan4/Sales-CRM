// Read-only CRM tools shared by the MCP server (src/mcp.js) and the in-app "Ask AI" assistant
// (src/services/assistant.js). Each tool runs AS the signed-in user, so role scoping
// (callers only see their own + unassigned leads) is applied by the services exactly like the app.
import { z } from 'zod';
import { query, one } from '../db.js';
import { STAGES } from '../constants.js';
import {
  listLeads, getLead, pipelineSummary, teamActivity, campaignReport, leadsPerDay, HttpError,
} from './leads.js';
import { localDate, isYmd } from './time.js';

const ymd = z.string().refine(isYmd, 'Use YYYY-MM-DD').describe('Date in YYYY-MM-DD (India time)');

export function compactLead(l) {
  return {
    id: l.id, name: l.full_name, phone: l.phone, email: l.email, website: l.website, campaign: l.campaign_name,
    stage: l.stage, score: l.score, score_label: l.score_label, owner: l.owner_name, calls: l.call_count,
    messages: l.message_count, last_outcome: l.last_outcome, last_contacted_at: l.last_contacted_at,
    next_followup_at: l.next_followup_at, lead_date: l.lead_created_at, ad: l.ad_name, platform: l.platform,
  };
}

export async function resolveOwner(emailOrMe, user) {
  if (!emailOrMe) return undefined;
  if (emailOrMe === 'me') return user.id;
  const u = await one('SELECT id FROM users WHERE email = ? AND is_active = 1', [emailOrMe.toLowerCase()]);
  if (!u) throw new HttpError(400, `No active user with email ${emailOrMe}`);
  return u.id;
}

// shape = zod raw shape (MCP wants the shape; the assistant wraps it in z.object()).
export const READ_TOOLS = [
  {
    name: 'list_campaigns',
    title: 'List campaigns',
    description: 'All campaigns (lead sources) with lead counts. Use the id to filter other tools.',
    shape: {},
    run: async () => {
      const rows = await query(
        `SELECT c.id, c.name, c.source, c.is_active, COUNT(l.id) AS leads, MIN(l.lead_created_at) AS first_lead, MAX(l.lead_created_at) AS last_lead
         FROM campaigns c LEFT JOIN leads l ON l.campaign_id = c.id GROUP BY c.id ORDER BY c.created_at DESC`,
      );
      return rows.map((r) => ({ ...r, leads: Number(r.leads), is_active: Boolean(r.is_active) }));
    },
  },
  {
    name: 'pipeline_summary',
    title: 'Pipeline summary',
    description: 'Headline numbers: total leads, how many were called / messaged / not touched yet, hot leads, follow-ups due, count per stage and conversion. Optional filters by campaign and lead date range.',
    shape: {
      campaign_id: z.number().int().positive().optional(),
      from: ymd.optional(),
      to: ymd.optional(),
    },
    run: (user, a) => pipelineSummary(user, a),
  },
  {
    name: 'search_leads',
    title: 'Search / filter leads',
    description: 'Find leads by text (name, phone, email, website) and filters, sorted as asked. view=followups gives leads due for follow-up today or overdue; view=untouched gives leads nobody has contacted; view=hot gives open hot leads. Returns total plus one page of leads.',
    shape: {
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
    run: async (user, a) => {
      let owner = a.owner;
      if (owner && owner !== 'me' && owner !== 'unassigned') owner = String(await resolveOwner(owner, user));
      const r = await listLeads(user, { ...a, q: a.query, owner });
      return { total: r.total, returned: r.leads.length, offset: r.offset, leads: r.leads.map(compactLead) };
    },
  },
  {
    name: 'get_lead',
    title: 'Get lead details',
    description: 'Full profile of one lead: contact info, every form answer, score with reasons, owner, and the complete call/message history with notes.',
    shape: { lead_id: z.number().int().positive() },
    run: async (user, { lead_id }) => {
      const l = await getLead(user, lead_id);
      return {
        ...compactLead(l),
        company: l.company, adset: l.adset_name, source_campaign: l.source_campaign, form: l.form_name,
        answers: l.answers, score_reasons: l.score_reasons, possible_duplicates: l.duplicates,
        history: l.activities.map((x) => ({ at: x.created_at, by: x.user_name, type: x.type, outcome: x.outcome, notes: x.notes, change: x.meta, via: x.via })),
      };
    },
  },
  {
    name: 'followups_due',
    title: "Today's call list",
    description: "Leads whose follow-up is due today or overdue (oldest first), then — if include_untouched — the best uncontacted leads. Use this to plan a telecaller's day.",
    shape: {
      owner: z.string().max(190).optional().describe('"me" or a user email; default = everyone you can see'),
      include_untouched: z.boolean().default(true),
      limit: z.number().int().min(1).max(100).default(30),
    },
    run: async (user, a) => {
      const owner = a.owner ? String(await resolveOwner(a.owner, user)) : undefined;
      const due = await listLeads(user, { view: 'followups', owner, limit: a.limit });
      const out = { today: localDate(), followups_due: due.total, followups: due.leads.map(compactLead) };
      if (a.include_untouched) {
        const fresh = await listLeads(user, { view: 'untouched', owner, limit: Math.max(a.limit - due.leads.length, 5) });
        out.untouched_total = fresh.total;
        out.best_untouched = fresh.leads.map(compactLead);
      }
      return out;
    },
  },
  {
    name: 'team_activity',
    title: 'Team activity',
    description: 'Calls, messages, connects, interested and meetings per telecaller for a date range (default today).',
    shape: { from: ymd.optional(), to: ymd.optional() },
    run: async (user, a) => ({ from: a.from || localDate(), to: a.to || a.from || localDate(), team: await teamActivity(user, a) }),
  },
  {
    name: 'campaign_report',
    title: 'Campaign / ad quality report',
    description: 'Lead quality grouped by ad, ad set, platform, source campaign or CRM campaign: leads, average score, hot, contacted, qualified, meetings, won, junk. Shows which ads bring leads that actually convert.',
    shape: {
      campaign_id: z.number().int().positive().optional(),
      group_by: z.enum(['ad_name', 'adset_name', 'platform', 'source_campaign', 'campaign']).default('ad_name'),
    },
    run: (user, a) => campaignReport(user, a),
  },
  {
    name: 'leads_per_day',
    title: 'Leads per day',
    description: 'Number of new leads per day for the last N days.',
    shape: { days: z.number().int().min(1).max(180).default(30), campaign_id: z.number().int().positive().optional() },
    run: (user, a) => leadsPerDay(user, a),
  },
];
