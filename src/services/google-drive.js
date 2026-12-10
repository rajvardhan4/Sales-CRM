// Read-only Google Drive client for the call-recordings folder, using a Google Cloud *service account*
// (a robot Google account). The admin shares ONE Drive folder (e.g. "Client Calls") with the service
// account's email, so the CRM can only ever see that folder — not the rest of the Drive.
// Auth: signed JWT (RS256) → OAuth access token (scope drive.readonly). No Google SDK needed.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Readable, Transform } from 'node:stream';
import { config } from '../config.js';
import { HttpError } from './leads.js';

const DRIVE = (process.env.GOOGLE_DRIVE_API || 'https://www.googleapis.com/drive/v3').replace(/\/$/, '');
const SCOPE = 'https://www.googleapis.com/auth/drive.readonly';
const GOOGLE_TOKEN_URI = 'https://oauth2.googleapis.com/token';

/** Validate a pasted service-account key (JSON). Returns the parts we need. */
export function parseServiceAccount(json) {
  let sa;
  try { sa = typeof json === 'string' ? JSON.parse(json) : json; } catch { throw new HttpError(400, 'The key is not valid JSON. Paste the whole file you downloaded from Google Cloud.'); }
  if (sa?.type !== 'service_account' || !/^[^@\s]+@[^@\s]+$/.test(sa.client_email || '') || !String(sa.private_key || '').includes('PRIVATE KEY')) {
    throw new HttpError(400, 'This is not a Google service-account key (type "service_account" with client_email and private_key).');
  }
  const tokenUri = sa.token_uri || GOOGLE_TOKEN_URI;
  // Only Google's token endpoint in production (a test server may be used in development).
  if (config.isProd && tokenUri !== GOOGLE_TOKEN_URI) throw new HttpError(400, 'Unexpected token_uri in the key.');
  try { crypto.createPrivateKey(sa.private_key); } catch { throw new HttpError(400, 'The private_key in this file cannot be read.'); }
  return { client_email: sa.client_email, private_key: sa.private_key, token_uri: tokenUri, project_id: sa.project_id || null };
}

/** Folder link (https://drive.google.com/drive/folders/<id>) or a bare id → id. */
export function folderIdFrom(input) {
  const s = String(input || '').trim();
  const m = /\/folders\/([A-Za-z0-9_-]{10,})/.exec(s) || /[?&]id=([A-Za-z0-9_-]{10,})/.exec(s) || /^([A-Za-z0-9_-]{10,})$/.exec(s);
  if (!m) throw new HttpError(400, 'Paste the Drive folder link (open the folder in Google Drive and copy the address).');
  return m[1];
}

const b64url = (b) => Buffer.from(b).toString('base64url');
const tokens = new Map(); // client_email → { token, exp }

