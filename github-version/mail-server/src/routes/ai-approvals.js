// Internal approval of saved results.
//
// One version of a Check Request or Prepare Campaign result is sent up by the
// person who made it, and decided by someone else: approved, or rejected with
// a reason. Nothing is sent, published or changed anywhere because of a
// decision. A submission is stored once; "superseded" is not stored but seen:
// a submission still waiting for a card that a later result has replaced.
import { requireAdminRole } from '../lib/admin-auth.js';
import { audit } from '../lib/admin.js';
import { CARD_COLUMNS, CARD_SELECT, ELIGIBLE, CURRENT, cardToApi } from '../lib/ai-cards.js';
import { assertPlainObject, readString, sendError, validationError } from '../lib/http.js';
import { EMAIL_FULL_COLUMNS, serializeAttachment, serializeEmail } from '../lib/ui-compat.js';

const EDITORS = ['admin', 'manager', 'operator'];
const READERS = [...EDITORS, 'viewer'];
const PAGE = 50;
export const APPROVAL_LABELS = { pending: '승인 대기', approved: '승인', rejected: '반려', superseded: '새 결과로 대체' };
// A reviewer's reason is kept whole up to this length.
export const REASON_MAX = 1200;

// An administrator or a manager decides; so does a login that exists to decide.
export const canApprove = (actor) => ['admin', 'manager'].includes(actor?.role) || actor?.canApprove === true;

// The state a list shows: what was decided, or "superseded" for a submission
// whose card is no longer the latest word on its step.
const LISTED = `CASE WHEN a.status = 'pending' AND NOT (${CURRENT}) THEN 'superseded' ELSE a.status END`;
const JOINED = 'FROM ai_card_approvals a JOIN ai_cards c ON c.id = a.card_id LEFT JOIN ai_card_reviews r ON r.card_id = c.id';

