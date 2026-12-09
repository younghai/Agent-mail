// Whether the database this deployment talks to has the schema the code needs.
// Run after `pnpm migrate` (or after Replit Publish) and before a release.
// A missing table or column is a runtime 500 waiting to happen; this names it.
import pg from 'pg';

const { Pool } = pg;

const REQUIRED_TABLES = [
  'mailboxes', 'folders', 'emails', 'attachments',
  'admin_clients', 'admin_tasks', 'admin_task_events', 'admin_audit_logs',
  'graph_intake_checkpoints', 'ai_cards', 'ai_card_reviews', 'ai_card_approvals',
  'inbox_web_sessions', 'inbox_login_limits',
  'campaign_demo_workspaces', 'ai_jobs',
];

const REQUIRED_COLUMNS = [
  ['admin_clients', 'domain'],
  ['admin_tasks', 'category'],
  ['admin_tasks', 'parent_task_id'],
  ['admin_tasks', 'request_thread_id'],
  ['emails', 'has_attachments'],
  ['mailboxes', 'ai_provider'],
  ['mailboxes', 'ai_campaign_provider'],
];

const pool = new Pool({
  connectionString: process.env.DATABASE_URL || 'postgresql://agentic:agentic@localhost:5432/agentic_inbox',
  max: 1,
  connectionTimeoutMillis: Number(process.env.DB_CONNECT_TIMEOUT_MS || 5000),
});

function fail(lines) {
  console.error('Schema check failed:');
  for (const line of lines) console.error(`  - ${line}`);
  console.error('Apply the pending migrations (pnpm --dir github-version/mail-server migrate) or the Replit Publish step.');
  process.exitCode = 1;
}

try {
  const tables = new Set((await pool.query(
    "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'",
  )).rows.map((row) => row.table_name));
  const missingTables = REQUIRED_TABLES.filter((table) => !tables.has(table));

  const columns = new Set((await pool.query(
    "SELECT table_name || '.' || column_name AS name FROM information_schema.columns WHERE table_schema = 'public'",
  )).rows.map((row) => row.name));
  const missingColumns = REQUIRED_COLUMNS.filter(([table, column]) => !columns.has(`${table}.${column}`)).map(([table, column]) => `${table}.${column}`);

  if (missingTables.length || missingColumns.length) {
    fail([
      ...missingTables.map((table) => `missing table ${table}`),
      ...missingColumns.map((column) => `missing column ${column}`),
    ]);
  } else {
    console.log(`Schema is ready: ${REQUIRED_TABLES.length} tables and ${REQUIRED_COLUMNS.length} columns present.`);
  }
} catch (error) {
  console.error(`Schema check could not reach the database: ${error.message}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
