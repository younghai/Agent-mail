import { requireAdminRole } from '../lib/admin-auth.js';
import { AiError, chatJson, estimateCostUsd, listProviders, priceOf, providerConfig, resolveProvider, spentThisMonth } from '../lib/ai.js';
import { assertPlainObject, readString, validationError } from '../lib/http.js';

// One row per call in the table the Operations page already charts. A row that
// cannot be written must not fail the work it describes.
export async function recordAiUsage(query, { provider, mailboxId, operation, model, usage, latencyMs, status, errorCode = '' }) {
  try {
    await query(
      `INSERT INTO admin_agent_usage_events (agent_id, operation, model, input_tokens, output_tokens, cost_usd, latency_ms, status, error_code)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NULLIF($9, ''))`,
      [mailboxId, operation, model || '', usage?.inputTokens || 0, usage?.outputTokens || 0,
        estimateCostUsd(provider, usage), latencyMs, status, errorCode],
    );
  } catch (error) {
    console.error('AI usage recording failed:', error.message);
  }
}

// Two choices for a mailbox: the model that summarizes, writes replies and
// checks requests, and the model that prepares a campaign.
export const STEP_GROUPS = { fast: ['summarize', 'draft_reply', 'check_request'], campaign: ['prepare_campaign'] };
const COLUMNS = { fast: ['ai_provider', 'ai_model'], campaign: ['ai_campaign_provider', 'ai_campaign_model'] };
const groupOf = (body) => {
  const group = readString(body, 'group', { defaultValue: 'fast', max: 32 });
  if (!Object.hasOwn(STEP_GROUPS, group)) validationError('group must be fast or campaign');
  return group;
};

// The mailbox's own choice, when that provider has a key. Never another
// provider in its place: mail goes only where it was chosen to go.
export function effectiveChoice(row, env = process.env, group = 'fast') {
  const [providerColumn, modelColumn] = COLUMNS[group];
  const own = providerConfig(row[providerColumn] || 'openai', env);
  return own?.apiKey ? { provider: own.id, model: row[modelColumn] || '' } : null;
}

export function notConfiguredError(providerId = '') {
  const own = listProviders({}).find((provider) => provider.id === providerId);
  const where = own ? `선택한 ${own.label}의 키가 없습니다. ${own.keyEnv}를 추가하거나 설정에서 다른 제공업체를 선택해 주세요.`
    : `AI 제공업체 키가 설정되지 않았습니다. Replit Secrets에 ${listProviders({}).map((provider) => provider.keyEnv).join(', ')} 중 하나를 추가한 뒤 다시 시도해 주세요.`;
  return new AiError(503, 'AI_NOT_CONFIGURED', where);
}

// Resolves what a call for this mailbox and step would use. Throws the named
// error when the chosen provider has no key, so the caller shows the variable to add.
export async function resolveMailboxProvider(query, mailboxId, group = 'fast') {
  const { rows } = await query('SELECT ai_provider, ai_model, ai_campaign_provider, ai_campaign_model FROM mailboxes WHERE id = $1', [mailboxId]);
  const row = rows[0] || {};
  const choice = effectiveChoice(row, process.env, group);
  if (!choice) throw notConfiguredError(row[COLUMNS[group][0]] || 'openai');
  return resolveProvider(choice);
}

