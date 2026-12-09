// Usage: npm run import -- <file.xlsx|file.csv> --campaign "Campaign name" [--dry-run]
// Imports every sheet of the file into the campaign (created if it does not exist).
// Re-running with the same export is safe: leads with the same id in the campaign are skipped.
import fs from 'node:fs';
import path from 'node:path';
import { migrate } from '../src/migrate.js';
import { pool, one, query } from '../src/db.js';
import { readSpreadsheet, mapRows, importLeads } from '../src/services/importer.js';

const file = process.argv[2];
const ci = process.argv.indexOf('--campaign');
const campaignName = ci > -1 ? process.argv[ci + 1] : undefined;
const dryRun = process.argv.includes('--dry-run');

async function main() {
  if (!file || !campaignName) throw new Error('Usage: npm run import -- <file> --campaign "Name" [--dry-run]');
  await migrate({ log: () => {} });
  const sheets = readSpreadsheet(fs.readFileSync(file), path.basename(file));
  const mapped = mapRows(sheets);
  console.log(`Sheets: ${sheets.map((s) => `${s.name} (${s.rows.length} rows)`).join(', ')}`);
  console.log(`Leads found: ${mapped.leads.length}, empty/uncontactable rows skipped: ${mapped.skippedEmpty}`);
  let c = await one('SELECT id FROM campaigns WHERE name = ?', [campaignName]);
  if (!c && !dryRun) {
    const r = await query('INSERT INTO campaigns (name, source) VALUES (?, ?)', [campaignName, 'meta']);
    c = { id: r.insertId };
    console.log(`Created campaign "${campaignName}" (#${c.id})`);
  }
  if (!c) {
    console.log('Dry run: campaign does not exist yet, so duplicates are not checked.');
    return;
  }
  const summary = await importLeads({ campaignId: c.id, leads: mapped.leads, dryRun });
  console.log(dryRun ? 'DRY RUN (nothing saved):' : 'Imported:', summary);
}

main()
  .catch((e) => {
    console.error('Error:', e.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
