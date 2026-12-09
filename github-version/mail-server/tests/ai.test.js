import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import {
  AI_PROVIDERS, AiError, chatJson, classifyFailure, estimateCostUsd, listProviders, parseJsonObject, providerConfig,
  resolveProvider,
} from '../src/lib/ai.js';

// A stub that speaks the OpenAI chat completions wire format over real HTTP.
// No provider is called and no real key is read: every key below is invented.
async function startStub(respond) {
  const requests = [];
  const open = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      const sent = { url: req.url, authorization: req.headers.authorization, body: JSON.parse(body) };
      requests.push(sent);
      const reply = respond(requests.length, sent, res);
      if (reply.hang) { open.push(res); return; }
      res.writeHead(reply.status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(reply.body));
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const close = async () => {
    for (const res of open) res.end();
    await new Promise((resolve) => server.close(resolve));
  };
  return { baseUrl, requests, close };
}

const completion = (content, extra = {}) => ({
  model: 'stub-model', choices: [{ message: { content }, finish_reason: 'stop' }], usage: { prompt_tokens: 11, completion_tokens: 7 }, ...extra,
});
const providerOver = (baseUrl, extra = {}) => resolveProvider({ provider: 'openai' }, { OPENAI_BASE_URL: baseUrl, OPENAI_API_KEY: 'stub-key-only-not-real', ...extra });

test('four providers are preset; the list shows which are configured and never the key', () => {
  const providers = listProviders({ KIMI_API_KEY: 'stub-kimi-key', ZAI_BASE_URL: 'https://open.bigmodel.cn/api/paas/v4/' });
  assert.deepEqual(providers.map((provider) => provider.id), Object.keys(AI_PROVIDERS));
  assert.deepEqual(providers.map((provider) => provider.configured), [false, true, false, false]);
  assert.equal(providers.find((provider) => provider.id === 'zai').baseUrl, 'https://open.bigmodel.cn/api/paas/v4');
  for (const provider of providers) assert.equal('apiKey' in provider, false);
  assert.equal(JSON.stringify(providers).includes('stub-kimi-key'), false);
});

test('a provider id is looked up among the presets only', () => {
  for (const id of ['constructor', '__proto__', 'toString', 'nope', '']) assert.equal(providerConfig(id, {}), null);
  assert.throws(() => resolveProvider({ provider: 'constructor' }, {}), (error) => error instanceof AiError && error.code === 'AI_PROVIDER_UNKNOWN');
});

test('a missing key names the variable to add; an empty model takes the preset default', () => {
  assert.throws(
    () => resolveProvider({ provider: 'deepseek' }, {}),
    (error) => error instanceof AiError && error.status === 503 && error.code === 'AI_NOT_CONFIGURED' && error.message.includes('DEEPSEEK_API_KEY'),
  );
  const resolved = resolveProvider({ provider: 'deepseek', model: '  ' }, { DEEPSEEK_API_KEY: 'k', DEEPSEEK_MODEL: 'deepseek-v4-pro' });
  assert.equal(resolved.model, 'deepseek-v4-pro');
  assert.equal(resolveProvider({ provider: 'deepseek' }, { DEEPSEEK_API_KEY: 'k' }).model, AI_PROVIDERS.deepseek.model);
  assert.throws(() => resolveProvider({ provider: 'deepseek', model: 'two words' }, { DEEPSEEK_API_KEY: 'k' }),
    (error) => error.code === 'AI_MODEL_INVALID');
});

test('a JSON object is read from plain text, a code fence, or surrounding prose; anything else is no answer', () => {
  assert.deepEqual(parseJsonObject('{"a":1}'), { a: 1 });
  assert.deepEqual(parseJsonObject('```json\n{"a":{"b":[1,2]}}\n```'), { a: { b: [1, 2] } });
  assert.deepEqual(parseJsonObject('Here it is: {"a":"}" } hope it helps'), { a: '}' });
  for (const text of ['', 'not json', '[1,2]', '"text"', '```json\n[1]\n```', null, '{broken}']) assert.equal(parseJsonObject(text), null);
});

test('a provider failure becomes one state the interface can name', () => {
  const cases = [
    [401, undefined, 'AI_KEY_INVALID'], [402, undefined, 'AI_BALANCE'], [403, undefined, 'AI_FORBIDDEN'],
    [404, { error: { code: 'model_not_found', message: 'The model does not exist' } }, 'AI_MODEL_INVALID'],
    [429, { error: { message: 'rate limited' } }, 'AI_RATE_LIMITED'],
    [400, { error: { message: 'Invalid model passed' } }, 'AI_MODEL_INVALID'],
    [400, { error: { message: 'messages too long' } }, 'AI_BAD_REQUEST'],
    [500, { error: { message: 'upstream down' } }, 'AI_UPSTREAM_ERROR'],
    [503, undefined, 'AI_UPSTREAM_ERROR'],
  ];
  for (const [status, body, code] of cases) assert.equal(classifyFailure(status, body)[0], code, `${status} ${JSON.stringify(body)}`);
});

