import { canApprove } from './ai-approvals.js';
import { requireAdminRole } from '../lib/admin-auth.js';
import { deliverAndStore } from '../lib/send-mail.js';

const READERS = ['admin', 'manager', 'operator', 'viewer'];
const EDITORS = ['admin', 'manager', 'operator'];

function numberParam(value, fallback, max) {
  const n = Number.parseInt(String(value || ''), 10);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(n, max);
}

async function sendAndStore({ query, uuidv4, sendEmail, mailboxId, originalId, body, forward }) {
  const { rows: originalRows } = await query('SELECT * FROM emails WHERE id = $1 AND mailbox_id = $2', [originalId, mailboxId]);
  if (!originalRows.length) {
    const err = new Error('Original email not found');
    err.status = 404;
    throw err;
  }
  const original = originalRows[0];
  const to = body.to || original.sender;
  const subject = body.subject || `${forward ? 'Fwd' : 'Re'}: ${original.subject || ''}`;
  const text = body.text || String(body.html || '').replace(/<[^>]*>/g, '').trim();
  const html = body.html || body.body || text;
  return deliverAndStore({
    query, uuidv4, sendEmail, mailboxId, to, subject, text, html,
    threadId: forward ? undefined : original.thread_id || originalId,
    inReplyTo: forward ? undefined : original.message_id || original.in_reply_to || originalId,
    references: forward ? undefined : original.email_references || undefined,
  });
}

