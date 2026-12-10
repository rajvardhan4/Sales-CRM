// Permanent deletes (admins only; the routes check the role). Team, settings and keys are never touched here.
// Leads take their history with them (FK cascade); call recordings and their audio files are removed as well.
import fs from 'node:fs';
import path from 'node:path';
import { query, one, tx } from '../db.js';
import { HttpError } from './leads.js';
import { RECORDINGS_DIR } from './calls.js';

/** Deletes the recordings matching `where` (a constant SQL fragment) and returns their audio file names. */
async function dropRecordings(conn, where, params) {
  const [rows] = await conn.execute(`SELECT r.storage_key FROM call_recordings r WHERE ${where}`, params);
  // The drive_files rows stay, so the same Drive file is not taken again two minutes later.
  await conn.execute(`UPDATE drive_files SET recording_id = NULL WHERE recording_id IN (SELECT r.id FROM call_recordings r WHERE ${where})`, params);
  await conn.execute(`DELETE FROM call_recordings WHERE id IN (SELECT id FROM (SELECT r.id FROM call_recordings r WHERE ${where}) x)`, params);
  return rows.map((r) => r.storage_key).filter(Boolean);
}

function removeAudio(keys) {
  for (const k of keys) {
    try { fs.rmSync(path.join(RECORDINGS_DIR, path.basename(k)), { force: true }); } catch (e) { console.error('audio delete failed', e.code); }
  }
}

export async function deleteLead(id) {
  if (!(await one('SELECT id FROM leads WHERE id = ?', [id]))) throw new HttpError(404, 'Lead not found.');
  const audio = await tx(async (conn) => {
    const keys = await dropRecordings(conn, 'r.lead_id = ?', [id]);
    await conn.execute('UPDATE leads SET duplicate_of = NULL WHERE duplicate_of = ?', [id]);
    await conn.execute('DELETE FROM leads WHERE id = ?', [id]);
    return keys;
  });
  removeAudio(audio);
  return { recordings: audio.length };
}

export async function deleteCampaign(id) {
  const c = await one('SELECT id, name FROM campaigns WHERE id = ?', [id]);
  if (!c) throw new HttpError(404, 'Campaign not found.');
  const out = await tx(async (conn) => {
    const audio = await dropRecordings(conn, 'r.lead_id IN (SELECT id FROM leads WHERE campaign_id = ?)', [id]);
    await conn.execute(
      'UPDATE leads SET duplicate_of = NULL WHERE duplicate_of IN (SELECT id FROM (SELECT id FROM leads WHERE campaign_id = ?) x)', [id],
    );
    const [del] = await conn.execute('DELETE FROM leads WHERE campaign_id = ?', [id]);
    await conn.execute('DELETE FROM campaigns WHERE id = ?', [id]);
    return { audio, leads: del.affectedRows };
  });
  removeAudio(out.audio);
  return { name: c.name, leads: out.leads, recordings: out.audio.length };
}

export async function dataCounts() {
  const n = async (t) => Number((await one(`SELECT COUNT(*) AS n FROM ${t}`)).n);
  return { leads: await n('leads'), campaigns: await n('campaigns'), activities: await n('activities'), recordings: await n('call_recordings') };
}

/** Empties leads, history, campaigns and call recordings. */
export async function deleteAllData() {
  const counts = await dataCounts();
  const audio = await tx(async (conn) => {
    const keys = await dropRecordings(conn, '1 = 1', []);
    await conn.execute('DELETE FROM leads');
    await conn.execute('DELETE FROM campaigns');
    return keys;
  });
  removeAudio(audio);
  return counts;
}

/** Removes a team member; their notes and calls stay on the leads, their leads become unassigned. */
export async function deleteUser(id, actingId) {
  if (id === actingId) throw new HttpError(400, 'You cannot delete your own account.');
  const r = await query('DELETE FROM users WHERE id = ?', [id]);
  if (!r.affectedRows) throw new HttpError(404, 'Member not found.');
}
