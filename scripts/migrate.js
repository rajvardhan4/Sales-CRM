// Usage: npm run migrate   — creates / updates all tables. Safe to run many times.
import { migrate } from '../src/migrate.js';
import { pool } from '../src/db.js';

migrate()
  .then(() => console.log('Database is up to date.'))
  .catch((e) => {
    console.error('Migration failed:', e.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
