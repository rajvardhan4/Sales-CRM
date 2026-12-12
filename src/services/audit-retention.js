// How long the Security Log keeps its entries. An admin chooses; 0 means keep everything (the default).
// The shortest choice is 30 days, so nobody can empty the log right after doing something.
import { z } from 'zod';
import { query, one } from '../db.js';
import { getSetting, setSetting } from './calls.js';

export const LOG_KEEP_DAYS = [0, 30, 60, 90, 180, 365];

export const logKeepSchema = z.object({
  keep_days: z.number().int().refine((d) => LOG_KEEP_DAYS.includes(d), 'Choose one of the offered times.'),
}).strict();

export async function logKeepDays() {
  const v = Number(await getSetting('audit_keep_days', 0));
  return LOG_KEEP_DAYS.includes(v) ? v : 0;
}

/** Deletes entries older than the chosen time. Returns how many were removed. */
export async function cleanupAuditLog() {
  const days = await logKeepDays();
  if (!days) return 0;
  const r = await query('DELETE FROM audit_log WHERE created_at < UTC_TIMESTAMP() - INTERVAL ? DAY LIMIT 10000', [days]);
  return r.affectedRows || 0;
}

export async function auditLogInfo() {
  const row = await one('SELECT COUNT(*) AS n, MIN(created_at) AS oldest FROM audit_log');
  return { keep_days: await logKeepDays(), choices: LOG_KEEP_DAYS, total: Number(row?.n || 0), oldest: row?.oldest || null };
}

export async function saveLogKeepDays(days) {
  await setSetting('audit_keep_days', days);
  const removed = await cleanupAuditLog();
  return { ...(await auditLogInfo()), removed };
}
