// All lead / pipeline business logic lives here so the web API and the MCP server
// behave identically. Every function takes the acting `user` and applies role scoping:
//   admin, manager -> all leads
//   caller         -> leads assigned to them + unassigned leads
import { query, one, rawQuery, tx } from '../db.js';
import {
  STAGES, STAGE_KEYS, CLOSED_STAGES, CONTACT_TYPES, MESSAGE_TYPES, OUTCOMES, NOT_REACHED, TALKED, stageAfterOutcome,
} from '../constants.js';
import { scoreLead } from './scoring.js';
import { scoreLabel, scoreLevels } from './score-levels.js';
import { normalizePhone } from './importer.js';
import { dayRange, dateRange, localDate } from './time.js';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const isManager = (user) => user.role === 'admin' || user.role === 'manager';

function scope(user, alias = 'l') {
  if (isManager(user)) return { sql: '1=1', params: [] };
  return { sql: `(${alias}.owner_id = ? OR ${alias}.owner_id IS NULL)`, params: [user.id] };
}

const parseJson = (v, fallback) => {
  if (v == null) return fallback;
  if (typeof v === 'object') return v;
  try {
    return JSON.parse(v);
  } catch {
    return fallback;
  }
};

function shapeLead(row, levels) {
  return {
    id: row.id,
    campaign_id: row.campaign_id,
    campaign_name: row.campaign_name ?? undefined,
    full_name: row.full_name,
    phone: row.phone_normalized || row.phone,
    email: row.email,
    website: row.website,
    company: row.company,
    platform: row.platform,
    ad_name: row.ad_name,
    adset_name: row.adset_name,
    source_campaign: row.source_campaign,
    form_name: row.form_name,
    stage: row.stage,
    owner_id: row.owner_id,
    owner_name: row.owner_name ?? null,
    score: row.score,
    score_label: scoreLabel(row.score, levels),
    is_junk: Boolean(row.is_junk),
    duplicate_of: row.duplicate_of,
    call_count: row.call_count,
    message_count: row.message_count,
    last_contacted_at: row.last_contacted_at,
    last_outcome: row.last_outcome,
    next_followup_at: row.next_followup_at,
    lead_created_at: row.lead_created_at,
    created_at: row.created_at,
    // only in the "due" view: why the lead is in the list
    ...(row.is_due === undefined ? {} : { due_group: Number(row.is_due) ? 'followup' : 'not_connected', tapped_at: row.tapped_at ?? null }),
  };
}

// Call button pressed, but no recording came for it: most likely nobody picked up. Ten minutes leave time for the call itself.
const OPEN_TAP = 'FROM call_taps t WHERE t.lead_id = l.id AND t.recording_id IS NULL AND t.tapped_at < UTC_TIMESTAMP() - INTERVAL 10 MINUTE';

// Everything shapeLead needs; not the form answers (large, and lists do not show them).
const LIST_COLS = ['id', 'campaign_id', 'full_name', 'phone', 'phone_normalized', 'email', 'website', 'company', 'platform', 'ad_name',
  'adset_name', 'source_campaign', 'form_name', 'stage', 'owner_id', 'score', 'is_junk', 'duplicate_of', 'call_count', 'message_count',
  'last_contacted_at', 'last_outcome', 'next_followup_at', 'lead_created_at', 'created_at'].map((c) => `l.${c}`).join(', ');

const SORTS = {
  recent: 'COALESCE(l.lead_created_at, l.created_at) DESC, l.id DESC',
  oldest: 'COALESCE(l.lead_created_at, l.created_at) ASC, l.id ASC',
  score: 'l.score DESC, l.id DESC',
  followup: 'l.next_followup_at IS NULL, l.next_followup_at ASC, l.score DESC',
  contacted: 'l.last_contacted_at IS NULL, l.last_contacted_at DESC',
};

/**
 * filters: { q, stage ('open' | stage key), campaign_id, owner ('me'|'unassigned'|id), score_label,
 *            view ('due'|'followups'|'untouched'|'hot'), sort, limit, offset, from, to (YYYY-MM-DD lead date) }
 */
