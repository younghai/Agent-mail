// Outlook mail into the Inbox index.
//
// The index is a window of the Inbox folder: what Microsoft lists for the last
// `GRAPH_BOOTSTRAP_DAYS` days at first, and every change in the folder from
// then on. It holds what Outlook's own list shows (who, when, a preview), never
// the body; bodies are read when a conversation is opened.
//
// One place says where reading stands, the checkpoint: the link Microsoft
// handed back for the page after the last one read. Every page is stored with
// the checkpoint that follows it, so a run that stops leaves nothing half done,
// and a first round longer than one run is continued by the next from exactly
// that page. When Microsoft no longer knows the place (HTTP 410), reading stops
// and says so until an administrator starts it over; the index and every
// result made from it stay.
import { createHash } from 'node:crypto';
import { withTransaction } from '../db.js';
import { audit } from '../lib/admin.js';
import { requireAdminRole } from '../lib/admin-auth.js';
import { createGraphClient, graphConfig, graphStatus, configurationError, GraphError } from '../lib/graph.js';
import { storeIndexItem } from '../lib/graph-store.js';

// One click keeps going while pages are waiting, up to this many runs.
const MANUAL_RUNS = 5;
const lockKey = (mailboxId) => createHash('sha256').update(`graph-intake:${mailboxId}`).digest().readInt32BE(0);
class RaceLost extends Error {}

// How often mailboxes are brought up to date when nobody asks. Unset or zero
// turns it off: reading a company mailbox on a schedule is opted into.
export function syncIntervalMs(env = process.env) {
  const raw = env.GRAPH_SYNC_MINUTES;
  if (raw === undefined || String(raw).trim() === '') return null;
  const minutes = Number(raw);
  return Number.isFinite(minutes) && minutes > 0 ? Math.max(minutes * 60_000, 1_000) : null;
}

