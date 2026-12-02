// Build 5+: open a SQLite database with node:sqlite (built into Node 22.13+).
//
// openDatabase(':memory:') gives a fresh, empty database that disappears when it
// is closed. Tests use that. The server passes a file path, so data survives a
// restart.

import { mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import pg from 'pg';

const { Pool } = pg;
const SCHEMA = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');

export const MEMORY = ':memory:';

function createPgAdapter(connectionString) {
  const useSsl =
    process.env.PGSSL === 'true' ||
    process.env.NODE_ENV === 'production' ||
    connectionString.includes('render.com');

  const pool = new Pool({
    connectionString,
    ssl: useSsl ? { rejectUnauthorized: false } : false,
  });

  // Expose a clean query/pool helper for repositories & services
  return {
    driver: 'pg',
    pool,
    query: (text, params = []) => pool.query(text, params),
    exec: async (sql) => {
      await pool.query(sql);
    },
    close: () => pool.end(),
  };
}

function ensureSqliteColumn(db, table, column, definition) {
  const existing = db
    .prepare(`PRAGMA table_info(${table})`)
    .all()
    .map((col) => col.name);
  if (!existing.includes(column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

function openSqlite(path) {
  if (path !== MEMORY) mkdirSync(dirname(path), { recursive: true });

  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON;');
  if (path !== MEMORY) {
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA busy_timeout = 5000;');
  }

  const tables = new Set(
    db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map((row) => row.name),
  );
  if (tables.has('users')) {
    ensureSqliteColumn(db, 'users', 'password_hash', 'TEXT');
  }
  if (tables.has('bookings')) {
    ensureSqliteColumn(db, 'bookings', 'refund_id', 'TEXT');
    ensureSqliteColumn(db, 'bookings', 'refund_cents', 'INTEGER');
    ensureSqliteColumn(db, 'bookings', 'expired_at', 'TEXT');
    ensureSqliteColumn(db, 'bookings', 'checked_in_at', 'TEXT');
  }

  db.exec(SCHEMA);
  return db;
}

export function openDatabase(path = process.env.DATABASE_URL || MEMORY) {
  if (
    typeof path === 'string' &&
    (path.startsWith('postgres://') || path.startsWith('postgresql://'))
  ) {
    return createPgAdapter(path);
  }
  if (path === MEMORY && process.env.DATABASE_URL) {
    return createPgAdapter(process.env.DATABASE_URL);
  }
  return openSqlite(path);
}
