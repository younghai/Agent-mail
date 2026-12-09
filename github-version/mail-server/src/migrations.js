import { createHash } from 'crypto';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';

const MIGRATION_TABLE = 'schema_migrations';
// Identifies this runner's lock. Any number would do as long as nothing else takes it.
const MIGRATION_LOCK = 42171809;

function checksum(sql) {
  return createHash('sha256').update(sql).digest('hex');
}

function isAlreadyAppliedError(err) {
  return err?.code === '42P07' || String(err?.message || '').includes('already exists');
}

// A database that already had tables before this runner existed can be adopted
// on purpose: the operator sets MIGRATION_BASELINE=true for one release. A
// migration that fails halfway is not "already applied" on its own; treating
// every "already exists" error as a baseline would hide the rest of that file.
const BASELINE_EXISTING = process.env.MIGRATION_BASELINE === 'true';

// Runs on one connection under one lock: two servers starting on the same
// empty database would otherwise race to create the same extension, and the
// loser would fail on a database that is in fact fine.
export async function runMigrations(pool, migrationsDir) {
  const files = readdirSync(migrationsDir)
    .filter((file) => file.endsWith('.sql'))
    .sort();

  const db = await pool.connect();
  try {
    await db.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK]);
    await db.query(`
      CREATE TABLE IF NOT EXISTS ${MIGRATION_TABLE} (
        filename TEXT PRIMARY KEY,
        checksum TEXT NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);

    for (const file of files) {
      const sql = readFileSync(join(migrationsDir, file), 'utf8');
      const hash = checksum(sql);
      const existing = await db.query(`SELECT checksum FROM ${MIGRATION_TABLE} WHERE filename = $1`, [file]);
      if (existing.rows.length) {
        if (existing.rows[0].checksum !== hash) {
          throw new Error(`Migration checksum changed after apply: ${file}`);
        }
        continue;
      }

      try {
        await db.query('BEGIN');
        await db.query(sql);
        await db.query(
          `INSERT INTO ${MIGRATION_TABLE} (filename, checksum) VALUES ($1, $2)`,
          [file, hash],
        );
        await db.query('COMMIT');
        console.log(`Applied migration ${file}`);
      } catch (err) {
        await db.query('ROLLBACK');
        if (BASELINE_EXISTING && isAlreadyAppliedError(err)) {
          await db.query(
            `INSERT INTO ${MIGRATION_TABLE} (filename, checksum) VALUES ($1, $2)
             ON CONFLICT (filename) DO NOTHING`,
            [file, hash],
          );
          console.warn(`Baselined existing schema migration ${file}: ${err.message}`);
          continue;
        }
        throw err;
      }
    }
  } finally {
    // The lock leaves with the connection even if the unlock fails; releasing is what must happen.
    await db.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK]).catch(() => {});
    db.release();
  }
}
