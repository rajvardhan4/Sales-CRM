// MySQL / MariaDB connection pool. Works with Hostinger's managed MySQL.
// All queries in this project use placeholders (?) — never string-concatenate user input into SQL.
import mysql from 'mysql2/promise';
import { config } from './config.js';

export const pool = mysql.createPool({
  ...config.db,
  waitForConnections: true,
  queueLimit: 0,
  charset: 'utf8mb4',
  timezone: 'Z', // store and read every DATETIME as UTC
  dateStrings: false,
  supportBigNumbers: true,
  bigNumberStrings: false,
  multipleStatements: false, // defence in depth against SQL injection
  enableKeepAlive: true,
});

// The DB server's own time zone (Hostinger/local) may not be UTC. Force UTC per connection so that
// DEFAULT CURRENT_TIMESTAMP / NOW() match the UTC values the app writes and reads.
pool.pool.on('connection', (conn) => {
  conn.query("SET time_zone = '+00:00'");
});

export async function query(sql, params = []) {
  const [rows] = await pool.execute(sql, params);
  return rows;
}

// pool.query (not execute) is needed for statements with dynamic IN (...) lists / LIMIT values.
export async function rawQuery(sql, params = []) {
  const [rows] = await pool.query(sql, params);
  return rows;
}

export async function one(sql, params = []) {
  const rows = await query(sql, params);
  return rows[0] || null;
}

export async function tx(fn) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}