export function registerCompatRoutes(app, deps) {
  const { query, uuidv4, sendEmail, sendError } = deps;

  app.post('/api/v1/mailboxes/:mailboxId/emails/:id/reply', async (req, res) => {
    try {
      const data = await sendAndStore({ query, uuidv4, sendEmail, mailboxId: req.params.mailboxId, originalId: req.params.id, body: req.body || {}, forward: false });
      res.status(202).json({ success: true, data });
    } catch (err) {
      sendError(res, err.status || 500, err.message);
    }
  });

  app.post('/api/v1/mailboxes/:mailboxId/emails/:id/forward', async (req, res) => {
    try {
      const data = await sendAndStore({ query, uuidv4, sendEmail, mailboxId: req.params.mailboxId, originalId: req.params.id, body: req.body || {}, forward: true });
      res.status(202).json({ success: true, data });
    } catch (err) {
      sendError(res, err.status || 500, err.message);
    }
  });

  app.post('/api/v1/mailboxes/:mailboxId/agent-feedback', async (req, res) => {
    const { call_id, session_id = null, score, comment = null } = req.body || {};
    if (!call_id || ![1, -1].includes(Number(score))) return sendError(res, 400, 'call_id and score are required');
    const id = uuidv4();
    const { rows } = await query(
      `INSERT INTO agent_feedback (id, mailbox_id, call_id, session_id, score, comment)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (mailbox_id, call_id, score)
       DO UPDATE SET session_id = EXCLUDED.session_id, comment = EXCLUDED.comment
       RETURNING id, call_id, score, created_at`,
      [id, req.params.mailboxId, call_id, session_id, Number(score), comment],
    );
    res.status(201).json({ success: true, data: rows[0] });
  });

  app.delete('/api/v1/mailboxes/:mailboxId/agent-feedback/:callId/:score', async (req, res) => {
    await query(
      'DELETE FROM agent_feedback WHERE mailbox_id = $1 AND call_id = $2 AND score = $3',
      [req.params.mailboxId, req.params.callId, Number(req.params.score)],
    );
    res.status(204).end();
  });

  app.get('/api/v1/mailboxes/:mailboxId/agent-feedback/summary', async (req, res) => {
    const { rows } = await query(
      `SELECT
         COUNT(*) FILTER (WHERE score = 1)::int AS up,
         COUNT(*) FILTER (WHERE score = -1)::int AS down,
         COUNT(*)::int AS total
       FROM agent_feedback WHERE mailbox_id = $1`,
      [req.params.mailboxId],
    );
    res.json({ success: true, data: rows[0] || { up: 0, down: 0, total: 0 } });
  });

  app.get('/api/v1/mailboxes/:mailboxId/approvals', async (req, res) => {
    if (!requireAdminRole(req, res, READERS)) return;
    const { rows } = await query(
      `SELECT id, subject, sender, recipient, body_html AS body, email_date AS date, thread_id,
              in_reply_to, approval_state, approval_meta
         FROM emails
        WHERE mailbox_id = $1 AND is_draft = true AND approval_state = 'pending'
        ORDER BY updated_at DESC, received_at DESC
        LIMIT 100`,
      [req.params.mailboxId],
    );
    res.json({ success: true, data: rows });
  });

  // The old draft approval, kept for the verification panel. It follows the
  // same rule as the card approvals: the person who sent a draft up is not the
  // person who decides it, and the actor is taken from the verified login,
  // never from the request body.
  app.post('/api/v1/mailboxes/:mailboxId/drafts/:emailId/approval', async (req, res) => {
    const actor = requireAdminRole(req, res, EDITORS);
    if (!actor) return;
    const action = String(req.body?.action || '');
    const states = { submit: 'pending', approve: 'approved', reject: 'rejected' };
    const state = states[action];
    if (!state) return sendError(res, 400, 'action must be submit, approve, or reject');
    const { rows } = await query(
      'SELECT approval_state, approval_meta FROM emails WHERE mailbox_id = $1 AND id = $2 AND is_draft = true',
      [req.params.mailboxId, req.params.emailId],
    );
    if (!rows.length) return sendError(res, 404, 'Draft not found');
    const previous = rows[0].approval_meta || {};
    const now = new Date().toISOString();
    let meta;
    if (action === 'submit') {
      meta = { ...previous, submitted_by: actor.email, submitted_at: now, decided_by: null, decided_at: null, comment: req.body?.comment ?? null };
    } else {
      if (!canApprove(actor)) return sendError(res, 403, '승인 권한이 필요합니다.');
      // A decision needs a submission to decide, and its submitter must be someone else.
      if (!previous.submitted_by) return res.status(409).json({ success: false, error: { code: 'NOT_SUBMITTED', message: '상신되지 않은 초안은 승인하거나 반려할 수 없습니다.' } });
      if (previous.submitted_by === actor.email) return sendError(res, 403, '자기 상신 건은 승인·반려할 수 없습니다.');
      meta = { ...previous, decided_by: actor.email, decided_at: now, comment: req.body?.comment ?? null };
    }
    const result = await query(
      `UPDATE emails
          SET approval_state = $1, approval_meta = $2::jsonb, updated_at = now()
        WHERE mailbox_id = $3 AND id = $4 AND is_draft = true`,
      [state, JSON.stringify(meta), req.params.mailboxId, req.params.emailId],
    );
    if (!result.rowCount) return sendError(res, 404, 'Draft not found');
    res.json({ success: true, data: { state, meta } });
  });

  app.get('/api/v1/admin/cost/daily', async (req, res) => {
    const days = numberParam(req.query.days, 14, 90);
    const { rows } = await query(
      `SELECT to_char(day::date, 'YYYY-MM-DD') AS day, COALESCE(SUM(cost_usd), 0)::float AS "costUsd", 10::float AS "dailyLimitUsd"
         FROM generate_series(current_date - ($1::int - 1), current_date, '1 day') day
         LEFT JOIN admin_agent_usage_events e ON e.created_at::date = day::date
        GROUP BY day ORDER BY day`,
      [days],
    );
    res.json({ success: true, data: { data: rows, days } });
  });

  app.get('/api/v1/admin/cost/monthly', async (req, res) => {
    const months = numberParam(req.query.months, 6, 24);
    const { rows } = await query(
      `SELECT to_char(month::date, 'YYYY-MM') AS month, COALESCE(SUM(cost_usd), 0)::float AS "costUsd", 200::float AS "monthlyLimitUsd"
         FROM generate_series(date_trunc('month', current_date) - (($1::int - 1) * interval '1 month'), date_trunc('month', current_date), '1 month') month
         LEFT JOIN admin_agent_usage_events e ON date_trunc('month', e.created_at) = month
        GROUP BY month ORDER BY month`,
      [months],
    );
    res.json({ success: true, data: { data: rows, months } });
  });

  app.get('/api/v1/admin/cost/models', async (req, res) => {
    const days = numberParam(req.query.days, 30, 365);
    const { rows } = await query(
      `SELECT COALESCE(model, 'unknown') AS model, operation, COUNT(*)::int AS count,
              COALESCE(SUM(input_tokens), 0)::int AS "inputTokens",
              COALESCE(SUM(output_tokens), 0)::int AS "outputTokens"
         FROM admin_agent_usage_events
        WHERE created_at >= now() - ($1::int * interval '1 day')
        GROUP BY model, operation ORDER BY count DESC`,
      [days],
    );
    res.json({ success: true, data: { data: rows, days } });
  });

  app.get('/api/v1/mailboxes/:mailboxId/segments', async (req, res) => {
    const { rows } = await query(
      `SELECT sender AS email,
              COALESCE(NULLIF(split_part(sender, '@', 2), ''), 'unknown.local') AS domain,
              CASE
                WHEN COUNT(*) >= 20 OR COUNT(*) FILTER (WHERE is_starred) >= 3 THEN 'vip'
                WHEN MIN(received_at) > now() - interval '14 days' THEN 'new'
                WHEN MAX(received_at) < now() - interval '60 days' THEN 'dormant'
                ELSE 'regular'
              END AS segment,
              COUNT(*)::int AS "totalMessages",
              MAX(received_at) AS "lastSeenAt",
              MIN(received_at) AS "firstSeenAt",
              COUNT(*) FILTER (WHERE is_starred)::int AS starred
         FROM emails
        WHERE mailbox_id = $1 AND COALESCE(sender, '') <> ''
        GROUP BY sender ORDER BY MAX(received_at) DESC LIMIT 200`,
      [req.params.mailboxId],
    );
    res.json({ success: true, data: rows });
  });

  app.get('/api/v1/mailboxes/:mailboxId/admin/sla', async (req, res) => {
    const windowValue = ['24h', '7d', '30d'].includes(req.query.window) ? req.query.window : '7d';
    const intervalByWindow = { '24h': '1 day', '7d': '7 days', '30d': '30 days' };
    const mailboxId = req.params.mailboxId;
    // A reply is a message the owner of this mailbox sent later in the same conversation, and nothing else:
    // the definition the Workers build keeps. Every figure below is counted; none is copied or fixed.
    // What this mailbox sent is known by its own address: a copy of it keeps the customer as its recipient.
    const owner = (alias) => `(SELECT lower(mb.email) FROM mailboxes mb WHERE mb.id = ${alias}.mailbox_id)`;
    // A letter received: written by someone else. The mailbox's own sent copies are not letters received.
    const inbound = (alias) => `${alias}.mailbox_id = $1 AND ${alias}.is_draft = false AND lower(${alias}.sender) <> ${owner(alias)}`;
    const replied = `JOIN emails s ON s.mailbox_id = i.mailbox_id AND s.thread_id = i.thread_id
       AND s.received_at >= i.received_at AND s.is_draft = false AND lower(s.sender) = ${owner('i')}`;
    // Ages come back as numbers (EXTRACT yields numeric, which this driver hands over as text).
    const [{ rows: totals }, { rows: overdue }, { rows: trend }, { rows: outbound }] = await Promise.all([
      query(
        `WITH inbound AS (
           SELECT i.* FROM emails i WHERE ${inbound('i')} AND i.received_at >= now() - $2::interval
         ), answered AS (
           SELECT i.id, MIN(s.received_at) AS replied_at FROM inbound i ${replied} GROUP BY i.id
         ), hours AS (
           SELECT (EXTRACT(EPOCH FROM (a.replied_at - i.received_at)) / 3600)::float AS took
             FROM inbound i JOIN answered a ON a.id = i.id
         )
         SELECT (SELECT COUNT(*)::int FROM inbound) AS "totalReceived",
                COUNT(*)::int AS "totalReplied",
                (SELECT COUNT(*)::int FROM inbound) - COUNT(*)::int AS unreplied,
                COALESCE(AVG(took), 0)::float AS "avgResponseHours",
                COALESCE(percentile_cont(0.5) WITHIN GROUP (ORDER BY took), 0)::float AS "p50ResponseHours",
                COALESCE(percentile_cont(0.9) WITHIN GROUP (ORDER BY took), 0)::float AS "p90ResponseHours"
           FROM hours`,
        [mailboxId, intervalByWindow[windowValue]],
      ),
      // Mail nobody of this mailbox answered, a day old or more: the oldest ten, as on the Workers build.
      query(
        `SELECT e.id, e.subject, e.sender, (EXTRACT(EPOCH FROM (now() - e.received_at)) / 3600)::float AS age_hours
           FROM emails e
          WHERE ${inbound('e')} AND e.received_at < now() - interval '24 hours'
            AND NOT EXISTS (
              SELECT 1 FROM emails s
               WHERE s.mailbox_id = e.mailbox_id AND s.thread_id = e.thread_id AND s.received_at >= e.received_at
                 AND s.is_draft = false
                 AND lower(s.sender) = ${owner('e')})
          ORDER BY e.received_at ASC LIMIT 10`,
        [mailboxId],
      ),
      query(
        `WITH inbound AS (
           SELECT i.* FROM emails i WHERE ${inbound('i')} AND i.received_at >= current_date - 13
         ), answered AS (
           SELECT i.id, i.received_at, MIN(s.received_at) AS replied_at FROM inbound i LEFT ${replied} GROUP BY i.id, i.received_at
         )
         SELECT to_char(day::date, 'YYYY-MM-DD') AS date,
                COUNT(a.id)::int AS received,
                COUNT(a.replied_at)::int AS replied,
                COALESCE(AVG(EXTRACT(EPOCH FROM (a.replied_at - a.received_at)) / 3600), 0)::float AS "avgHours"
           FROM generate_series(current_date - 13, current_date, '1 day') day
           LEFT JOIN answered a ON a.received_at::date = day::date
          GROUP BY day ORDER BY day`,
        [mailboxId],
      ),
      // Whether a reply could be seen at all: a mailbox whose sent mail is not indexed cannot have a response time.
      query(
        `SELECT COUNT(*)::int AS sent FROM emails e
          WHERE e.mailbox_id = $1 AND e.is_draft = false
            AND lower(e.sender) = ${owner('e')}`,
        [mailboxId],
      ),
    ]);
    const base = totals[0] || {};
    res.json({
      success: true,
      data: {
        window: windowValue,
        generatedAt: new Date().toISOString(),
        totalReceived: Number(base.totalReceived || 0),
        totalReplied: Number(base.totalReplied || 0),
        unreplied: Number(base.unreplied || 0),
        avgResponseHours: Number(base.avgResponseHours || 0),
        p50ResponseHours: Number(base.p50ResponseHours || 0),
        p90ResponseHours: Number(base.p90ResponseHours || 0),
        overdue,
        trend,
        sentIndexed: Number(outbound[0]?.sent || 0),
      },
    });
  });
}
