// Builds deploy/sales-crm.zip for uploading to Hostinger (Node.js app → upload files).
// Uses `git archive`, so ONLY committed, tracked files go in: never .env, node_modules or lead exports.
// Commit your changes first. Usage: npm run bundle
import { execFileSync } from 'node:child_process';
import { mkdirSync, statSync } from 'node:fs';

const dirty = execFileSync('git', ['status', '--porcelain', '--untracked-files=no']).toString().trim();
if (dirty) console.warn('Warning: you have uncommitted changes; they will NOT be in the bundle.\n');
mkdirSync('deploy', { recursive: true });
const out = 'deploy/sales-crm.zip';
execFileSync('git', ['archive', '--format=zip', '-o', out, 'HEAD']);
const commit = execFileSync('git', ['rev-parse', '--short', 'HEAD']).toString().trim();
console.log(`Created ${out} (${(statSync(out).size / 1024).toFixed(0)} KB) from commit ${commit}.`);
console.log('Upload it in hPanel → Node.js app. Hostinger runs npm install; entry file: server.js');
