// Usage: npm run create-admin -- --email you@company.com --name "Your Name"
// The password is asked interactively (or read from ADMIN_PASSWORD for automated setups).
import readline from 'node:readline/promises';
import { migrate } from '../src/migrate.js';
import { pool, one, query } from '../src/db.js';
import { hashPassword, validatePasswordStrength } from '../src/security.js';

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
}

async function main() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const email = (arg('email') || (await rl.question('Admin email: '))).trim().toLowerCase();
  const name = (arg('name') || (await rl.question('Admin name: '))).trim();
  const password = process.env.ADMIN_PASSWORD || (await rl.question('Password (min 10 chars, letters + numbers): '));
  rl.close();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('Invalid email.');
  if (name.length < 2) throw new Error('Name is too short.');
  const weak = validatePasswordStrength(password);
  if (weak) throw new Error(weak);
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