export async function listLeads(user, f = {}) {
  const levels = await scoreLevels();
  const where = [];
  const params = [];
  const s = scope(user);
  where.push(s.sql);
  params.push(...s.params);

  if (f.q) {
    const like = `%${String(f.q).trim().slice(0, 100).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const digits = String(f.q).replace(/\D/g, '');
    where.push(`(l.full_name LIKE ? OR l.email LIKE ? OR l.website LIKE ? OR l.company LIKE ?${digits.length >= 4 ? ' OR l.phone_normalized LIKE ?' : ''})`);
    params.push(like, like, like, like);
    if (digits.length >= 4) params.push(`%${digits}%`);
  }
  if (f.stage === 'open') {
    where.push(`l.stage NOT IN (${CLOSED_STAGES.map(() => '?').join(',')})`);
    params.push(...CLOSED_STAGES);
  } else if (f.stage && STAGE_KEYS.includes(f.stage)) {
    where.push('l.stage = ?');
    params.push(f.stage);
  }
  if (f.campaign_id) {
    where.push('l.campaign_id = ?');
    params.push(Number(f.campaign_id));
  }
  if (f.owner === 'me') {
    where.push('l.owner_id = ?');
    params.push(user.id);
  } else if (f.owner === 'unassigned') {
    where.push('l.owner_id IS NULL');
  } else if (f.owner && /^\d+$/.test(String(f.owner))) {
    where.push('l.owner_id = ?');
    params.push(Number(f.owner));
  }
  if (f.score_label === 'hot') {
    where.push('l.score >= ?');
    params.push(levels.hot);
  } else if (f.score_label === 'warm') {
    where.push('l.score >= ? AND l.score < ?');
    params.push(levels.warm, levels.hot);
  } else if (f.score_label === 'cold') {
    where.push('l.score < ?');
    params.push(levels.warm);
  }

  if (f.from || f.to) {
    const r = dateRange(f.from, f.to);
    if (r.start) {
      where.push('COALESCE(l.lead_created_at, l.created_at) >= ?');
      params.push(r.start);
    }
    if (r.end) {
      where.push('COALESCE(l.lead_created_at, l.created_at) < ?');
      params.push(r.end);
    }
  }

  let sort = SORTS[f.sort] || SORTS.recent;
  let extraCols = '';
  const colParams = [];
  const sortParams = [];
  let dueCount = '';
  if (f.view === 'due') {
    // "Due now": follow-ups due today or overdue, then every open lead that was tried but not reached.
    const { end } = dayRange();
    const isDue = '(l.next_followup_at IS NOT NULL AND l.next_followup_at < ?)';
    const marks = NOT_REACHED.map(() => '?').join(',');
    where.push(`l.stage NOT IN (${CLOSED_STAGES.map(() => '?').join(',')}) AND (${isDue} OR l.stage = 'attempted' OR l.last_outcome IN (${marks}) OR (l.stage = 'new' AND EXISTS (SELECT 1 ${OPEN_TAP})))`);
    params.push(...CLOSED_STAGES, end, ...NOT_REACHED);
    extraCols = `, ${isDue} AS is_due, (SELECT MAX(t.tapped_at) ${OPEN_TAP}) AS tapped_at`;
    dueCount = `, SUM(${isDue}) AS due`;
    colParams.push(end);
    sort = `${isDue} DESC, CASE WHEN ${isDue} THEN l.next_followup_at ELSE l.last_contacted_at END ASC, l.id ASC`;
    sortParams.push(end, end);
  } else if (f.view === 'followups') {
    where.push(`l.next_followup_at IS NOT NULL AND l.next_followup_at < ? AND l.stage NOT IN (${CLOSED_STAGES.map(() => '?').join(',')})`);
    params.push(dayRange().end, ...CLOSED_STAGES);
    sort = SORTS.followup;
  } else if (f.view === 'untouched') {
    where.push("l.call_count = 0 AND l.message_count = 0 AND l.stage = 'new'");
    sort = f.sort ? sort : SORTS.score;
  } else if (f.view === 'hot') {
    where.push(`l.score >= ? AND l.stage NOT IN (${CLOSED_STAGES.map(() => '?').join(',')})`);
    params.push(levels.hot, ...CLOSED_STAGES);
    sort = SORTS.score;
  }

  const limit = Math.min(Math.max(Number(f.limit) || 50, 1), 200);
  const offset = Math.max(Number(f.offset) || 0, 0);
  const whereSql = where.join(' AND ');
  const [rows, [{ total, due }]] = await Promise.all([
    rawQuery(
      `SELECT ${LIST_COLS}, c.name AS campaign_name, u.name AS owner_name${extraCols}
       FROM leads l JOIN campaigns c ON c.id = l.campaign_id LEFT JOIN users u ON u.id = l.owner_id
       WHERE ${whereSql} ORDER BY ${sort} LIMIT ? OFFSET ?`,
      [...colParams, ...params, ...sortParams, limit, offset],
    ),
    rawQuery(`SELECT COUNT(*) AS total${dueCount} FROM leads l WHERE ${whereSql}`, [...colParams, ...params]),
  ]);
  return { total: Number(total), ...(dueCount ? { due_total: Number(due || 0) } : {}), limit, offset, leads: rows.map((r) => shapeLead(r, levels)) };
}

export async function loadLeadRow(user, leadId) {
  const s = scope(user);
  const row = await one(
    `SELECT l.*, c.name AS campaign_name, u.name AS owner_name
     FROM leads l JOIN campaigns c ON c.id = l.campaign_id LEFT JOIN users u ON u.id = l.owner_id
     WHERE l.id = ? AND ${s.sql}`,
    [Number(leadId), ...s.params],
  );
  if (!row) throw new HttpError(404, 'Lead not found.');
  return row;
}

export async function getLead(user, leadId) {
  const row = await loadLeadRow(user, leadId);
  const activities = await query(
    `SELECT a.id, a.type, a.outcome, a.notes, a.meta, a.via, a.created_at, u.name AS user_name
     FROM activities a LEFT JOIN users u ON u.id = a.user_id WHERE a.lead_id = ? ORDER BY a.created_at DESC, a.id DESC LIMIT 200`,
    [row.id],
  );
  let duplicates = [];
  if (row.phone_normalized || row.email) {
    duplicates = await query(
      `SELECT l.id, l.full_name, l.stage, c.name AS campaign_name, l.lead_created_at FROM leads l JOIN campaigns c ON c.id = l.campaign_id
       WHERE l.id <> ? AND ((l.phone_normalized IS NOT NULL AND l.phone_normalized = ?) OR (l.email IS NOT NULL AND l.email = ?)) LIMIT 10`,
      [row.id, row.phone_normalized || '', row.email || ''],
    );
  }
  return {
    ...shapeLead(row, await scoreLevels()),
    answers: parseJson(row.answers, {}),
    score_reasons: parseJson(row.score_reasons, []),
    source_meta: parseJson(row.source_meta, {}),
    activities: activities.map((a) => ({ ...a, meta: parseJson(a.meta, null) })),
    duplicates,
  };
}

async function rescore(conn, leadId) {
  const [[row]] = await conn.execute('SELECT * FROM leads WHERE id = ?', [leadId]);
  const { score, reasons } = scoreLead({ ...row, answers: parseJson(row.answers, {}) });
  await conn.execute('UPDATE leads SET score = ?, score_reasons = ? WHERE id = ?', [score, JSON.stringify(reasons), leadId]);
}

/**
 * Logs a call / message / note. Updates counters, last outcome, follow-up date and — for a
 * contact outcome — moves the lead forward in the pipeline automatically.
 * input: { type, outcome?, notes?, next_followup_at? (ISO string | null), via? }
 */
export async function logActivity(user, leadId, input) {
  const row = await loadLeadRow(user, leadId);
  if (input.outcome && !OUTCOMES.some((o) => o.key === input.outcome)) throw new HttpError(400, 'Unknown outcome.');
  return tx(async (conn) => {
    const isContact = CONTACT_TYPES.includes(input.type);
    const newStage = isContact && input.outcome ? stageAfterOutcome(row.stage, input.outcome) : row.stage;
    const [ins] = await conn.execute('INSERT INTO activities (lead_id, user_id, type, outcome, notes, meta, via) VALUES (?, ?, ?, ?, ?, ?, ?)', [
      row.id, user.id, input.type, input.outcome || null, input.notes ? String(input.notes).slice(0, 5000) : null,
      input.meta ? JSON.stringify(input.meta) : null, input.via || 'app',
    ]);
    const sets = [];
    const params = [];
    if (input.type === 'call' || input.type === 'meeting') sets.push('call_count = call_count + 1');
    if (MESSAGE_TYPES.includes(input.type)) sets.push('message_count = message_count + 1');
    if (isContact) sets.push('last_contacted_at = UTC_TIMESTAMP()');
    if (isContact && input.outcome) {
      sets.push('last_outcome = ?');
      params.push(input.outcome);
    }
    if (input.next_followup_at !== undefined) {
      sets.push('next_followup_at = ?');
      params.push(input.next_followup_at ? new Date(input.next_followup_at) : null);
    } else if (isContact && CLOSED_STAGES.includes(newStage)) {
      sets.push('next_followup_at = NULL');
    }
    if (newStage !== row.stage) {
      sets.push('stage = ?');
      params.push(newStage);
      await conn.execute('INSERT INTO activities (lead_id, user_id, type, notes, meta, via) VALUES (?, ?, ?, ?, ?, ?)', [
        row.id, user.id, 'stage_change', null, JSON.stringify({ from: row.stage, to: newStage }), input.via || 'app',
      ]);
    }
    // A caller who works an unassigned lead takes ownership of it.
    if (!row.owner_id && user.role === 'caller') {
      sets.push('owner_id = ?');
      params.push(user.id);
    }
    if (sets.length) await conn.execute(`UPDATE leads SET ${sets.join(', ')} WHERE id = ?`, [...params, row.id]);
    await rescore(conn, row.id);
    return { stage: newStage, activityId: ins.insertId };
  });
}

const MANUAL_CAMPAIGN = 'Added by hand';

/**
 * Adds one lead by hand (managers/admins). If the number is already on a lead, returns that one instead.
 * input: { full_name, phone, campaign_id? } → { id, existing }
 */
export async function createLead(user, input) {
  if (!isManager(user)) throw new HttpError(403, 'Only managers and admins can add leads.');
  const { phone, normalized } = normalizePhone(input.phone);
  if (!normalized) throw new HttpError(400, 'That phone number does not look right. Type 10 digits, or + and the country code.');
  const ex = await one('SELECT id FROM leads WHERE phone_normalized = ? ORDER BY id LIMIT 1', [normalized]);
  if (ex) return { id: ex.id, existing: true };
  if (input.campaign_id && !(await one('SELECT id FROM campaigns WHERE id = ?', [input.campaign_id]))) throw new HttpError(400, 'That campaign does not exist.');
  return tx(async (conn) => {
    let campaignId = input.campaign_id;
    if (!campaignId) {
      await conn.execute("INSERT IGNORE INTO campaigns (name, source, created_by) VALUES (?, 'manual', ?)", [MANUAL_CAMPAIGN, user.id]);
      const [[c]] = await conn.execute('SELECT id FROM campaigns WHERE name = ?', [MANUAL_CAMPAIGN]);
      campaignId = c.id;
    }
    const [ins] = await conn.execute(
      `INSERT INTO leads (campaign_id, full_name, phone, phone_normalized, answers, source_meta, lead_created_at)
       VALUES (?, ?, ?, ?, '{}', '{}', UTC_TIMESTAMP())`,
      [campaignId, input.full_name, phone, normalized],
    );
    await rescore(conn, ins.insertId);
    return { id: ins.insertId, existing: false };
  });
}

/** input: { stage?, owner_id? (number|null), next_followup_at? (ISO|null), full_name?, email?, website?, company? } */
export async function updateLead(user, leadId, input, via = 'app') {
  const row = await loadLeadRow(user, leadId);
  return tx(async (conn) => {
    const sets = [];
    const params = [];
    if (input.stage !== undefined && input.stage !== row.stage) {
      if (!STAGE_KEYS.includes(input.stage)) throw new HttpError(400, 'Unknown stage.');
      sets.push('stage = ?');
      params.push(input.stage);
      if (CLOSED_STAGES.includes(input.stage)) sets.push('next_followup_at = NULL');
      await conn.execute('INSERT INTO activities (lead_id, user_id, type, meta, via) VALUES (?, ?, ?, ?, ?)', [
        row.id, user.id, 'stage_change', JSON.stringify({ from: row.stage, to: input.stage }), via,
      ]);
    }
    if (input.owner_id !== undefined && input.owner_id !== row.owner_id) {
      if (!isManager(user) && !(input.owner_id === user.id && !row.owner_id)) {
        throw new HttpError(403, 'Only managers can reassign leads.');
      }
      if (input.owner_id !== null) {
        const [[owner]] = await conn.execute('SELECT id, name FROM users WHERE id = ? AND is_active = 1', [input.owner_id]);
        if (!owner) throw new HttpError(400, 'That user does not exist.');
      }
      sets.push('owner_id = ?');
      params.push(input.owner_id);
      await conn.execute('INSERT INTO activities (lead_id, user_id, type, meta, via) VALUES (?, ?, ?, ?, ?)', [
        row.id, user.id, 'assignment', JSON.stringify({ from: row.owner_id, to: input.owner_id }), via,
      ]);
    }
    if (input.next_followup_at !== undefined) {
      sets.push('next_followup_at = ?');
      params.push(input.next_followup_at ? new Date(input.next_followup_at) : null);
    }
    for (const k of ['full_name', 'email', 'website', 'company']) {
      if (input[k] !== undefined) {
        sets.push(`${k} = ?`);
        params.push(input[k] === '' ? null : input[k]);
      }
    }
    if (sets.length) await conn.execute(`UPDATE leads SET ${sets.join(', ')} WHERE id = ?`, [...params, row.id]);
    await rescore(conn, row.id);
    return { ok: true };
  });
}

/** Pipeline numbers. opts: { campaign_id, from, to (YYYY-MM-DD; filters by lead date), owner } */
export async function pipelineSummary(user, opts = {}) {
  const where = [];
  const params = [];
  const s = scope(user);
  where.push(s.sql);
  params.push(...s.params);
  if (opts.campaign_id) {
    where.push('l.campaign_id = ?');
    params.push(Number(opts.campaign_id));
  }
  if (opts.owner && /^\d+$/.test(String(opts.owner))) {
    where.push('l.owner_id = ?');
    params.push(Number(opts.owner));
  }
  if (opts.from || opts.to) {
    const r = dateRange(opts.from, opts.to);
    if (r.start) {
      where.push('COALESCE(l.lead_created_at, l.created_at) >= ?');
      params.push(r.start);
    }
    if (r.end) {
      where.push('COALESCE(l.lead_created_at, l.created_at) < ?');
      params.push(r.end);
    }
  }
  const w = where.join(' AND ');
  const today = dayRange();
  const { hot } = await scoreLevels();
  const [[totals], byStage] = await Promise.all([rawQuery(
    `SELECT COUNT(*) AS total,
      SUM(l.call_count > 0) AS called,
      SUM(l.message_count > 0) AS messaged,
      SUM(l.call_count = 0 AND l.message_count = 0) AS untouched,
      SUM(l.score >= ? AND l.stage NOT IN ('won','lost','junk')) AS hot_open,
      SUM(l.next_followup_at IS NOT NULL AND l.next_followup_at < ? AND l.stage NOT IN ('won','lost','junk')) AS followups_due,
      SUM(l.next_followup_at IS NOT NULL AND l.next_followup_at < ? AND l.stage NOT IN ('won','lost','junk')) AS followups_overdue,
      SUM(l.owner_id IS NULL) AS unassigned,
      SUM(l.stage = 'won') AS won
     FROM leads l WHERE ${w}`,
    [hot, today.end, today.start, ...params],
  ), rawQuery(`SELECT l.stage, COUNT(*) AS n FROM leads l WHERE ${w} GROUP BY l.stage`, params)]);
  const stageCounts = Object.fromEntries(STAGES.map((st) => [st.key, 0]));
  for (const r of byStage) stageCounts[r.stage] = Number(r.n);
  const num = (v) => Number(v || 0);
  const total = num(totals.total);
  return {
    total_leads: total,
    called: num(totals.called),
    messaged: num(totals.messaged),
    contacted_any: total - num(totals.untouched),
    untouched: num(totals.untouched),
    hot_open: num(totals.hot_open),
    followups_due_today: num(totals.followups_due),
    followups_overdue: num(totals.followups_overdue),
    unassigned: num(totals.unassigned),
    won: num(totals.won),
    conversion_rate_pct: total ? Math.round((num(totals.won) / total) * 1000) / 10 : 0,
    by_stage: STAGES.map((st) => ({ stage: st.key, label: st.label, count: stageCounts[st.key] })),
  };
}

/** Activity done by the team in a date window (default: today). */
export async function teamActivity(user, { from, to } = {}) {
  const r = from || to ? dateRange(from || to, to || from) : dayRange();
  const params = [r.start, r.end];
  let extra = '';
  if (!isManager(user)) {
    extra = ' AND a.user_id = ?';
    params.push(user.id);
  }
  const rows = await rawQuery(
    `SELECT u.id AS user_id, u.name,
       SUM(a.type = 'call') AS calls,
       SUM(a.type IN ('whatsapp','email','sms')) AS messages,
       SUM(a.outcome IN ('connected','callback','interested','meeting_booked','replied')) AS connects,
       SUM(a.outcome = 'interested') AS interested,
       SUM(a.outcome = 'meeting_booked') AS meetings,
       COUNT(DISTINCT a.lead_id) AS leads_touched
     FROM activities a JOIN users u ON u.id = a.user_id
     WHERE a.created_at >= ? AND a.created_at < ? AND a.type NOT IN ('stage_change','assignment')${extra}
     GROUP BY u.id, u.name ORDER BY calls DESC`,
    params,
  );
  return rows.map((x) => ({
    user_id: x.user_id, name: x.name, calls: Number(x.calls), messages: Number(x.messages), connects: Number(x.connects),
    interested: Number(x.interested), meetings: Number(x.meetings), leads_touched: Number(x.leads_touched),
  }));
}

/**
 * Who was contacted in a period (default today), one entry per lead: talked / not_connected / message_sent.
 * Call-button presses without any call after them count as not connected.
 */
export async function contactLog(user, { from, to, limit = 60 } = {}) {
  const r = from || to ? dateRange(from || to, to || from) : dayRange();
  const s = scope(user);
  const [acts, taps] = await Promise.all([
    rawQuery(
      `SELECT a.type, a.outcome, a.notes, a.created_at, u.name AS by_name, l.id, l.full_name, l.stage, l.next_followup_at
       FROM activities a JOIN leads l ON l.id = a.lead_id LEFT JOIN users u ON u.id = a.user_id
       WHERE a.created_at >= ? AND a.created_at < ? AND a.type IN (${CONTACT_TYPES.map(() => '?').join(',')}) AND ${s.sql}
       ORDER BY a.created_at DESC, a.id DESC LIMIT 1000`,
      [r.start, r.end, ...CONTACT_TYPES, ...s.params],
    ),
    rawQuery(
      `SELECT l.id, l.full_name, l.stage, l.next_followup_at, t.tapped_at FROM call_taps t JOIN leads l ON l.id = t.lead_id
       WHERE t.recording_id IS NULL AND t.tapped_at >= ? AND t.tapped_at < ? AND t.tapped_at < UTC_TIMESTAMP() - INTERVAL 10 MINUTE AND ${s.sql}
       ORDER BY t.tapped_at DESC LIMIT 500`,
      [r.start, r.end, ...s.params],
    ),
  ]);
  const RANK = { talked: 3, not_connected: 2, message_sent: 1 };
  const byLead = new Map();
  const entry = (x) => {
    if (!byLead.has(x.id)) byLead.set(x.id, { id: x.id, name: x.full_name, stage: x.stage, next_followup_at: x.next_followup_at, tries: 0 });
    return byLead.get(x.id);
  };
  for (const a of acts) { // newest first: the best result of the period wins, else the latest one
    const e = entry(a);
    e.tries += 1;
    const group = TALKED.includes(a.outcome) ? 'talked' : MESSAGE_TYPES.includes(a.type) ? 'message_sent' : 'not_connected';
    if (e.group && RANK[e.group] >= RANK[group]) continue;
    Object.assign(e, { group, outcome: a.outcome, by: a.by_name, at: a.created_at, note: a.notes ? String(a.notes).slice(0, 300) : undefined });
  }
  for (const t of taps) {
    if (byLead.has(t.id)) continue;
    Object.assign(entry(t), { group: 'not_connected', tries: 1, outcome: 'no_result', at: t.tapped_at });
  }
  const out = { talked: [], not_connected: [], message_sent: [] };
  for (const { group, ...e } of byLead.values()) out[group].push(e);
  return {
    from: from || to || localDate(), to: to || from || localDate(),
    talked_total: out.talked.length, not_connected_total: out.not_connected.length, message_sent_total: out.message_sent.length,
    talked: out.talked.slice(0, limit), not_connected: out.not_connected.slice(0, limit), message_sent: out.message_sent.slice(0, limit),
  };
}

/** Lead quality by ad / adset / platform / source campaign — shows which ads bring leads that convert. */
export async function campaignReport(user, { campaign_id, group_by = 'ad_name' } = {}) {
  const col = { ad_name: 'l.ad_name', adset_name: 'l.adset_name', platform: 'l.platform', source_campaign: 'l.source_campaign', campaign: 'c.name' }[group_by] || 'l.ad_name';
  const s = scope(user);
  const params = [(await scoreLevels()).hot, ...s.params];
  let extra = '';
  if (campaign_id) {
    extra = ' AND l.campaign_id = ?';
    params.push(Number(campaign_id));
  }
  const rows = await rawQuery(
    `SELECT COALESCE(${col}, '(unknown)') AS grp, COUNT(*) AS leads,
       ROUND(AVG(l.score)) AS avg_score,
       SUM(l.score >= ?) AS hot,
       SUM(l.call_count + l.message_count > 0) AS contacted,
       SUM(l.stage IN ('connected','qualified','meeting_booked','proposal','won')) AS engaged,
       SUM(l.stage IN ('qualified','meeting_booked','proposal','won')) AS qualified,
       SUM(l.stage IN ('meeting_booked','proposal','won')) AS meetings,
       SUM(l.stage = 'won') AS won,
       SUM(l.stage = 'junk' OR l.is_junk = 1) AS junk
     FROM leads l JOIN campaigns c ON c.id = l.campaign_id
     WHERE ${s.sql}${extra} GROUP BY COALESCE(${col}, '(unknown)') ORDER BY leads DESC LIMIT 100`,
    params,
  );
  return rows.map(({ grp, ...r }) => ({ name: grp, ...Object.fromEntries(Object.entries(r).map(([k, v]) => [k, Number(v || 0)])) }));
}

export async function leadsPerDay(user, { days = 30, campaign_id } = {}) {
  const s = scope(user);
  const since = dayRange(localDate(new Date(Date.now() - (Number(days) - 1) * 86400000))).start;
  const params = [since, ...s.params];
  let extra = '';
  if (campaign_id) {
    extra = ' AND l.campaign_id = ?';
    params.push(Number(campaign_id));
  }
  const rows = await rawQuery(
    `SELECT COALESCE(l.lead_created_at, l.created_at) AS t FROM leads l WHERE COALESCE(l.lead_created_at, l.created_at) >= ? AND ${s.sql}${extra}`,
    params,
  );
  const counts = {};
  for (const r of rows) {
    const d = localDate(new Date(r.t));
    counts[d] = (counts[d] || 0) + 1;
  }
  const out = [];
  for (let i = Number(days) - 1; i >= 0; i--) {
    const d = localDate(new Date(Date.now() - i * 86400000));
    out.push({ date: d, leads: counts[d] || 0 });
  }
  return out;
}

export { isManager };
