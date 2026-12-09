// The four steps on one conversation, and what they leave behind.
//
// Opening a conversation reads it whole from Microsoft and stores it; the
// Inbox listing itself never calls Microsoft. A step runs on the conversation
// as it is at that moment: the result is stored as one card, tied to the exact
// conversation, model and prompt it was made from, and asking for the same
// step again returns that card instead of paying for it again.
import { stableDemoId } from '../lib/campaign-demo.js';
import { withTransaction } from '../db.js';
import { ensureThreadRequestCard, recordStep, senderDomain, audit, taskToApi } from '../lib/admin.js';
import { requireAdminRole } from '../lib/admin-auth.js';
import { AiError, estimateCostUsd, priceOf, spentThisMonth } from '../lib/ai.js';
import { CARD_SELECT, CURRENT, cardToApi } from '../lib/ai-cards.js';
import { configurationError, createGraphClient, graphConfig, GraphError } from '../lib/graph.js';
import { storeConversationMessage } from '../lib/graph-store.js';
import { assertPlainObject, readString, sendError, validationError } from '../lib/http.js';
import { EMAIL_FULL_COLUMNS, serializeAttachment, serializeEmail } from '../lib/ui-compat.js';
import { ACTION_LABELS, ACTIONS, ACTION_LIMITS, THREAD_INPUT_MAX_BYTES, fingerprints, runStep, threadInput } from '../lib/request-pipeline.js';
import { recordAiUsage, resolveMailboxProvider } from './ai.js';

const EDITORS = ['admin', 'manager', 'operator'];
const READERS = [...EDITORS, 'viewer'];
// A claim on a step nobody finished is believed for this long, then taken over.
const CLAIM_STALE_MS = 5 * 60_000;
const HISTORY_LIMIT = 200;
const groupOf = (action) => (action === 'prepare_campaign' ? 'campaign' : 'fast');