test('one question returns the parsed object with the usage the provider reported', async () => {
  const stub = await startStub(() => ({ status: 200, body: completion('```json\n{"summary":"ok"}\n```') }));
  try {
    const answer = await chatJson({ provider: providerOver(stub.baseUrl), system: 'You classify mail.', prompt: 'Classify this.' });
    assert.deepEqual(answer.json, { summary: 'ok' });
    assert.equal(answer.model, 'stub-model');
    assert.deepEqual(answer.usage, { inputTokens: 11, outputTokens: 7 });
    assert.equal(answer.attempts, 1);
    const sent = stub.requests[0];
    assert.equal(sent.url, '/chat/completions');
    assert.equal(sent.authorization, 'Bearer stub-key-only-not-real');
    assert.equal(sent.body.model, AI_PROVIDERS.openai.model);
    assert.match(sent.body.messages[0].content, /^You classify mail\.\n/);
    assert.equal(sent.body.messages[1].content, 'Classify this.');
  } finally { await stub.close(); }
});

test('a reply that is not JSON gets one stricter attempt, then a named failure', async () => {
  const strict = await startStub((count) => ({ status: 200, body: completion(count === 1 ? 'Sure! The summary is great.' : '{"summary":"second"}') }));
  try {
    const answer = await chatJson({ provider: providerOver(strict.baseUrl), system: 'You classify mail.', prompt: 'Classify this.' });
    assert.equal(answer.attempts, 2);
    assert.match(strict.requests[1].body.messages[0].content, /not a valid JSON object/);
    assert.equal(answer.latencyMs >= 0, true);
  } finally { await strict.close(); }

  const twice = await startStub(() => ({ status: 200, body: completion('prose only') }));
  try {
    await assert.rejects(
      chatJson({ provider: providerOver(twice.baseUrl), system: 's', prompt: 'p' }),
      (error) => error instanceof AiError && error.code === 'AI_BAD_RESPONSE' && error.status === 502,
    );
    assert.equal(twice.requests.length, 2);
  } finally { await twice.close(); }
});

test('a provider error reaches the caller by name, without the provider\'s own words', async () => {
  // The provider echoes the rejected key, as OpenAI does. The log must not keep it.
  const keyRejected = await startStub(() => ({ status: 401, body: { error: { message: 'Incorrect API key provided: stub-key-only-not-real', code: 'invalid_api_key' } } }));
  try {
    await assert.rejects(chatJson({ provider: providerOver(keyRejected.baseUrl), system: 's', prompt: 'p' }), (error) => {
      assert.ok(error instanceof AiError);
      assert.equal(error.code, 'AI_KEY_INVALID');
      assert.equal(error.status, 502);
      assert.equal(error.expose, true);
      assert.equal(error.message.includes('Incorrect API key'), false);
      assert.match(error.detail, /Incorrect API key provided: \[redacted\]/);
      return true;
    });
  } finally { await keyRejected.close(); }

  const limited = await startStub(() => ({ status: 429, body: { error: { message: 'slow down' } } }));
  try {
    await assert.rejects(chatJson({ provider: providerOver(limited.baseUrl), system: 's', prompt: 'p' }),
      (error) => error.code === 'AI_RATE_LIMITED' && error.status === 429);
  } finally { await limited.close(); }
});

test('a truncated reply, a slow provider and an unreachable provider are told apart', async () => {
  const truncated = await startStub(() => ({ status: 200, body: completion('{"a":"永不', { choices: [{ message: { content: '{"a":"永不' }, finish_reason: 'length' }] }) }));
  try {
    await assert.rejects(chatJson({ provider: providerOver(truncated.baseUrl), system: 's', prompt: 'p' }), (error) => error.code === 'AI_TRUNCATED');
    assert.equal(truncated.requests.length, 1, 'a truncated reply is not retried with the same limit');
  } finally { await truncated.close(); }

  const silent = await startStub(() => ({ hang: true }));
  try {
    await assert.rejects(
      chatJson({ provider: providerOver(silent.baseUrl), system: 's', prompt: 'p', timeoutMs: 300 }),
      (error) => error.code === 'AI_TIMEOUT' && error.status === 504,
    );
  } finally { await silent.close(); }

  await assert.rejects(
    chatJson({ provider: providerOver('http://127.0.0.1:9'), system: 's', prompt: 'p', timeoutMs: 2000 }),
    (error) => error.code === 'AI_UNREACHABLE',
  );
});

test('cost is reported only when a price is configured', () => {
  assert.equal(estimateCostUsd('openai', { inputTokens: 1_000_000, outputTokens: 1_000_000 }, {}), 0);
  assert.equal(estimateCostUsd('openai', { inputTokens: 500_000, outputTokens: 100_000 },
    { AI_PRICE_OPENAI_INPUT_PER_1M: '0.2', AI_PRICE_OPENAI_OUTPUT_PER_1M: '1' }), 0.2);
  assert.equal(estimateCostUsd('openai', { inputTokens: 10, outputTokens: 10 }, { AI_PRICE_OPENAI_INPUT_PER_1M: '0.2' }), 0);
});
