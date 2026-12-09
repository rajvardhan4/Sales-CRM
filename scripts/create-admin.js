// Usage: npm run create-admin -- --email you@company.com --name "Your Name"
//    or: npm run create-admin -- --email admin --name "Admin"      (a plain username also works)
// The password is asked interactively (or read from ADMIN_PASSWORD for automated setups).
// Production always requires a strong password. Outside production, --allow-weak permits a short
// password for local testing only.
import readline from 'node:readline/promises';
import { migrate } from '../src/migrate.js';
import { pool, one, query } from '../src/db.js';
import { hashPassword, validatePasswordStrength } from '../src/security.js';
import { config } from '../src/config.js';

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
}

async function main() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const email = (arg('email') || (await rl.question('Admin email or username: '))).trim().toLowerCase();
  const name = (arg('name') || (await rl.question('Admin name: '))).trim();
  const password = process.env.ADMIN_PASSWORD || (await rl.question('Password (min 10 chars, letters + numbers): '));
  rl.close();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) && !/^[a-z0-9._-]{3,40}$/.test(email)) {
    throw new Error('Use an email, or a username of 3-40 letters/numbers/._-');
  }
  if (name.length < 2) throw new Error('Name is too short.');
  const weak = validatePasswordStrength(password);
  if (weak) {
    if (config.isProd || !process.argv.includes('--allow-weak')) throw new Error(weak);
    if (password.length < 6) throw new Error('Password must be at least 6 characters, even for local testing.');
    console.warn(`Warning: ${weak} Allowed only because this is not production (--allow-weak).`);
  }
  await migrate({ log: () => {} });
  const existing = await one('SELECT id FROM users WHERE email = ?', [email]);
  const hash = await hashPassword(password);
  if (existing) {
    await query("UPDATE users SET password_hash = ?, role = 'admin', is_active = 1, failed_logins = 0, locked_until = NULL WHERE id = ?", [hash, existing.id]);
    console.log(`Updated ${email}: role admin, new password set.`);
  } else {
    await query("INSERT INTO users (name, email, role, password_hash) VALUES (?, ?, 'admin', ?)", [name, email, hash]);
    console.log(`Created admin ${email}.`);
  }
}

main()
  .catch((e) => {
    console.error('Error:', e.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