export function createAiApprovals({ query }) {
  const cardOf = async (cardId, mailboxId) => (await query(`${CARD_SELECT} WHERE c.id = $1 AND c.mailbox_id = $2 AND c.state = 'done'`, [cardId, mailboxId])).rows[0];
  const messagesOf = async (mailboxId, threadId) => {
    const { rows } = await query(`SELECT ${EMAIL_FULL_COLUMNS} FROM emails e WHERE e.mailbox_id = $1 AND e.thread_id = $2 ORDER BY e.received_at ASC, e.created_at ASC`, [mailboxId, threadId]);
    const { rows: files } = await query('SELECT * FROM attachments WHERE email_id = ANY($1::uuid[])', [rows.map((row) => row.id)]);
    const byEmail = new Map();
    for (const file of files) byEmail.set(file.email_id, [...(byEmail.get(file.email_id) || []), serializeAttachment(file)]);
    return rows.map((row) => serializeEmail(row, byEmail.get(row.id) || []));
  };

  // How many submissions made in a period stand in each state now. A card can
  // be filtered to one contact domain.
  async function approvalStats(mailboxId, range, contact = '') {
    const { rows } = await query(
      `SELECT ${LISTED} AS status, COUNT(*)::int AS n ${JOINED}
       WHERE c.mailbox_id = $1 AND a.submitted_at >= $2 AND a.submitted_at < $3 ${contact ? 'AND c.contact_domain = $4' : ''}
       GROUP BY 1`,
      contact ? [mailboxId, range.start, range.end, contact] : [mailboxId, range.start, range.end],
    );
    return rows;
  }

  function register(app) {
    app.get('/api/v1/mailboxes/:mailboxId/ai/approvals', async (req, res) => {
      if (!requireAdminRole(req, res, READERS)) return;
      const status = String(req.query.status || 'pending');
      if (!Object.hasOwn(APPROVAL_LABELS, status)) validationError('잘못된 승인 상태입니다.');
      const page = Number(req.query.page || 0);
      if (!Number.isSafeInteger(page) || page < 0 || page > 10_000) validationError('잘못된 페이지입니다.');
      // A list is of submissions, so it starts from them: a card never sent up is not in it.
      const { rows } = await query(
        `SELECT ${CARD_COLUMNS}, ${LISTED} AS listed ${JOINED} WHERE c.mailbox_id = $1 AND (${LISTED}) = $2 ORDER BY a.submitted_at DESC LIMIT $3 OFFSET $4`,
        [req.params.mailboxId, status, PAGE + 1, page * PAGE],
      );
      res.json({ success: true, data: {
        items: rows.slice(0, PAGE).map((row) => ({ ...cardToApi(row), listedState: row.listed })),
        more: rows.length > PAGE, page, status, label: APPROVAL_LABELS[status],
      } });
    });

    app.get('/api/v1/mailboxes/:mailboxId/ai/approvals/:cardId', async (req, res) => {
      const actor = requireAdminRole(req, res, READERS);
      if (!actor) return;
      const row = await cardOf(req.params.cardId, req.params.mailboxId);
      if (!row || !row.approval) return sendError(res, 404, 'Approval not found');
      res.json({ success: true, data: {
        card: cardToApi(row),
        messages: await messagesOf(req.params.mailboxId, row.thread_id),
        // What the person looking may do from here.
        canSubmit: EDITORS.includes(actor.role), canDecide: canApprove(actor) && row.approval.submitted_by !== actor.email,
      } });
    });

    app.post('/api/v1/mailboxes/:mailboxId/ai/approvals/:cardId/submit', async (req, res) => {
      const actor = requireAdminRole(req, res, EDITORS);
      if (!actor) return;
      const row = await cardOf(req.params.cardId, req.params.mailboxId);
      if (!row || !cardToApi(row).eligible) {
        return sendError(res, 404, '승인할 수 있는 버전의 카드가 없습니다. 원문에서 저장된 요청 분석 또는 검토 자료를 선택하세요.');
      }
      if (!row.current) {
        return res.status(409).json({ success: false, error: { code: 'CARD_SUPERSEDED', message: '더 최근에 저장된 결과가 있어 이 버전은 읽기 전용입니다. 최신 카드를 선택하세요.' } });
      }
      // One statement, so that a card replaced or submitted a moment earlier is neither submitted nor submitted twice.
      const { rowCount } = await query(
        `INSERT INTO ai_card_approvals (card_id, status, submitted_by, submitted_email, submitted_at)
         SELECT c.id, 'pending', $2, $3, now() FROM ai_cards c
         WHERE c.id = $1 AND c.mailbox_id = $4 AND ${ELIGIBLE} AND ${CURRENT}
         ON CONFLICT (card_id) DO NOTHING`,
        [row.id, actor.email, actor.email, req.params.mailboxId],
      );
      if (!rowCount) {
        return res.status(409).json({ success: false, error: { code: 'APPROVAL_CONFLICT', message: '이미 처리되었거나 카드 또는 권한이 변경되었습니다. 승인 내역을 다시 열어 주세요.' } });
      }
      await audit('ai_card', row.id, 'approval_submitted', actor, null, { status: 'pending', subject: row.subject, threadId: row.thread_id }, query);
      const [fresh] = (await query(`${CARD_SELECT} WHERE c.id = $1`, [row.id])).rows;
      res.status(201).json({ success: true, data: cardToApi(fresh) });
    });

    app.post('/api/v1/mailboxes/:mailboxId/ai/approvals/:cardId/decide', async (req, res) => {
      const actor = requireAdminRole(req, res, READERS);
      if (!actor) return;
      const body = assertPlainObject(req.body);
      const decision = readString(body, 'decision', { required: true, max: 32 });
      const reason = readString(body, 'reason', { max: REASON_MAX }).trim();
      if (!['approved', 'rejected'].includes(decision)) validationError('결정은 approved 또는 rejected여야 합니다.');
      if (decision === 'rejected' && !reason) validationError('반려에는 사유가 필요합니다.');
      const row = await cardOf(req.params.cardId, req.params.mailboxId);
      if (!row?.approval) return sendError(res, 404, 'Approval not found');
      if (!row.current) {
        return res.status(409).json({ success: false, error: { code: 'CARD_SUPERSEDED', message: '더 최근에 저장된 결과가 있어 이 버전은 읽기 전용입니다. 최신 카드를 선택하세요.' } });
      }
      if (!canApprove(actor)) return sendError(res, 403, '승인 권한이 필요합니다.');
      if (row.approval.submitted_by === actor.email) return sendError(res, 403, '자기 상신 건은 승인·반려할 수 없습니다.');
      // One statement: a decision already made is not made again, and only the card that is still current is decided.
      const { rowCount } = await query(
        `UPDATE ai_card_approvals SET status = $3, decided_by = $4, decided_email = $4, decided_at = now(), reason = NULLIF($5, '')
         WHERE card_id = $1 AND status = 'pending' AND submitted_by <> $4
           AND EXISTS (SELECT 1 FROM ai_cards c WHERE c.id = $1 AND c.mailbox_id = $2 AND ${ELIGIBLE} AND ${CURRENT})`,
        [row.id, req.params.mailboxId, decision, actor.email, reason],
      );
      if (!rowCount) {
        return res.status(409).json({ success: false, error: { code: 'APPROVAL_CONFLICT', message: '이미 처리되었거나 카드 또는 권한이 변경되었습니다. 승인 내역을 다시 열어 주세요.' } });
      }
      await audit('ai_card', row.id, `approval_${decision}`, actor, row.approval, { status: decision, reason }, query);
      const [fresh] = (await query(`${CARD_SELECT} WHERE c.id = $1`, [row.id])).rows;
      res.json({ success: true, data: cardToApi(fresh) });
    });
  }

  return { register, approvalStats };
}
