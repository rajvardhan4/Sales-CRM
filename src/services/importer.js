// Lead import from CSV / XLSX exports (Meta Lead Ads, Google Sheets, or any spreadsheet).
// Known columns (name, phone, email, ad info…) map to lead fields; EVERY other column is kept
// as a form answer in leads.answers (JSON). That is what makes new campaigns with different
// form questions work without any code or schema change.
import { parse as parseCsv } from 'csv-parse/sync';
import { readXlsx } from './xlsx.js';
import { scoreLead } from './scoring.js';
import { scoreLevels } from './score-levels.js';
import { config } from '../config.js';
import { tx } from '../db.js';

// header (normalised) -> lead field
const FIELD_ALIASES = {
  external_id: ['id', 'lead_id', 'leadid'],
  lead_created_at: ['created_time', 'created_at', 'date', 'timestamp', 'submitted_at', 'created'],
  full_name: ['full_name', 'name', 'fullname', 'lead_name', 'customer_name', 'contact_name'],
  first_name: ['first_name', 'firstname'],
  last_name: ['last_name', 'lastname'],
  phone: ['phone_number', 'phone', 'mobile', 'mobile_number', 'contact_number', 'whatsapp', 'whatsapp_number'],
  email: ['email', 'work_email', 'email_address', 'business_email'],
  website: ['website', 'company_website', 'url', 'site', 'website_url'],
  company: ['company', 'company_name', 'brand', 'brand_name', 'business_name'],
  platform: ['platform', 'source_platform'],
  ad_name: ['ad_name'],
  adset_name: ['adset_name', 'ad_set_name'],
  source_campaign: ['campaign_name'],
  form_name: ['form_name'],
};
// Columns that are ad-platform metadata (kept in source_meta, not shown as answers)
const META_COLUMNS = ['ad_id', 'adset_id', 'campaign_id', 'form_id', 'is_organic', 'page_id', 'page_name', 'inbox_url', 'lead_status'];