export function createRequestPipeline({ query, env = process.env, fetchImpl = fetch }) {
  const readyConfig = () => {
    const conf = graphConfig(env);
    if (conf.state === 'ready') return conf;
    throw configurationError(conf);
  };
  const mailboxOf = async (mailboxId) => (await query('SELECT id, email FROM mailboxes WHERE id = $1', [mailboxId])).rows[0];

  // The conversation as it stands in Microsoft, stored as it is read.
  async function loadConversation(mailbox, threadId, conf = readyConfig()) {
    const client = createGraphClient(conf, { fetchImpl });
    const known = new Map((await query("SELECT provider_message_id, folder_id FROM emails WHERE mailbox_id = $1 AND provider = 'graph' AND thread_id = $2", [mailbox.id, threadId]))
      .rows.map((row) => [row.provider_message_id, row.folder_id]));
    const folders = Object.fromEntries((await query("SELECT slug, id FROM folders WHERE mailbox_id = $1 AND slug IN ('inbox', 'sent', 'archive')", [mailbox.id])).rows.map((row) => [row.slug, row.id]));
    const mail = [];
    let link = null;
    for (let page = 0; page < conf.maxPages; page++) {
      const data = await client.conversationPage(mailbox.email, threadId, link);
      mail.push(...data.messages);
      link = data.nextLink;
      if (!link) break;
    }
    // The conversation is this mailbox's own: a message of another one is not taken.
    if (mail.some((message) => message.thread_id !== threadId)) {
      throw new GraphError(502, 'GRAPH_BAD_RESPONSE', 'Outlook이 다른 대화의 메일을 돌려보냈습니다. 다시 열어 주세요.');
    }
    mail.sort((left, right) => Date.parse(left.received_at) - Date.parse(right.received_at));
    if (!mail.length) throw new GraphError(404, 'NOT_FOUND', '메일을 찾을 수 없습니다.');
    const own = mailbox.email.toLowerCase();
    for (const message of mail) {
      // A message the listing showed stays where it is; one this mailbox sent is kept with the sent mail; an older message of the conversation with the archived mail.
      const folderId = known.get(message.provider_message_id) || (message.sender.toLowerCase() === own ? folders.sent : folders.archive);
      await storeConversationMessage(query, mailbox, folderId, message);
    }
    const parties = (line) => line.split(', ').map((address) => ({ name: '', address })).filter((entry) => entry.address);
    return {
      id: threadId, mailboxId: mailbox.id, mailbox: mailbox.email, subject: mail.at(-1).subject,
      messages: mail.map((message) => ({
        id: message.provider_message_id, internetMessageId: message.message_id, subject: message.subject, receivedAt: message.received_at,
        from: message.sender ? { name: message.sender_name, address: message.sender } : null,
        to: parties(message.recipient), cc: parties(message.cc),
        bodyText: message.body_text, bodyPreview: message.body_text.slice(0, 255), hasAttachments: message.has_attachments,
      })),
      fetchedAt: new Date().toISOString(),
      // A conversation longer than one read is not run: a result from half a conversation would claim more than it knows.
      complete: link === null,
      truncationReason: link === null ? null : 'graph_page_limit',
    };
  }

  // What is stored of a conversation, in the shape the mail pages already read.
  async function storedThread(mailboxId, threadId) {
    const { rows } = await query(`SELECT ${EMAIL_FULL_COLUMNS} FROM emails e WHERE e.mailbox_id = $1 AND e.thread_id = $2 ORDER BY e.received_at ASC, e.created_at ASC`, [mailboxId, threadId]);
    const { rows: files } = await query('SELECT * FROM attachments WHERE email_id = ANY($1::uuid[])', [rows.map((row) => row.id)]);
    const byEmail = new Map();
    for (const file of files) byEmail.set(file.email_id, [...(byEmail.get(file.email_id) || []), serializeAttachment(file)]);
    return rows.map((row) => serializeEmail(row, byEmail.get(row.id) || []));
  }

  // The cards of a conversation: the one that answers each step for it as it
  // stands now, and every card ever made from it, newest first.
  async function threadState(thread) {
    const input = fingerprints(thread, { provider: '', model: '' }).input;
    const settings = {};
    const configured = {};
    for (const group of ['fast', 'campaign']) {
      try {
        const provider = await resolveMailboxProvider(query, thread.mailboxId, group);
        settings[group] = fingerprints(thread, { provider: provider.id, model: provider.model }).settings;
        configured[group] = true;
      } catch (error) {
        if (!(error instanceof AiError) || error.code !== 'AI_NOT_CONFIGURED') throw error;
        configured[group] = false;
      }
    }
    const { rows } = await query(`${CARD_SELECT} WHERE c.mailbox_id = $1 AND c.thread_id = $2 AND c.state = 'done' ORDER BY c.generated_at DESC LIMIT $3`, [thread.mailboxId, thread.id, HISTORY_LIMIT]);
    const cards = rows.map((row) => cardToApi(row, {
      matches: configured[groupOf(row.action)] && row.input_fingerprint === input && row.settings_fingerprint === settings[groupOf(row.action)],
    }));
    // The card that answers a step for the conversation as it stands is the latest
    // one made from it, whatever settings made it: the card the approvals call
    // current too, so that what is shown is what can be sent up and decided.
    const current = {};
    for (const card of cards) if (card.inputFingerprint === input && !current[card.action]) current[card.action] = card;
    return { configured, current, history: cards, complete: rows.length < HISTORY_LIMIT };
  }

  // A monthly limit, when one is named: what was spent this month plus the
  // most this call could cost must stay within it. A provider whose price is
  // not known cannot be checked, and so is not called.
  async function checkBudget(providerId, action) {
    const limit = Number(env.AI_MONTHLY_BUDGET_USD || 0);
    if (!(limit > 0)) return;
    const price = priceOf(providerId, env);
    if (!price) throw new AiError(409, 'AI_BUDGET_UNKNOWN_PRICE', '이 제공업체의 토큰 단가가 설정되지 않아 월 예산을 확인할 수 없습니다. 단가를 추가하거나 예산을 끄고 다시 실행해 주세요. 유료 호출은 하지 않았습니다.');
    // The most the call could read and write, counted at a token a byte.
    const reserve = (THREAD_INPUT_MAX_BYTES * price.input + ACTION_LIMITS[action] * price.output) / 1_000_000;
    if ((await spentThisMonth(query)) + reserve > limit) throw new AiError(409, 'AI_BUDGET_EXCEEDED', '월 예산 한도에 도달했습니다. 설정에서 예산을 확인해 주세요. 유료 호출은 하지 않았습니다.');
  }

  // `again` asks for the step on purpose with the settings in force, as after
  // they were changed: a card these settings already made becomes the latest
  // word on the step again, without a call.
  async function run({ mailboxId, threadId, action, actor, again = false }) {
    const mailbox = await mailboxOf(mailboxId);
    const thread = await loadConversation(mailbox, threadId);
    if (!thread.complete) throw new AiError(422, 'AI_INCOMPLETE_THREAD', '원문 일부만 읽혀 실행하지 않았습니다.');
    if (Buffer.byteLength(threadInput(thread)) > THREAD_INPUT_MAX_BYTES) throw new AiError(413, 'AI_INPUT_TOO_LARGE', '대화가 너무 길어 실행하지 않았습니다.');
    const provider = await resolveMailboxProvider(query, mailboxId, groupOf(action));
    const choice = { provider: provider.id, model: provider.model };
    const marks = fingerprints(thread, choice);
    const id = await stableDemoId(mailboxId, `ai-card:${threadId}:${action}:${marks.input}:${marks.settings}`);
    const running = () => new AiError(409, 'AI_STEP_RUNNING', '동일 작업이 진행 중입니다.');
    const existing = (await query('SELECT * FROM ai_cards WHERE id = $1', [id])).rows[0];
    // The same conversation, settings and step: the saved answer is the answer.
    if (existing?.state === 'done') {
      if (again) await query(`UPDATE ai_cards c SET generated_at = now(), actor_email = $2 WHERE c.id = $1 AND NOT (${CURRENT})`, [id, actor.email]);
      const [row] = (await query(`${CARD_SELECT} WHERE c.id = $1`, [id])).rows;
      return { card: cardToApi(row, { matches: true }), cached: true };
    }
    if (existing && Date.now() - new Date(existing.generated_at).getTime() < CLAIM_STALE_MS) throw running();
    // The claim is this run's: its actor and the moment it was taken. A later
    // run that takes over a stale claim has a different pair, so neither run
    // can finish or clean up the other's work.
    let claim;
    try {
      if (existing) {
        const { rows } = await query("UPDATE ai_cards SET actor_email = $2, generated_at = now(), provider = $3, configured_model = $4 WHERE id = $1 AND state = 'running' RETURNING actor_email, generated_at::text AS claimed_at", [id, actor.email, provider.id, provider.model]);
        if (!rows.length) throw running();
        claim = rows[0];
      } else {
        const { rows } = await query(
          `INSERT INTO ai_cards (id, mailbox_id, thread_id, action, input_fingerprint, settings_fingerprint, actor_email, provider, configured_model)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING actor_email, generated_at::text AS claimed_at`,
          [id, mailboxId, threadId, action, marks.input, marks.settings, actor.email, provider.id, provider.model],
        );
        claim = rows[0];
      }
    } catch (error) {
      // Two asks at once for the same step: the first one is doing it.
      if (error.code === '23505') throw running();
      throw error;
    }

    const usageOf = (fields) => recordAiUsage(query, { provider: provider.id, mailboxId, operation: action, model: provider.model, ...fields });
    try {
      await checkBudget(provider.id, action);
      const { result, answer } = await runStep({ provider, action, thread, fetchImpl });
      const contact = thread.messages.map((message) => senderDomain(message.from?.address)).find((domain) => domain && domain !== senderDomain(mailbox.email)) || '';
      const card = await withTransaction(async (tx) => {
        const { rows } = await tx(
          `UPDATE ai_cards SET state = 'done', generated_at = now(), subject = $2, contact_domain = $3, model = $4,
             prompt_tokens = $5, completion_tokens = $6, cost_usd = $7, source_coverage = $8, is_request = $9, operation = $10,
             summary = $11, tasks = $12, result = $13
           WHERE id = $1 AND state = 'running' AND actor_email = $14 AND generated_at::text = $15 RETURNING *`,
          // The JSON columns are given as text: a list bound as a parameter would be written in PostgreSQL's own array syntax.
          [id, thread.subject, contact, answer.model, answer.usage.inputTokens, answer.usage.outputTokens, estimateCostUsd(provider.id, answer.usage, env),
            JSON.stringify({
              complete: thread.complete, includedMessages: thread.messages.length, fetchedAt: thread.fetchedAt,
              nextCursorAvailable: thread.truncationReason !== null, truncationReason: thread.truncationReason,
            }),
            action === 'check_request' ? result.isRequest : null, action === 'prepare_campaign' ? result.operation : null,
            result.summary.slice(0, 1500), JSON.stringify(result.tasks.map((task) => task.title.slice(0, 400)).slice(0, 30)), JSON.stringify(result),
            claim.actor_email, claim.claimed_at],
        );
        if (!rows.length) throw running();
        return rows[0];
      });
      await usageOf({ model: answer.model, usage: answer.usage, latencyMs: answer.latencyMs, status: 'ok' });
      // A request found in the mail gets a card among its customer's work, and a to-do made from the card goes under it.
      if (action === 'check_request' && result.isRequest) await attachRequestCard({ mailbox, thread, card, actor, category: result.category });
      const [row] = (await query(`${CARD_SELECT} WHERE c.id = $1`, [id])).rows;
      return { card: cardToApi(row, { matches: true }), cached: false };
    } catch (error) {
      await usageOf({ model: provider.model, latencyMs: 0, status: error.status === 429 ? 'blocked' : 'error', errorCode: error.code || '' });
      // A failed call leaves this run's claim, and this run's only, so that
      // trying again is possible without deleting a takeover's live claim.
      await query("DELETE FROM ai_cards WHERE id = $1 AND state = 'running' AND actor_email = $2 AND generated_at::text = $3", [id, claim.actor_email, claim.claimed_at]).catch(() => {});
      throw error;
    }
  }

  async function requestCardOf({ mailbox, thread, card, actor, category = '' }) {
    const own = senderDomain(mailbox.email);
    const customer = thread.messages.find((message) => senderDomain(message.from?.address) && senderDomain(message.from?.address) !== own);
    if (!customer) return null;
    const { rows: [email] } = await query("SELECT * FROM emails WHERE mailbox_id = $1 AND provider = 'graph' AND provider_message_id = $2", [mailbox.id, customer.id]);
    if (!email) return null;
    // The customer takes the name of its domain's first label, as cards from mail always have; the person who wrote is not the company.
    return ensureThreadRequestCard(query, { mailboxId: mailbox.id, threadId: thread.id, email, actor, category });
  }

  async function attachRequestCard({ mailbox, thread, card, actor, category }) {
    const request = await requestCardOf({ mailbox, thread, card, actor, category });
    if (!request) return;
    if (category && request.category !== category) {
      await query('UPDATE admin_tasks SET category = $2, updated_at = now() WHERE id = $1', [request.id, category]);
    }
    await recordStep(query, request.id, {
      step: 'request_checked', actor, summary: card.summary.slice(0, 500), model: card.model,
      metadata: { cardId: card.id, category, isRequest: true },
    });
  }

  const cardOf = async (cardId, mailboxId) => (await query(`${CARD_SELECT} WHERE c.id = $1 AND c.mailbox_id = $2 AND c.state = 'done'`, [cardId, mailboxId])).rows[0];

  function register(app) {
    // Opening a conversation: read whole from Microsoft, stored, with the cards made from it.
    app.get('/api/v1/mailboxes/:mailboxId/outlook/conversation', async (req, res) => {
      if (!requireAdminRole(req, res, READERS)) return;
      const threadId = String(req.query.thread || '').trim();
      if (!threadId || threadId.length > 2048) return validationError('thread is required');
      const thread = await loadConversation(await mailboxOf(req.params.mailboxId), threadId);
      const [messages, cards] = await Promise.all([storedThread(req.params.mailboxId, threadId), threadState(thread)]);
      res.json({ success: true, data: { thread: {
        id: thread.id, subject: thread.subject, fetchedAt: thread.fetchedAt, complete: thread.complete, truncationReason: thread.truncationReason,
      }, messages, cards } });
    });

    app.post('/api/v1/mailboxes/:mailboxId/ai/run', async (req, res) => {
      const actor = requireAdminRole(req, res, EDITORS);
      if (!actor) return;
      const body = assertPlainObject(req.body);
      const threadId = readString(body, 'thread', { required: true, max: 2048 });
      const action = readString(body, 'step', { required: true, max: 32 });
      if (!ACTIONS.includes(action)) validationError('step must be one of summarize, draft_reply, check_request, prepare_campaign');
      const again = body.again === true;
      const { card, cached } = await run({ mailboxId: req.params.mailboxId, threadId, action, actor, again });
      res.status(cached ? 200 : 201).json({ success: true, data: { card, cached } });
    });

    // The cards of a conversation without reading it again from Microsoft.
    app.get('/api/v1/mailboxes/:mailboxId/ai/cards', async (req, res) => {
      if (!requireAdminRole(req, res, READERS)) return;
      const threadId = String(req.query.thread || '').trim();
      if (!threadId || threadId.length > 2048) return validationError('thread is required');
      const { rows } = await query(`${CARD_SELECT} WHERE c.mailbox_id = $1 AND c.thread_id = $2 AND c.state = 'done' ORDER BY c.generated_at DESC LIMIT $3`, [req.params.mailboxId, threadId, HISTORY_LIMIT]);
      res.json({ success: true, data: { history: rows.map((row) => cardToApi(row)), complete: rows.length < HISTORY_LIMIT } });
    });

    // One card, whole, for reading it and for the approval page.
    app.get('/api/v1/mailboxes/:mailboxId/ai/cards/:cardId', async (req, res) => {
      if (!requireAdminRole(req, res, READERS)) return;
      const row = await cardOf(req.params.cardId, req.params.mailboxId);
      if (!row) return sendError(res, 404, 'Card not found');
      const mailbox = await mailboxOf(req.params.mailboxId);
      res.json({ success: true, data: { card: cardToApi(row), messages: await storedThread(mailbox.id, row.thread_id) } });
    });

    // Who has taken a request or campaign card to look after, and who has finished looking.
    app.post('/api/v1/mailboxes/:mailboxId/ai/cards/:cardId/review', async (req, res) => {
      const actor = requireAdminRole(req, res, EDITORS);
      if (!actor) return;
      const body = assertPlainObject(req.body);
      const state = readString(body, 'state', { required: true, max: 32 });
      const expected = Number(body.version ?? 0);
      if (!['in_progress', 'reviewed'].includes(state)) validationError('state must be in_progress or reviewed');
      if (!Number.isSafeInteger(expected) || expected < 0) validationError('version must be a whole number');
      const row = await cardOf(req.params.cardId, req.params.mailboxId);
      if (!row || !['check_request', 'prepare_campaign'].includes(row.action)) return sendError(res, 404, 'Card not found');
      const record = JSON.stringify({ state, owner: actor.email, version: expected + 1 });
      const changed = expected === 0
        ? (await query(
          `INSERT INTO ai_card_reviews (card_id, state, owner, version) SELECT $1, $2::text, $3::text, $4::int
           WHERE NOT EXISTS (SELECT 1 FROM ai_card_reviews WHERE card_id = $1)`, [row.id, state, actor.email, expected + 1],
        )).rowCount
        : (await query('UPDATE ai_card_reviews SET state = $3::text, owner = $4::text, version = $5::int, updated_at = now() WHERE card_id = $1 AND version = $2', [row.id, expected, state, actor.email, expected + 1])).rowCount;
      // Someone else changed it first: the list they are looking at is out of date.
      if (!changed) return res.status(409).json({ success: false, error: { code: 'REVIEW_CONFLICT', message: '기록이 없거나 다른 담당자가 먼저 변경했습니다. 목록을 다시 열어 주세요.' } });
      await audit('ai_card', row.id, `review_${state}`, actor, row.review, JSON.parse(record), query);
      const [fresh] = (await query(`${CARD_SELECT} WHERE c.id = $1`, [row.id])).rows;
      res.json({ success: true, data: cardToApi(fresh) });
    });

    // A to-do from a card becomes a task under the conversation's request card. Asked for twice, it is one task.
    app.post('/api/v1/mailboxes/:mailboxId/ai/cards/:cardId/todos', async (req, res) => {
      const actor = requireAdminRole(req, res, EDITORS);
      if (!actor) return;
      const body = assertPlainObject(req.body);
      const index = Number(body.index);
      if (!Number.isInteger(index) || index < 0) validationError('index must be a whole number');
      const row = await cardOf(req.params.cardId, req.params.mailboxId);
      if (!row) return sendError(res, 404, 'Card not found');
      const todo = row.result?.tasks?.[index];
      if (!todo) return validationError('그 할 일은 이 카드에 없습니다.');
      const mailbox = await mailboxOf(req.params.mailboxId);
      const thread = await loadConversation(mailbox, row.thread_id);
      const request = await requestCardOf({ mailbox, thread, card: row, actor, category: row.result.category || '' });
      if (!request) return res.status(409).json({ success: false, error: { code: 'NO_CUSTOMER', message: '이 대화에는 고객 발신 주소가 없어 할 일을 둘 고객을 정할 수 없습니다.' } });
      const taskId = await stableDemoId(row.id, `todo:${index}`);
      const [done] = (await query('SELECT id FROM admin_tasks WHERE id = $1', [taskId])).rows;
      if (done) return res.json({ success: true, data: { taskId, created: false } });
      const created = await withTransaction(async (tx) => {
        const { rows } = await tx(
          `INSERT INTO admin_tasks (id, client_id, title, type, status, priority, owner, due_date, mailbox_id, category, parent_task_id, issue, notes)
           VALUES ($1, $2, $3, 'task', 'new', 'normal', $4, NULLIF($5, '')::date, $6, $7, $8, $9, $10) RETURNING *`,
          [taskId, request.client_id, todo.title, todo.owner || '', String(todo.dueAt || '').slice(0, 10), mailbox.id, row.result.category || '', request.id,
            todo.evidenceMessageIds?.length ? `근거 메시지 ${todo.evidenceMessageIds.length}개` : '', `${ACTION_LABELS[row.action]} 결과에서 추가한 할 일`],
        );
        const task = taskToApi(rows[0]);
        await tx(
          `INSERT INTO admin_task_events (task_id, event_type, actor_email, actor_role, metadata) VALUES ($1, 'todo_added', $2, $3, $4)`,
          [request.id, actor.email, actor.role, JSON.stringify({ cardId: row.id, index, taskId: task.id, title: todo.title, owner: todo.owner, dueAt: todo.dueAt, evidenceMessageIds: todo.evidenceMessageIds })],
        );
        await audit('task', task.id, 'todo_added', actor, null, task, tx);
        return task;
      });
      res.status(201).json({ success: true, data: { taskId: created.id, task: created, created: true } });
    });
  }

  return { register, run, loadConversation, threadState };
}