export function createGraphIntake({ query, pool, env = process.env, fetchImpl = fetch }) {
  const syncing = new Set();
  const lastSync = new Map();

  const readyConfig = () => {
    const conf = graphConfig(env);
    if (conf.state === 'ready') return conf;
    throw configurationError(conf);
  };
  const checkpointOf = async (mailboxId) => (await query('SELECT * FROM graph_intake_checkpoints WHERE mailbox_id = $1', [mailboxId])).rows[0];

  async function readRun(mailbox, conf) {
    const client = createGraphClient(conf, { fetchImpl });
    const { rows: [folder] } = await query("SELECT id FROM folders WHERE mailbox_id = $1 AND slug = 'inbox'", [mailbox.id]);
    if (!folder) throw new Error('Inbox folder not found');
    const startedAt = new Date();
    // A first read starts from a bounded recent window, never from the whole mailbox.
    const bootstrapAfter = new Date(startedAt.getTime() - conf.bootstrapDays * 86_400_000);
    await query(
      `INSERT INTO graph_intake_checkpoints (mailbox_id, cursor, generation, bootstrap_after, initialized_at, updated_at)
       VALUES ($1, $2, 0, $3, $4, $4) ON CONFLICT (mailbox_id) DO NOTHING`,
      [mailbox.id, client.initialDeltaLink(mailbox.email, bootstrapAfter), bootstrapAfter, startedAt],
    );
    let checkpoint = await checkpointOf(mailbox.id);
    if (checkpoint.desync_reason) return { status: 'resync_required', pages: 0, changed: 0, generation: checkpoint.generation, reason: checkpoint.desync_reason };

    const run = { status: 'page_limit', pages: 0, changed: 0, generation: checkpoint.generation, reason: null };
    for (let page = 0; page < conf.maxPages; page++) {
      let pageData;
      try {
        pageData = await client.deltaPage(checkpoint.cursor);
      } catch (error) {
        if (error.code !== 'GRAPH_CURSOR_EXPIRED') throw error;
        // Microsoft forgot the place. Nothing is read any more until someone starts over, so that an empty answer is never taken for "no new mail".
        const marked = await query(
          "UPDATE graph_intake_checkpoints SET desync_reason = 'cursor_expired', updated_at = now() WHERE mailbox_id = $1 AND generation = $2 AND desync_reason IS NULL",
          [mailbox.id, checkpoint.generation],
        );
        return { ...run, status: marked.rowCount ? 'resync_required' : 'race_lost', reason: marked.rowCount ? 'cursor_expired' : null };
      }
      try {
        const moved = await withTransaction(async (tx) => {
          let changed = 0;
          for (const item of pageData.items) if (await storeIndexItem(tx, mailbox, folder.id, item)) changed++;
          // The index and the place to continue from move together, and only if nobody moved it first.
          const { rows } = await tx(
            `UPDATE graph_intake_checkpoints
               SET cursor = $2, generation = generation + 1, updated_at = now(),
                   round_completed_at = CASE WHEN $3::boolean THEN now() ELSE round_completed_at END
             WHERE mailbox_id = $1 AND generation = $4 AND desync_reason IS NULL
             RETURNING generation`,
            [mailbox.id, pageData.nextLink ?? pageData.deltaLink, Boolean(pageData.deltaLink), checkpoint.generation],
          );
          if (!rows.length) throw new RaceLost();
          return { changed, generation: rows[0].generation };
        });
        run.pages++;
        run.changed += moved.changed;
        run.generation = moved.generation;
        // The next page continues from what this one stored: where reading stands moved with it.
        checkpoint = { ...checkpoint, cursor: pageData.nextLink ?? pageData.deltaLink, generation: moved.generation };
      } catch (error) {
        if (!(error instanceof RaceLost)) throw error;
        return { ...run, status: 'race_lost' };
      }
      if (pageData.deltaLink) return { ...run, status: 'completed' };
    }
    return run;
  }

  // One run for a mailbox at a time, in this process and in any other.
  async function sync(mailboxId, { runs = 1 } = {}) {
    if (syncing.has(mailboxId)) return { state: 'already-running' };
    syncing.add(mailboxId);
    const report = { state: 'done', status: 'completed', pages: 0, changed: 0, generation: 0, runs: 0, reason: null, at: new Date().toISOString(), error: '' };
    try {
      const conf = readyConfig();
      const guard = await pool.connect();
      let locked = false;
      try {
        locked = (await guard.query('SELECT pg_try_advisory_lock($1)', [lockKey(mailboxId)])).rows[0].pg_try_advisory_lock;
        if (!locked) return { state: 'already-running' };
        const { rows: [mailbox] } = await query('SELECT id, email FROM mailboxes WHERE id = $1', [mailboxId]);
        if (!mailbox) throw new Error('Mailbox not found');
        // A click keeps going while pages are waiting; a scheduled run takes one turn.
        for (let turn = 0; turn < runs; turn++) {
          const result = await readRun(mailbox, conf);
          Object.assign(report, result, { pages: report.pages + result.pages, changed: report.changed + result.changed, runs: report.runs + 1 });
          if (result.status !== 'page_limit') break;
        }
      } finally {
        if (locked) await guard.query('SELECT pg_advisory_unlock($1)', [lockKey(mailboxId)]).catch(() => {});
        guard.release();
      }
      return report;
    } catch (error) {
      report.state = 'failed';
      report.error = error.code || 'GRAPH_INTAKE_FAILED';
      throw error;
    } finally {
      lastSync.set(mailboxId, report);
      syncing.delete(mailboxId);
    }
  }

  async function status(mailboxId) {
    const { rows: [row] } = await query('SELECT email FROM mailboxes WHERE id = $1', [mailboxId]);
    const checkpoint = await checkpointOf(mailboxId);
    const every = syncIntervalMs(env);
    const indexed = checkpoint
      ? (await query("SELECT COUNT(*)::int AS count FROM emails WHERE mailbox_id = $1 AND provider = 'graph' AND folder_id = (SELECT id FROM folders WHERE mailbox_id = $1 AND slug = 'inbox')", [mailboxId])).rows[0].count
      : 0;
    return {
      graph: { ...graphStatus(env), user: row?.email || '', scheduleMinutes: every === null ? null : Math.round(every / 600) / 100 },
      syncing: syncing.has(mailboxId),
      last: lastSync.get(mailboxId) || null,
      intake: checkpoint ? {
        generation: checkpoint.generation, updatedAt: checkpoint.updated_at, bootstrapAfter: checkpoint.bootstrap_after,
        // A round that has not finished once leaves a partial listing.
        complete: Boolean(checkpoint.round_completed_at), indexed, desyncReason: checkpoint.desync_reason,
      } : null,
    };
  }

  // Starts the Inbox over from a new bounded window. What was indexed and
  // every result made from it stay; this is the one way out of an expired place.
  async function resync(mailboxId, actor) {
    if (syncing.has(mailboxId)) throw new GraphError(409, 'GRAPH_INTAKE_RUNNING', '가져오기가 진행 중이라 다시 시작할 수 없습니다. 잠시 후 다시 해 주세요.');
    const conf = readyConfig();
    const before = await checkpointOf(mailboxId);
    const { rows: [mailbox] } = await query('SELECT id, email FROM mailboxes WHERE id = $1', [mailboxId]);
    const bootstrapAfter = new Date(Date.now() - conf.bootstrapDays * 86_400_000);
    const cursor = createGraphClient(conf, { fetchImpl }).initialDeltaLink(mailbox.email, bootstrapAfter);
    const { rows } = await query(
      `INSERT INTO graph_intake_checkpoints (mailbox_id, cursor, generation, bootstrap_after, initialized_at, updated_at)
       VALUES ($1, $2, 0, $3, now(), now())
       ON CONFLICT (mailbox_id) DO UPDATE SET cursor = EXCLUDED.cursor, generation = graph_intake_checkpoints.generation + 1,
         bootstrap_after = EXCLUDED.bootstrap_after, round_completed_at = NULL, desync_reason = NULL, updated_at = now()
       RETURNING *`,
      [mailboxId, cursor, bootstrapAfter],
    );
    await audit('mailbox', mailboxId, 'graph_resync', actor, before ? { cursor: 'withheld', generation: before.generation, desyncReason: before.desync_reason } : null,
      { generation: rows[0].generation, bootstrapAfter }, query);
    return rows[0];
  }

  // Mailboxes that were read once are kept up to date. Every process tries;
  // the lock lets one of them do it.
  async function tick() {
    const { rows } = await query('SELECT mailbox_id FROM graph_intake_checkpoints ORDER BY mailbox_id');
    for (const { mailbox_id: mailboxId } of rows) {
      try {
        await sync(mailboxId);
      } catch (error) {
        // One mailbox that lost its account must not keep the others from being read.
        console.error('Scheduled Outlook intake failed:', error.code || error.message, error.code ? error.message : '');
      }
    }
  }

  function startSchedule() {
    const every = syncIntervalMs(env);
    // Without the configuration nothing can be read, and no mailbox has a checkpoint to continue.
    if (every === null || graphConfig(env).state !== 'ready') return null;
    const timer = setInterval(() => {
      tick().catch((error) => console.error('Scheduled Outlook intake failed:', error.code || error.message));
    }, every);
    timer.unref();
    return timer;
  }

  function register(app) {
    app.get('/api/v1/mailboxes/:mailboxId/outlook', async (req, res) => {
      if (!requireAdminRole(req, res, ['admin', 'manager', 'operator', 'viewer'])) return;
      res.json({ success: true, data: await status(req.params.mailboxId) });
    });

    app.post('/api/v1/mailboxes/:mailboxId/outlook/sync', async (req, res) => {
      if (!requireAdminRole(req, res, ['admin', 'manager', 'operator'])) return;
      const result = await sync(req.params.mailboxId, { runs: MANUAL_RUNS });
      if (result.state === 'already-running') {
        return res.status(409).json({ success: false, error: { code: 'GRAPH_INTAKE_RUNNING', message: '이 메일함은 이미 Outlook에서 가져오는 중입니다. 잠시 후 상태를 확인해 주세요.' } });
      }
      const { intake } = await status(req.params.mailboxId);
      res.json({ success: true, data: { ...result, intake } });
    });

    app.post('/api/v1/mailboxes/:mailboxId/outlook/resync', async (req, res) => {
      const actor = requireAdminRole(req, res, ['admin']);
      if (!actor) return;
      const checkpoint = await resync(req.params.mailboxId, actor);
      res.json({ success: true, data: { generation: checkpoint.generation, bootstrapAfter: checkpoint.bootstrap_after, desyncReason: checkpoint.desync_reason } });
    });
  }

  return { register, sync, resync, status, tick, startSchedule };
}
