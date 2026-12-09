// Calls OpenAI-compatible chat endpoints. The four presets differ only in base
// URL, key variable and default model, so one request shape serves all of them.
// Keys are read from the environment when a call is made. They are never stored
// in the database and never returned to the browser.

export const AI_PROVIDERS = {
  openai: { label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', keyEnv: 'OPENAI_API_KEY', model: 'gpt-4o-mini' },
  kimi: { label: 'Kimi', baseUrl: 'https://api.moonshot.ai/v1', keyEnv: 'KIMI_API_KEY', model: 'kimi-k3' },
  deepseek: { label: 'DeepSeek', baseUrl: 'https://api.deepseek.com', keyEnv: 'DEEPSEEK_API_KEY', model: 'deepseek-flash' },
  zai: { label: 'Z.ai', baseUrl: 'https://api.z.ai/api/paas/v4', keyEnv: 'ZAI_API_KEY', model: 'glm-5.4' },
};

// `expose` tells the global error handler that the message was written here and
// may be shown. `detail` carries the provider's own words and stays in the log,
// with the key removed: OpenAI echoes part of a rejected key in its message.
export class AiError extends Error {
  constructor(status, code, message, { detail = '' } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.expose = true;
    this.detail = detail;
  }
}

const redact = (text, secret) => (secret ? String(text).split(secret).join('[redacted]') : String(text));

const variablePrefix = (id) => id.toUpperCase().replace(/[^A-Z0-9]/g, '_');

export function providerConfig(id, env = process.env) {
  // Object.hasOwn, not a lookup: ids such as "constructor" must not resolve.
  if (!Object.hasOwn(AI_PROVIDERS, id)) return null;
  const preset = AI_PROVIDERS[id];
  const prefix = variablePrefix(id);
  return {
    id,
    label: preset.label,
    baseUrl: String(env[`${prefix}_BASE_URL`] || preset.baseUrl).replace(/\/+$/, ''),
    apiKey: String(env[preset.keyEnv] || '').trim(),
    keyEnv: preset.keyEnv,
    defaultModel: String(env[`${prefix}_MODEL`] || preset.model),
  };
}

// The list a settings page shows. The key itself is left out.
export function listProviders(env = process.env) {
  return Object.keys(AI_PROVIDERS).map((id) => {
    const { apiKey, ...rest } = providerConfig(id, env);
    return { ...rest, configured: apiKey.length > 0 };
  });
}

// A mailbox names the provider and the model. An empty model means the preset's.
export function resolveProvider(choice, env = process.env) {
  const config = providerConfig(choice.provider, env);
  if (!config) throw new AiError(400, 'AI_PROVIDER_UNKNOWN', '알 수 없는 AI 제공업체입니다.');
  if (!config.apiKey) {
    throw new AiError(503, 'AI_NOT_CONFIGURED', `${config.label} API 키가 설정되지 않았습니다. ${config.keyEnv} 값을 추가한 뒤 다시 시도해 주세요.`);
  }
  const model = String(choice.model || '').trim() || config.defaultModel;
  if (!model || model.length > 120 || /\s/.test(model)) throw new AiError(400, 'AI_MODEL_INVALID', '모델 이름을 확인해 주세요.');
  return { ...config, model };
}

// Cost is zero unless a price per million tokens is configured for the provider,
// as AI_PRICE_<ID>_INPUT_PER_1M and AI_PRICE_<ID>_OUTPUT_PER_1M.
// What a million tokens cost for a provider, in US dollars, when the operator
// has said so. Null when they have not: a limit must then refuse, not assume free.
export function priceOf(providerId, env = process.env) {
  const prefix = `AI_PRICE_${variablePrefix(providerId)}`;
  const input = Number(env[`${prefix}_INPUT_PER_1M`]);
  const output = Number(env[`${prefix}_OUTPUT_PER_1M`]);
  return [input, output].every((price) => Number.isFinite(price) && price >= 0) ? { input, output } : null;
}

// The calendar month a usage limit is counted in, and what was spent of it so far.
export function monthStart(now = new Date()) {
  const start = new Date(now);
  start.setUTCDate(1);
  start.setUTCHours(0, 0, 0, 0);
  return start;
}

export async function spentThisMonth(query, now = new Date()) {
  const { rows: [spent] } = await query("SELECT COALESCE(SUM(cost_usd), 0)::float8 AS total FROM admin_agent_usage_events WHERE created_at >= $1 AND status <> 'blocked'", [monthStart(now)]);
  return spent.total;
}

export function estimateCostUsd(providerId, { inputTokens = 0, outputTokens = 0 } = {}, env = process.env) {
  const price = priceOf(providerId, env);
  return price ? (inputTokens * price.input + outputTokens * price.output) / 1_000_000 : 0;
}

// Models wrap JSON in a code fence or a sentence now and then. The reply is
// taken from the first opening brace to the last closing one. Anything else is
// not an object and counts as no answer.
export function parseJsonObject(text) {
  const raw = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    const value = JSON.parse(raw.slice(start, end + 1));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

// What the provider answered, as one of the states the caller can tell apart.
export function classifyFailure(status, body) {
  const upstream = body?.error;
  const upstreamCode = typeof upstream?.code === 'string' ? upstream.code : (typeof upstream?.type === 'string' ? upstream.type : '');
  const upstreamMessage = typeof upstream?.message === 'string' ? upstream.message : '';
  const mentionsModel = /model/i.test(upstreamCode) || /model/i.test(upstreamMessage);
  if (status === 401) return ['AI_KEY_INVALID', 'API 키가 거절되었습니다. 키 값을 확인해 주세요.'];
  if (status === 402) return ['AI_BALANCE', '계정 잔액이 부족합니다. 제공업체에서 충전한 뒤 다시 시도해 주세요.'];
  if (status === 403) return ['AI_FORBIDDEN', '이 키로는 해당 모델을 쓸 수 없습니다. 키의 권한을 확인해 주세요.'];
  if (status === 404 && mentionsModel) return ['AI_MODEL_INVALID', '모델 이름을 찾지 못했습니다. Settings에서 모델 이름을 확인해 주세요.'];
  if (status === 429) return ['AI_RATE_LIMITED', 'AI 사용 한도에 걸렸습니다. 잠시 후 다시 시도해 주세요.'];
  if (status === 400 && mentionsModel) return ['AI_MODEL_INVALID', '모델 이름이 거절되었습니다. Settings에서 모델 이름을 확인해 주세요.'];
  if (status === 400) return ['AI_BAD_REQUEST', 'AI 제공업체가 요청을 거절했습니다. 모델 이름을 확인해 주세요.'];
  return ['AI_UPSTREAM_ERROR', 'AI 제공업체가 오류를 돌려보냈습니다. 잠시 후 다시 시도해 주세요.'];
}

// One question, one JSON object back. A reply that is not JSON gets one more
// attempt with a stricter instruction; a second failure is reported as such.
export async function chatJson({
  provider, system, prompt, maxTokens = 2048, temperature = 0.2, fetchImpl = fetch, timeoutMs = 60_000,
}) {
  const started = Date.now();
  let stricter = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await postCompletion({ provider, system: `${system}${stricter}`, prompt, maxTokens, temperature, fetchImpl, timeoutMs });
    const json = parseJsonObject(response.content);
    if (json) {
      return {
        json,
        model: response.model || provider.model,
        usage: { inputTokens: response.inputTokens, outputTokens: response.outputTokens },
        latencyMs: Date.now() - started,
        attempts: attempt + 1,
        requestId: response.requestId,
      };
    }
    if (response.truncated) throw new AiError(502, 'AI_TRUNCATED', 'AI 응답이 잘려서 해석하지 못했습니다. 다시 시도해 주세요.');
    stricter = '\nYour previous reply was not a valid JSON object. Return the JSON object and nothing else.';
  }
  throw new AiError(502, 'AI_BAD_RESPONSE', 'AI 응답을 JSON으로 해석하지 못했습니다. 다른 모델을 고르거나 다시 시도해 주세요.');
}

async function postCompletion({ provider, system, prompt, maxTokens, temperature, fetchImpl, timeoutMs }) {
  let response;
  try {
    response = await fetchImpl(`${provider.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${provider.apiKey}` },
      body: JSON.stringify({
        model: provider.model,
        temperature,
        max_tokens: maxTokens,
        messages: [
          { role: 'system', content: `${system}\nReply with one JSON object only, without prose before or after it.` },
          { role: 'user', content: prompt },
        ],
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
      throw new AiError(504, 'AI_TIMEOUT', 'AI 응답이 시간 안에 오지 않았습니다. 다시 시도해 주세요.');
    }
    throw new AiError(502, 'AI_UNREACHABLE', 'AI 제공업체에 연결하지 못했습니다.', { detail: redact(error?.message || error, provider.apiKey).slice(0, 300) });
  }
  const text = await response.text();
  if (!response.ok) {
    let body = null;
    try { body = JSON.parse(text); } catch { /* the status alone still classifies the failure */ }
    const [code, message] = classifyFailure(response.status, body);
    throw new AiError(code === 'AI_RATE_LIMITED' ? 429 : 502, code, message, { detail: redact(text, provider.apiKey).slice(0, 300) });
  }
  let data = null;
  try { data = JSON.parse(text); } catch { /* handled below as a bad response */ }
  const choice = data?.choices?.[0];
  const content = choice?.message?.content;
  if (typeof content !== 'string' || !content.trim()) {
    throw new AiError(502, 'AI_BAD_RESPONSE', 'AI가 빈 응답을 돌려보냈습니다. 다시 시도해 주세요.', { detail: redact(text, provider.apiKey).slice(0, 300) });
  }
  const usage = data.usage || {};
  return {
    content,
    model: typeof data.model === 'string' ? data.model : '',
    requestId: typeof data.id === 'string' ? data.id.slice(0, 256) : '',
    // What the provider did not report is not zero: it is not known.
    inputTokens: Number.isFinite(usage.prompt_tokens) ? usage.prompt_tokens : null,
    outputTokens: Number.isFinite(usage.completion_tokens) ? usage.completion_tokens : null,
    truncated: choice.finish_reason === 'length',
  };
}
