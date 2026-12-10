// From which score a lead counts as Hot or Warm (everything below is Cold). Set by an admin in
// Settings → Hot, Warm & Cold; the score itself (scoring.js) does not change.
import { z } from 'zod';
import { one, query, rawQuery } from '../db.js';

export const DEFAULT_LEVELS = { hot: 70, warm: 50 };

export const levelsSchema = z.object({
  hot: z.number().int().min(2).max(100),
  warm: z.number().int().min(1).max(99),
}).strict().refine((v) => v.hot > v.warm, 'Hot must start above Warm.');

export function scoreLabel(score, levels = DEFAULT_LEVELS) {
  if (score >= levels.hot) return 'hot';
  if (score >= levels.warm) return 'warm';
  return 'cold';
}

const CACHE_MS = 10_000; // short: another server process may have changed it
let cache = null;

export async function scoreLevels() {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.levels;
  const row = await one("SELECT v FROM app_settings WHERE k = 'score_levels'");
  let saved = null;
  try { saved = typeof row?.v === 'string' ? JSON.parse(row.v) : row?.v; } catch { /* use the defaults */ }
  const p = levelsSchema.safeParse(saved);
  cache = { at: Date.now(), levels: p.success ? p.data : DEFAULT_LEVELS };
  return cache.levels;
}

export async function saveScoreLevels({ hot, warm }) {
  await query("INSERT INTO app_settings (k, v) VALUES ('score_levels', ?) ON DUPLICATE KEY UPDATE v = VALUES(v)", [JSON.stringify({ hot, warm })]);
  cache = null;
}

/** Levels plus how many leads have each score, so the admin sees the effect before saving. */
export async function scoreLevelsForAdmin() {
  const rows = await rawQuery('SELECT score, COUNT(*) AS n FROM leads GROUP BY score ORDER BY score');
  return { ...(await scoreLevels()), defaults: DEFAULT_LEVELS, scores: rows.map((r) => [Number(r.score), Number(r.n)]) };
}