async function accessToken(sa) {
  const cached = tokens.get(sa.client_email);
  if (cached && cached.exp > Date.now() + 60_000) return cached.token;
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(JSON.stringify({ iss: sa.client_email, scope: SCOPE, aud: sa.token_uri, iat: now, exp: now + 3600 }));
  const sig = crypto.createSign('RSA-SHA256').update(`${head}.${claims}`).sign(sa.private_key).toString('base64url');
  let res;
  try {
    res = await fetch(sa.token_uri, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${head}.${claims}.${sig}` }),
      signal: AbortSignal.timeout(20_000),
    });
  } catch (e) {
    throw new HttpError(502, `Google not reachable (${e.message}).`);
  }
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.access_token) throw new HttpError(400, `Google refused the service-account key (${j.error_description || j.error || res.status}).`);
  tokens.set(sa.client_email, { token: j.access_token, exp: Date.now() + (Number(j.expires_in) || 3600) * 1000 });
  return j.access_token;
}

async function driveGet(sa, urlPath, params = {}) {
  const url = new URL(DRIVE + urlPath);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const res = await fetch(url, { headers: { Authorization: `Bearer ${await accessToken(sa)}` }, signal: AbortSignal.timeout(30_000) });
  if (res.ok) return res;
  const j = await res.json().catch(() => ({}));
  if (res.status === 404) throw new HttpError(404, 'Folder not found. Share the folder with the service-account email (Viewer) and paste its link again.');
  if (res.status === 403) throw new HttpError(403, `Google Drive said no: ${j.error?.message || 'no access'}. Is the Google Drive API enabled in the Google Cloud project?`);
  throw new HttpError(502, `Google Drive error (${res.status}).`);
}

/** Check access to a folder. Returns { id, name }. */
export async function getFolder(sa, folderId) {
  const f = await (await driveGet(sa, `/files/${encodeURIComponent(folderId)}`, { fields: 'id,name,mimeType,trashed', supportsAllDrives: 'true' })).json();
  if (f.mimeType !== 'application/vnd.google-apps.folder') throw new HttpError(400, 'That link is a file, not a folder.');
  if (f.trashed) throw new HttpError(400, 'That folder is in the Drive trash.');
  return { id: f.id, name: f.name };
}

const FOLDER = 'application/vnd.google-apps.folder';

/** Files (not folders) in the folder and its sub-folders (2 levels), changed after `sinceIso`. */
export async function listFiles(sa, folderId, sinceIso, { depth = 2, max = 500 } = {}) {
  const out = [];
  const walk = async (id, level) => {
    let pageToken = '';
    do {
      const q = `'${id}' in parents and trashed = false and (mimeType = '${FOLDER}' or modifiedTime > '${sinceIso}')`;
      const params = { q, fields: 'nextPageToken,files(id,name,size,mimeType,modifiedTime)', pageSize: '200', orderBy: 'modifiedTime', supportsAllDrives: 'true', includeItemsFromAllDrives: 'true' };
      if (pageToken) params.pageToken = pageToken;
      const j = await (await driveGet(sa, '/files', params)).json();
      for (const f of j.files || []) {
        if (f.mimeType === FOLDER) { if (level < depth) await walk(f.id, level + 1); } else if (out.length < max) out.push({ ...f, size: Number(f.size) || 0 });
      }
      pageToken = j.nextPageToken || '';
    } while (pageToken && out.length < max);
  };
  await walk(folderId, 0);
  return out;
}

/** The newest contacts export (.vcf) lying directly in the folder, or null. */
export async function findContactsFile(sa, folderId) {
  const j = await (await driveGet(sa, '/files', {
    q: `'${folderId}' in parents and trashed = false and not mimeType contains 'audio/' and mimeType != '${FOLDER}'`,
    fields: 'files(id,name,size,modifiedTime)', pageSize: '100', orderBy: 'modifiedTime desc', supportsAllDrives: 'true', includeItemsFromAllDrives: 'true',
  })).json();
  return (j.files || []).find((f) => /\.vcf$/i.test(f.name)) || null;
}

/** A small text file as a string. */
export async function readTextFile(sa, fileId, maxBytes) {
  const res = await driveGet(sa, `/files/${encodeURIComponent(fileId)}`, { alt: 'media', supportsAllDrives: 'true' });
  const parts = [];
  let n = 0;
  for await (const chunk of res.body) {
    n += chunk.length;
    if (n > maxBytes) throw new HttpError(413, 'The contacts file is too large. Export it without photos.');
    parts.push(chunk);
  }
  return Buffer.concat(parts).toString('utf8');
}

/** Download a file to `dest`, refusing anything larger than maxBytes. */
export async function downloadFile(sa, fileId, dest, maxBytes) {
  const res = await driveGet(sa, `/files/${encodeURIComponent(fileId)}`, { alt: 'media', supportsAllDrives: 'true' });
  let n = 0;
  const limit = new Transform({
    transform(chunk, _enc, cb) {
      n += chunk.length;
      cb(n > maxBytes ? new HttpError(413, 'File too large.') : null, chunk);
    },
  });
  try {
    await pipeline(Readable.fromWeb(res.body), limit, fs.createWriteStream(dest));
  } catch (e) {
    fs.rmSync(dest, { force: true });
    throw e;
  }
  return n;
}
