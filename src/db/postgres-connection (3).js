// PostgreSQL connection used only by the Render/PostgreSQL repository.
// The schema is applied idempotently before the repository serves queries.
// pg is loaded lazily so SQLite-only local tests do not need to initialize it.

import { readFileSync } from 'node:fs';

const POSTGRES_SCHEMA = readFileSync(
  new URL('./postgres-schema.sql', import.meta.url),
  'utf8',
);

export function openPostgresDatabase(connectionString = process.env.DATABASE_URL) {
  if (!connectionString) {
    throw new Error(
      'DATABASE_URL is required when DATABASE_TARGET points to PostgreSQL',
    );
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(connectionString);
  } catch {
    throw new Error('DATABASE_URL must be a valid PostgreSQL connection URL');
  }

  if (!['postgres:', 'postgresql:'].includes(parsedUrl.protocol)) {
    throw new Error('DATABASE_URL must start with postgres:// or postgresql://');
  }

  // Render internal URLs do not require TLS. External URLs should use
  // sslmode=require; PGSSL=true can explicitly enable TLS if needed.
  const pgSslSetting = process.env.PGSSL?.toLowerCase();
  const sslRequired =
    pgSslSetting === 'true' ||
    (pgSslSetting !== 'false' &&
      parsedUrl.searchParams.get('sslmode') === 'require');

  let pool;
  const ready = import('pg')
    .then(({ default: pg }) => {
      pool = new pg.Pool({
        connectionString,
        ssl: sslRequired ? { rejectUnauthorized: true } : false,
        max: Number(process.env.PG_POOL_MAX || 5),
        connectionTimeoutMillis: 10_000,
        idleTimeoutMillis: 30_000,
      });
      return pool.query(POSTGRES_SCHEMA);
    })
    .then(() => pool.query('SELECT 1'));

  return {
    driver: 'pg',
    get pool() {
      return pool;
    },
    ready,
    query: async (sql, params = []) => {
      await ready;
      return pool.query(sql, params);
    },
    close: async () => {
      try {
        await ready;
      } catch {
        // Still close the pool if schema initialization failed after creation.
      }
      if (pool) await pool.end();
    },
  };
}