export function registerAiRoutes(app, { query }) {
  // The monthly limit, when one is named: what it is, what was spent of it, and
  // whether the models in use have prices to count with. The limit itself is a
  // deployment secret; the page only shows it.
  async function budgetState(row) {
    const limitUsd = Number(process.env.AI_MONTHLY_BUDGET_USD || 0);
    const effective = { fast: effectiveChoice(row, process.env, 'fast'), campaign: effectiveChoice(row, process.env, 'campaign') };
    return {
      limitUsd: limitUsd > 0 ? limitUsd : null, spentUsd: await spentThisMonth(query),
      priced: Object.fromEntries(Object.entries(effective).map(([group, choice]) => [group, choice ? Boolean(priceOf(choice.provider, process.env)) : false])),
    };
  }

  // Which providers exist, which have a key, which one this mailbox chose for
  // each kind of step, and which one a call would use.
  app.get('/api/v1/mailboxes/:mailboxId/ai', async (req, res) => {
    const { rows } = await query('SELECT ai_provider, ai_model, ai_campaign_provider, ai_campaign_model FROM mailboxes WHERE id = $1', [req.params.mailboxId]);
    const row = rows[0] || {};
    const chosen = (group) => {
      const [providerColumn, modelColumn] = COLUMNS[group];
      return providerConfig(row[providerColumn]) ? { provider: row[providerColumn], model: row[modelColumn] || '' } : null;
    };
    res.json({ success: true, data: {
      providers: listProviders(),
      selected: { fast: chosen('fast'), campaign: chosen('campaign') },
      effective: { fast: effectiveChoice(row, process.env, 'fast'), campaign: effectiveChoice(row, process.env, 'campaign') },
      budget: await budgetState(row),
    } });
  });

  app.put('/api/v1/mailboxes/:mailboxId/ai', async (req, res) => {
    const actor = requireAdminRole(req, res, ['admin', 'manager']);
    if (!actor) return;
    const body = assertPlainObject(req.body);
    const group = groupOf(body);
    const provider = readString(body, 'provider', { required: true, max: 32 });
    const model = readString(body, 'model', { max: 120 });
    if (!providerConfig(provider)) validationError('provider must be one of the AI providers');
    if (/\s/.test(model)) validationError('모델 이름에 공백을 넣을 수 없습니다.');
    const [providerColumn, modelColumn] = COLUMNS[group];
    await query(`UPDATE mailboxes SET ${providerColumn} = $1, ${modelColumn} = NULLIF($2, ''), updated_at = now() WHERE id = $3`, [provider, model, req.params.mailboxId]);
    res.json({ success: true, data: { group, provider, model } });
  });

  // One real call with the selection in force, or with the provider named in
  // the body, so that a key and a model name can be confirmed before selecting.
  app.post('/api/v1/mailboxes/:mailboxId/ai/check', async (req, res) => {
    const actor = requireAdminRole(req, res, ['admin', 'manager']);
    if (!actor) return;
    const body = assertPlainObject(req.body);
    const askedProvider = readString(body, 'provider', { max: 32 });
    const askedModel = readString(body, 'model', { max: 120 });
    let provider;
    if (askedProvider) {
      provider = resolveProvider({ provider: askedProvider, model: askedModel });
    } else {
      const choice = effectiveChoice((await query('SELECT ai_provider, ai_model, ai_campaign_provider, ai_campaign_model FROM mailboxes WHERE id = $1', [req.params.mailboxId])).rows[0] || {}, process.env, groupOf(body));
      if (!choice) throw notConfiguredError(askedProvider || (await query('SELECT ai_provider, ai_campaign_provider FROM mailboxes WHERE id = $1', [req.params.mailboxId])).rows[0]?.[COLUMNS[groupOf(body)][0]] || 'openai');
      provider = resolveProvider(choice);
    }
    const usageOf = (fields) => recordAiUsage(query, { provider: provider.id, mailboxId: req.params.mailboxId, operation: 'check', ...fields });
    let answer;
    try {
      answer = await chatJson({
        provider,
        system: 'You confirm that a connection works.',
        prompt: 'Return the object {"ok": true}.',
        maxTokens: 40,
        temperature: 0,
      });
    } catch (error) {
      if (!(error instanceof AiError)) throw error;
      await usageOf({ model: provider.model, latencyMs: 0, status: error.status === 429 ? 'blocked' : 'error', errorCode: error.code });
      throw error;
    }
    await usageOf({ model: answer.model, usage: answer.usage, latencyMs: answer.latencyMs, status: 'ok' });
    res.json({ success: true, data: { ok: true, provider: provider.id, model: answer.model, latencyMs: answer.latencyMs, usage: answer.usage } });
  });
}