const normHeader = (h) => String(h ?? '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

// Meta prefixes ids/phones like "p:+91…", "l:123", "ag:123"
export const stripMetaPrefix = (v) => (typeof v === 'string' ? v.replace(/^(p|l|ag|as|c|f):(?=\S)/, '') : v);

export function prettifyQuestion(h) {
  const s = String(h).replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function cleanAnswer(v) {
  if (v == null) return null;
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  let s = String(v).trim();
  if (!s) return null;
  // Meta option values look like "₹15_lakh_–_₹20_lakh_" or "meta_&_google_ads_"
  if (/_/.test(s) && !/\s/.test(s)) {
    s = s.replace(/_+/g, ' ').trim();
    s = s.charAt(0).toUpperCase() + s.slice(1);
  }
  return s.slice(0, 2000);
}

export function normalizePhone(raw) {
  if (raw == null) return { phone: null, normalized: null };
  const phone = String(stripMetaPrefix(String(raw))).trim();
  let digits = phone.replace(/\D/g, '');
  if (!digits) return { phone: phone || null, normalized: null };
  if (digits.length === 10) digits = config.defaultCountryCode + digits;
  else if (digits.length === 11 && digits.startsWith('0')) digits = config.defaultCountryCode + digits.slice(1);
  if (digits.length < 8 || digits.length > 15) return { phone, normalized: null };
  return { phone, normalized: `+${digits}` };
}

function parseDate(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') {
    // Excel serial date
    const d = new Date(Math.round((v - 25569) * 86400000));
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const d = new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d;
}

function cleanWebsite(v) {
  if (!v) return null;
  const s = String(v).trim();
  return s ? s.slice(0, 255) : null;
}

/** Turns an uploaded file into [{ name, rows: [[...]] }]. */
export function readSpreadsheet(buffer, filename) {
  const lower = String(filename || '').toLowerCase();
  if (lower.endsWith('.xlsx')) return readXlsx(buffer);
  if (lower.endsWith('.csv') || lower.endsWith('.tsv') || lower.endsWith('.txt')) {
    let text = buffer.toString('utf8');
    // Meta sometimes exports UTF-16 TSV
    if (buffer[0] === 0xff && buffer[1] === 0xfe) text = buffer.toString('utf16le');
    text = text.replace(/^﻿/, '');
    const firstLine = text.split(/\r?\n/, 1)[0] || '';
    const delimiter = (firstLine.match(/\t/g) || []).length > (firstLine.match(/,/g) || []).length ? '\t' : ',';
    const rows = parseCsv(text, { delimiter, relax_column_count: true, skip_empty_lines: false, bom: true });
    return [{ name: filename, rows }];
  }
  throw new Error('Unsupported file type. Upload a .xlsx or .csv file.');
}

const KNOWN_HEADERS = new Set([...Object.values(FIELD_ALIASES).flat(), ...META_COLUMNS]);

/**
 * The header is the row with the most known column names, within the first 30 rows — designed sheets often have
 * a title and totals above the table. Nothing known (fewer than 2)? Then the first row with 2+ filled cells.
 */
export function findHeaderRow(rows) {
  let best = -1;
  let most = 1;
  rows.slice(0, 30).forEach((r, i) => {
    const known = new Set((r || []).map(normHeader).filter((k) => KNOWN_HEADERS.has(k))).size;
    if (known > most) { most = known; best = i; }
  });
  if (best !== -1) return best;
  return rows.findIndex((r) => (r || []).filter((c) => c != null && String(c).trim() !== '').length >= 2);
}

/** Maps sheet rows to lead objects. Returns { leads, skipped, columns } */
export function mapRows(sheets) {
  const leads = [];
  let skippedEmpty = 0;
  const columnSet = new Map();
  for (const sheet of sheets) {
    const rows = sheet.rows || [];
    const headerIdx = findHeaderRow(rows);
    if (headerIdx === -1) continue;
    const headers = rows[headerIdx].map((h) => (h == null ? '' : String(h)));
    const keys = headers.map(normHeader);
    const fieldFor = keys.map((k) => Object.entries(FIELD_ALIASES).find(([, aliases]) => aliases.includes(k))?.[0] || null);
    keys.forEach((k, i) => {
      if (!k) return;
      const kind = fieldFor[i] ? `field:${fieldFor[i]}` : META_COLUMNS.includes(k) ? 'meta' : 'answer';
      if (!columnSet.has(headers[i])) columnSet.set(headers[i], kind);
    });

    for (let r = headerIdx + 1; r < rows.length; r++) {
      const row = rows[r] || [];
      if (!row.some((c) => c != null && String(c).trim() !== '')) {
        skippedEmpty++;
        continue;
      }
      const lead = { answers: {}, source_meta: { sheet: sheet.name } };
      let first = '';
      let last = '';
      keys.forEach((k, i) => {
        if (!k) return;
        const raw = row[i];
        if (raw == null || String(raw).trim() === '') return;
        const field = fieldFor[i];
        if (field === 'first_name') first = String(raw).trim();
        else if (field === 'last_name') last = String(raw).trim();
        else if (field) lead[field] = typeof raw === 'string' ? stripMetaPrefix(raw.trim()) : raw;
        else if (META_COLUMNS.includes(k)) lead.source_meta[k] = stripMetaPrefix(raw);
        else {
          const a = cleanAnswer(raw);
          if (a != null) lead.answers[prettifyQuestion(headers[i])] = a;
        }
      });
      if (!lead.full_name && (first || last)) lead.full_name = `${first} ${last}`.trim();
      const { phone, normalized } = normalizePhone(lead.phone);
      lead.phone = phone;
      lead.phone_normalized = normalized;
      lead.email = lead.email ? String(lead.email).trim().toLowerCase().slice(0, 190) : null;
      lead.website = cleanWebsite(lead.website);
      lead.lead_created_at = parseDate(lead.lead_created_at);
      lead.full_name = String(lead.full_name || lead.company || lead.email || lead.phone || 'Unknown').slice(0, 200);
      lead.platform = lead.platform ? String(lead.platform).toLowerCase().slice(0, 20) : null;
      lead.external_id = lead.external_id != null ? String(lead.external_id).slice(0, 100) : null;
      if (!lead.phone_normalized && !lead.email) {
        skippedEmpty++;
        continue; // a lead nobody can contact is not a lead
      }
      leads.push(lead);
    }
  }
  return { leads, skippedEmpty, columns: [...columnSet.entries()].map(([name, kind]) => ({ name, kind })) };
}

/**
 * Inserts mapped leads into a campaign.
 * - Same campaign + same external id  -> skipped (re-importing the same export is safe)
 * - Same phone/email already in the CRM -> inserted but marked duplicate_of the oldest lead
 */
export async function importLeads({ campaignId, leads, dryRun = false, ownerId = null }) {
  const { hot } = await scoreLevels();
  const summary = { total: leads.length, inserted: 0, skippedExisting: 0, duplicates: 0, junk: 0, hot: 0 };
  if (!campaignId) {
    // preview for a campaign that does not exist yet: score only, nothing to compare against
    if (!dryRun) throw new Error('campaignId is required');
    for (const lead of leads) {
      const { score, isJunk } = scoreLead({ ...lead, stage: 'new' });
      if (isJunk) summary.junk++;
      if (score >= hot) summary.hot++;
    }
    return summary;
  }
  return tx(async (conn) => {
    for (const lead of leads) {
      if (lead.external_id) {
        const [ex] = await conn.execute('SELECT id FROM leads WHERE campaign_id = ? AND external_id = ?', [campaignId, lead.external_id]);
        if (ex.length) {
          summary.skippedExisting++;
          continue;
        }
      }
      const [dup] = await conn.execute(
        `SELECT id FROM leads WHERE (phone_normalized IS NOT NULL AND phone_normalized = ?) OR (email IS NOT NULL AND email = ?)
         ORDER BY id LIMIT 1`,
        [lead.phone_normalized || '', lead.email || ''],
      );
      const duplicateOf = dup[0]?.id ?? null;
      if (duplicateOf) summary.duplicates++;
      const { score, reasons, isJunk } = scoreLead({ ...lead, stage: 'new' });
      if (isJunk) summary.junk++;
      if (score >= hot) summary.hot++;
      if (dryRun) continue;
      await conn.execute(
        `INSERT INTO leads (campaign_id, external_id, full_name, phone, phone_normalized, email, website, company, platform,
          ad_name, adset_name, source_campaign, form_name, answers, source_meta, stage, owner_id, score, score_reasons,
          is_junk, duplicate_of, lead_created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          campaignId, lead.external_id, lead.full_name, lead.phone, lead.phone_normalized, lead.email, lead.website,
          lead.company ? String(lead.company).slice(0, 200) : null, lead.platform,
          lead.ad_name ? String(lead.ad_name).slice(0, 200) : null, lead.adset_name ? String(lead.adset_name).slice(0, 200) : null,
          lead.source_campaign ? String(lead.source_campaign).slice(0, 200) : null, lead.form_name ? String(lead.form_name).slice(0, 200) : null,
          JSON.stringify(lead.answers), JSON.stringify(lead.source_meta), isJunk ? 'junk' : 'new', ownerId, score,
          JSON.stringify(reasons), isJunk ? 1 : 0, duplicateOf, lead.lead_created_at,
        ],
      );
      summary.inserted++;
    }
    if (dryRun) summary.inserted = 0;
    return summary;
  });
}
