// Boots the shipped server the way scripts/start-production.sh does, against a
// throwaway database, and hands back the request helpers a suite needs.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { runMigrations } from '../../src/migrations.js';

// Synthetic test credentials only. No workspace secret is read. The second
// one is the approver's, and must differ from the administrator's.
export const PASSWORD = 'pipeline-test-password-only-123456';
export const APPROVER_PASSWORD = 'pipeline-test-approver-only-654321';
const ENTRY = fileURLToPath(new URL('../../src/index.js', import.meta.url));
const MIGRATIONS = fileURLToPath(new URL('../../migrations', import.meta.url));

// Nothing here may run without a throwaway database: an empty connection string
// falls back to PostgreSQL's defaults, which is the developer's own server.
export function testDatabase() {
  const url = process.env.TEST_DATABASE_URL || '';
  if (url && !/test/i.test(new URL(url).pathname)) {
    throw new Error('TEST_DATABASE_URL must point at a database whose name contains "test"');
  }
  return { url, skip: url ? false : 'TEST_DATABASE_URL is not set' };
}

async function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

export async function bootProductionServer(databaseUrl, extraEnv = {}) {
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 1 });
  await runMigrations(pool, MIGRATIONS);
  await pool.end();

  const port = await freePort();
  const host = `127.0.0.1:${port}`;
  // The same variables scripts/start-production.sh sets, plus what the suite
  // stubs. Nothing else is inherited, so the test cannot reach a real SMTP, S3,
  // AI or Microsoft credential.
  const server = spawn(process.execPath, [ENTRY], {
    env: {
      PATH: process.env.PATH, NODE_ENV: 'production', APP_ENV: 'production', REPLIT_WEB_ENABLED: 'true',
      RUN_MIGRATIONS: 'false', SMTP_INBOUND_ENABLED: 'false', DATABASE_URL: databaseUrl,
      SESSION_SECRET: randomBytes(32).toString('hex'), INBOX_ADMIN_PASSWORD: PASSWORD, PORT: String(port),
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  server.stdout.on('data', (chunk) => { log += chunk; });
  server.stderr.on('data', (chunk) => { log += chunk; });
  const stop = async () => {
    if (server.exitCode === null) {
      const exited = new Promise((resolve) => server.once('exit', resolve));
      server.kill();
      await exited;
    }
    return log;
  };
  for (let attempt = 0; ; attempt++) {
    if (server.exitCode !== null || attempt > 150) {
      await stop();
      throw new Error(`Mail server did not start (exit ${server.exitCode}):\n${log}`);
    }
    if (await fetch(`http://${host}/ready`).then((response) => response.ok, () => false)) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  const response = await fetch(`http://${host}/auth/login`, {
    method: 'POST', redirect: 'manual',
    // TLS ends before Express, as it does on Replit, and the server expects an https origin on writes.
    headers: { origin: `https://${host}` }, body: new URLSearchParams({ password: PASSWORD }),
  });
  if (response.status !== 303) throw new Error(`login answered ${response.status}`);
  // Signs in once more, as the approver. Session cookies stay in closures:
  // nothing a suite prints can carry them.
  const signIn = async (secret, as = '') => {
    const response = await fetch(`http://${host}/auth/login`, {
      method: 'POST', redirect: 'manual',
      headers: { origin: `https://${host}` },
      body: new URLSearchParams({ password: secret, ...(as ? { as } : {}) }),
    });
    if (response.status !== 303) throw new Error(`${as || 'admin'} login answered ${response.status}`);
    return {
      cookie: response.headers.getSetCookie().map((value) => value.split(';')[0]).join('; '),
      origin: `https://${host}`,
    };
  };
  const caller = (session) => {
    const call = (path, { method = 'GET', body, headers = {}, raw = false } = {}) => fetch(`http://${host}${path}`, {
      method, redirect: 'manual',
      headers: { ...session, ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    }).then(async (res) => ({
      status: res.status, headers: res.headers,
      body: raw ? Buffer.from(await res.arrayBuffer()) : await res.text().then((text) => { try { return JSON.parse(text); } catch { return text; } }).catch(() => null),
    }));
    return call;
  };
  const session = await signIn(PASSWORD);
  const call = caller(session);
  let approver = null;

  const createMailbox = async (email = `pipeline-${randomBytes(6).toString('hex')}@example.test`) => {
    const created = await call('/api/v1/mailboxes', { method: 'POST', body: { email, name: 'Pipeline test' } });
    if (created.status !== 200) throw new Error(`mailbox not created: ${JSON.stringify(created.body)}`);
    return { id: created.body.data.id, email, base: `/api/v1/mailboxes/${created.body.data.id}` };
  };

  // A second, separate login for the person who decides approvals.
  const asApprover = async () => {
    approver ??= caller(await signIn(APPROVER_PASSWORD, 'approver'));
    return approver;
  };
  return { host, call, asApprover, createMailbox, stop, log: () => log };
}
