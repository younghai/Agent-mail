// One saved result of a step, as the pages describe it: whether it can be sent
// up for approval, and whether it is still the latest word on its step.
import { ACTION_LABELS } from './request-pipeline.js';

// A card can be sent up for approval when it is a request that was found in
// the mail, or campaign review material for a new, changed or ended campaign.
export const ELIGIBLE = `((c.action = 'check_request' AND c.is_request IS TRUE)
  OR (c.action = 'prepare_campaign' AND c.operation IN ('new', 'update', 'terminate')))`;

// A card is current while no later card exists for the same conversation that
// answers the same step, or that was made from a different conversation.
export const CURRENT = `NOT EXISTS (
  SELECT 1 FROM ai_cards newer
  WHERE newer.mailbox_id = c.mailbox_id AND newer.thread_id = c.thread_id AND newer.state = 'done'
    AND (newer.action = c.action OR newer.input_fingerprint <> c.input_fingerprint)
    AND (newer.generated_at > c.generated_at OR (newer.generated_at = c.generated_at AND newer.id > c.id)))`;

// Everything a list needs about cards: each with its review, its approval and
// whether it is current. A list that starts from the approvals names the same
// columns over its own joins.
// `email_id` is the conversation's latest stored message: the page opens a card's conversation through it.
export const CARD_COLUMNS = `c.*, row_to_json(r) AS review, row_to_json(a) AS approval, (${CURRENT}) AS current,
  (SELECT e.id FROM emails e WHERE e.mailbox_id = c.mailbox_id AND e.thread_id = c.thread_id ORDER BY e.received_at DESC, e.created_at DESC LIMIT 1) AS email_id`;
export const CARD_FROM = `FROM ai_cards c
  LEFT JOIN ai_card_reviews r ON r.card_id = c.id
  LEFT JOIN ai_card_approvals a ON a.card_id = c.id`;
export const CARD_SELECT = `SELECT ${CARD_COLUMNS} ${CARD_FROM}`;

export function isEligible(row) {
  return (row.action === 'check_request' && row.is_request === true)
    || (row.action === 'prepare_campaign' && ['new', 'update', 'terminate'].includes(row.operation));
}

export function cardToApi(row, { matches = false } = {}) {
  const stored = row.approval || null;
  // The approval and the review as the pages name them.
  const approval = stored ? {
    status: stored.status, submittedBy: stored.submitted_by, submittedEmail: stored.submitted_email, submittedAt: stored.submitted_at,
    decidedBy: stored.decided_by, decidedEmail: stored.decided_email, decidedAt: stored.decided_at, reason: stored.reason,
  } : null;
  const review = row.review ? { state: row.review.state, owner: row.review.owner, version: row.review.version, updatedAt: row.review.updated_at } : null;
  const current = Boolean(row.current);
  // The original submission is kept; "superseded" is derived from it: a
  // submission still waiting, for a card a later result has replaced.
  const listedState = approval?.status === 'pending' && !current ? 'superseded' : approval?.status || null;
  return {
    id: row.id,
    threadId: row.thread_id,
    emailId: row.email_id || null,
    action: row.action,
    actionLabel: ACTION_LABELS[row.action],
    state: row.state,
    generatedAt: row.generated_at,
    actorEmail: row.actor_email,
    subject: row.subject,
    contactDomain: row.contact_domain,
    provider: row.provider,
    model: row.model,
    configuredModel: row.configured_model,
    usage: { inputTokens: row.prompt_tokens, outputTokens: row.completion_tokens },
    costUsd: Number(row.cost_usd || 0),
    sourceCoverage: row.source_coverage,
    isRequest: row.is_request,
    operation: row.operation,
    summary: row.summary,
    taskTitles: row.tasks || [],
    result: row.result,
    inputFingerprint: row.input_fingerprint,
    settingsFingerprint: row.settings_fingerprint,
    review,
    approval,
    listedState,
    eligible: isEligible(row),
    current,
    // Whether the card was made from the conversation and settings as they stand now.
    matches,
  };
}
