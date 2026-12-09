import { pool } from './db.js';
import { migrations } from './schema.js';

export async function migrate({ log = console.log } = {}) {
  await pool.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    id INT UNSIGNED PRIMARY KEY,
    name VARCHAR(120) NOT NULL,
    applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  const [rows] = await pool.query('SELECT id FROM schema_migrations');
  const done = new Set(rows.map((r) => r.id));
  for (const m of migrations) {
    if (done.has(m.id)) continue;
    log(`Applying migration ${m.id}: ${m.name}`);
    for (const stmt of m.statements) await pool.query(stmt);
    await pool.query('INSERT INTO schema_migrations (id, name) VALUES (?, ?)', [m.id, m.name]);
  }
}
