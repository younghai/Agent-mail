// What was made from the mail, for whom, at what use, and how its approvals
// stand: the figures behind Reports, Dashboard, Requests, Campaigns, Usage
// and Clients. All of it counts saved results, by the time they were saved.
import { requireAdminRole } from '../lib/admin-auth.js';
import { ACTION_LABELS } from '../lib/request-pipeline.js';
import { APPROVAL_LABELS } from './ai-approvals.js';
import { CARD_SELECT, cardToApi } from '../lib/ai-cards.js';
import { csvOf, dateRange } from '../lib/report-range.js';
import { validationError } from '../lib/http.js';

const READERS = ['admin', 'manager', 'operator', 'viewer'];
const PAGE = 50;
const rangeOf = (req, fallback) => dateRange({
  date: req.query.date, period: String(req.query.period || fallback), days: Number(req.query.days) || 30,
});
const contactOf = (req) => String(req.query.contact || '').trim().toLowerCase().slice(0, 253);
// Which page of a list is asked for: the first, or one named in bounds.
const pageOf = (req) => {
  const page = Number(req.query.page || 0);
  if (!Number.isSafeInteger(page) || page < 0 || page > 10_000) validationError('잘못된 페이지입니다.');
  return page;
};

export function createAiReports({ query, approvals }) {
  // Saved results of a period, by step, provider and model, with the tokens the provider reported for them.
  async function usage(mailboxId, range, contact = '') {
    const { rows } = await query(
      `SELECT action, provider, model, COUNT(*)::int AS cards, COUNT(DISTINCT thread_id)::int AS threads,
              SUM(prompt_tokens)::bigint AS input, SUM(completion_tokens)::bigint AS output,
              SUM(CASE WHEN prompt_tokens IS NULL OR completion_tokens IS NULL THEN 1 ELSE 0 END)::int AS unknown
       FROM ai_cards
       WHERE mailbox_id = $1 AND state = 'done' AND created_at >= $2 AND created_at < $3 ${contact ? 'AND contact_domain = $4' : ''}
       GROUP BY 1, 2, 3 ORDER BY cards DESC, action, model`,
      contact ? [mailboxId, range.start, range.end, contact] : [mailboxId, range.start, range.end],
    );
    return rows.map((row) => ({ ...row, actionLabel: ACTION_LABELS[row.action], input: row.input === null ? null : Number(row.input), output: row.output === null ? null : Number(row.output) }));
  }

  // The list behind Requests and Campaigns: cards in time order, newest first.
  async function entries(mailboxId, { range = null, step = null, contact = '', page = 0 }) {
    const where = ['c.mailbox_id = $1', "c.state = 'done'"];
    const params = [mailboxId];
    // Adds a value and names its place in the statement.
    const param = (value) => `$${params.push(value)}`;
    if (range) where.push(`c.created_at >= ${param(range.start)}`, `c.created_at < ${param(range.end)}`);
    if (step === 'check_request') where.push("c.action = 'check_request'", 'c.is_request IS TRUE');
    else if (step === 'prepare_campaign') where.push("c.action = 'prepare_campaign'");
    if (contact) where.push(`c.contact_domain = ${param(contact)}`);
    const { rows } = await query(`${CARD_SELECT} WHERE ${where.join(' AND ')} ORDER BY c.created_at DESC LIMIT ${param(PAGE + 1)} OFFSET ${param(page * PAGE)}`, params);
    return { items: rows.slice(0, PAGE).map((row) => cardToApi(row)), more: rows.length > PAGE, page };
  }

  function register(app) {
    const privateNoStore = (_req, res, next) => { res.setHeader('Cache-Control', 'private, no-store'); next(); };

    // Everything a report or the dashboard shows for one period.
    app.get('/api/v1/mailboxes/:mailboxId/reports', privateNoStore, async (req, res) => {
      if (!requireAdminRole(req, res, READERS)) return;
      const range = rangeOf(req, 'configured');
      const contact = contactOf(req);
      const page = pageOf(req);
      const params = contact ? [req.params.mailboxId, range.start, range.end, contact] : [req.params.mailboxId, range.start, range.end];
      const [groups, saved, categories, actions, decisions, list] = await Promise.all([
        usage(req.params.mailboxId, range, contact),
        query(`SELECT COUNT(*)::int AS n FROM ai_cards WHERE mailbox_id = $1 AND state = 'done' AND created_at >= $2 AND created_at < $3 ${contact ? 'AND contact_domain = $4' : ''}`, params),
        query(
          `SELECT result->>'category' AS category, COUNT(*)::int AS cards FROM ai_cards
           WHERE mailbox_id = $1 AND state = 'done' AND action = 'check_request' AND is_request IS TRUE AND created_at >= $2 AND created_at < $3 ${contact ? 'AND contact_domain = $4' : ''}
           GROUP BY 1 ORDER BY cards DESC, category`, params,
        ),
        query(
          `SELECT action, COUNT(*)::int AS cards, COUNT(DISTINCT thread_id)::int AS threads FROM ai_cards
           WHERE mailbox_id = $1 AND state = 'done' AND created_at >= $2 AND created_at < $3 ${contact ? 'AND contact_domain = $4' : ''}
           GROUP BY 1 ORDER BY cards DESC`, params,
        ),
        approvals.approvalStats(req.params.mailboxId, range, contact),
        entries(req.params.mailboxId, { range, contact, page }),
      ]);
      res.json({ success: true, data: {
        range,
        savedResults: saved.rows[0].n,
        byAction: actions.rows,
        categories: categories.rows,
        approvals: decisions.map((row) => ({ status: row.status, label: APPROVAL_LABELS[row.status], count: row.n })),
        usage: groups,
        entries: list,
      } });
    });

    app.get('/api/v1/mailboxes/:mailboxId/requests', privateNoStore, async (req, res) => {
      if (!requireAdminRole(req, res, READERS)) return;
      const step = String(req.query.step || 'all');
      if (!['all', 'check_request', 'prepare_campaign'].includes(step)) validationError('step는 all, check_request, prepare_campaign 중 하나여야 합니다.');
      const page = pageOf(req);
      res.json({ success: true, data: {
        step, contact: contactOf(req), ...(await entries(req.params.mailboxId, { range: req.query.date || req.query.period ? rangeOf(req, 'configured') : null, step: step === 'all' ? null : step, contact: contactOf(req), page })),
      } });
    });

    app.get('/api/v1/mailboxes/:mailboxId/usage', privateNoStore, async (req, res) => {
      if (!requireAdminRole(req, res, READERS)) return;
      const range = rangeOf(req, 'month');
      res.json({ success: true, data: { range, contact: contactOf(req), groups: await usage(req.params.mailboxId, range, contactOf(req)) } });
    });

    app.get('/api/v1/mailboxes/:mailboxId/usage.csv', privateNoStore, async (req, res) => {
      if (!requireAdminRole(req, res, READERS)) return;
      const range = rangeOf(req, 'month');
      const groups = await usage(req.params.mailboxId, range, contactOf(req));
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="agent-mail-usage.csv"');
      res.send(csvOf([
        ['단계', '제공업체', '모델', '저장 건수', '대화 수', '입력 토큰', '출력 토큰', '토큰 미보고 건'],
        ...groups.map((row) => [row.actionLabel, row.provider, row.model, row.cards, row.threads, row.input ?? '미측정', row.output ?? '미측정', row.unknown]),
      ]));
    });

    // The domains mail came from, with how many conversations were worked on for each.
    app.get('/api/v1/mailboxes/:mailboxId/contacts', privateNoStore, async (req, res) => {
      if (!requireAdminRole(req, res, READERS)) return;
      const page = pageOf(req);
      const { rows } = await query(
        `SELECT contact_domain AS domain, COUNT(DISTINCT thread_id)::int AS threads, MAX(created_at) AS latest
         FROM ai_cards WHERE mailbox_id = $1 AND state = 'done'
         GROUP BY 1 ORDER BY MAX(created_at) DESC, contact_domain LIMIT $2 OFFSET $3`,
        [req.params.mailboxId, PAGE + 1, page * PAGE],
      );
      res.json({ success: true, data: { items: rows.slice(0, PAGE), more: rows.length > PAGE, page } });
    });
  }

  return { register, usage, entries };
}
