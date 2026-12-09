import test from 'node:test';
import assert from 'node:assert/strict';
import { ATTACHMENT_MAX_BYTES, CONVERSATION_SELECT, INDEX_SELECT, createGraphClient, graphConfig, graphStatus, mapMessage } from '../src/lib/graph.js';
import { graphMessage, startGraphStub } from './e2e/stubs.js';

// Every secret below is invented. No tenant is ever called.
const ready = { GRAPH_TENANT_ID: 'stub-tenant', GRAPH_CLIENT_ID: 'stub-client', GRAPH_CLIENT_SECRET: 'stub-graph-secret-only-not-real' };
const USER = 'insider@bizmatrixx.com';
const rejected = async (run) => {
  try { await run(); return null; } catch (error) { return error; }
};
const queryOf = (sent) => new URL(sent.url, 'http://stub.local').searchParams;

test('the configuration is told apart as absent, incomplete, wrong and ready', () => {
  assert.deepEqual(graphConfig({}), { state: 'not_configured' });
  assert.deepEqual(graphConfig({ GRAPH_TENANT_ID: 't', GRAPH_CLIENT_SECRET: 's' }), { state: 'incomplete', missing: ['GRAPH_CLIENT_ID'] });
  // A number outside what Microsoft accepts is refused by name, not quietly replaced.
  assert.deepEqual(graphConfig({ ...ready, GRAPH_PAGE_SIZE: '5000' }), { state: 'invalid', invalid: 'GRAPH_PAGE_SIZE', allowed: '1~100' });
  assert.equal(graphConfig({ ...ready, GRAPH_MAX_PAGES: 'x' }).state, 'invalid');
  const config = graphConfig(ready);
  assert.deepEqual([config.state, config.bootstrapDays, config.maxPages, config.pageSize, config.timeoutMs], ['ready', 7, 4, 50, 30_000]);
  const bounded = graphConfig({ ...ready, GRAPH_BOOTSTRAP_DAYS: '30', GRAPH_MAX_PAGES: '10', GRAPH_PAGE_SIZE: '100', GRAPH_BASE_URL: 'https://graph.microsoft.us/v1.0/' });
  assert.deepEqual([bounded.bootstrapDays, bounded.maxPages, bounded.pageSize, bounded.graphBaseUrl], [30, 10, 100, 'https://graph.microsoft.us/v1.0']);
  // What the browser learns says what is wrong, and no value.
  const status = graphStatus({ ...ready, GRAPH_PAGE_SIZE: '5000' });
  assert.deepEqual(status, { state: 'invalid', missing: [], invalid: 'GRAPH_PAGE_SIZE', bootstrapDays: null });
  assert.equal(JSON.stringify(graphStatus(ready)).includes('stub-'), false);
});

test('a Graph message becomes what the inbox stores, with a preview in place of the body until the conversation is read', () => {
  const long = '줄'.repeat(3000);
  const listed = mapMessage(graphMessage({ id: 'AAMk1', conversationId: 'AAQkconv', internetMessageId: '<m1@lg.com>', subject: '팝업 요청', from: 'kim@lg.com', name: '김현주', receivedDateTime: '2026-12-01T09:00:00Z', text: long, bodyPreview: long, ccRecipients: [{ emailAddress: { address: 'team@lg.com' } }], isRead: true, hasAttachments: true }));
  assert.deepEqual([listed.provider, listed.provider_message_id, listed.message_id, listed.thread_id, listed.subject, listed.sender, listed.sender_name, listed.recipient, listed.cc, listed.received_at, listed.is_read, listed.has_attachments],
    ['graph', 'AAMk1', '<m1@lg.com>', 'AAQkconv', '팝업 요청', 'kim@lg.com', '김현주', USER, 'team@lg.com', '2026-12-01T09:00:00Z', true, true]);
  assert.deepEqual([listed.body_text.length, listed.body_html], [2000, '']);

  const text = mapMessage(graphMessage({ id: 'AAMk2', from: 'a@b.co', receivedDateTime: '2026-12-01T10:00:00Z', text: '안녕하세요.\n팝업 캠페인을 요청드립니다.' }), { body: true });
  assert.deepEqual([text.body_text, text.body_html], ['안녕하세요.\n팝업 캠페인을 요청드립니다.', '<div style="white-space:pre-wrap">안녕하세요.\n팝업 캠페인을 요청드립니다.</div>']);
  const html = mapMessage({ id: 'AAMk3', toRecipients: [{ emailAddress: { address: 'x@y.z' } }, { emailAddress: {} }], receivedDateTime: '2026-12-01T11:00:00Z', body: { contentType: 'HTML', content: '<p>첫째 <b>둘째</b></p><p>셋째</p>' } }, { body: true });
  assert.deepEqual([html.recipient, html.body_text, html.body_html], ['x@y.z', '첫째 둘째\n\n셋째', '<p>첫째 <b>둘째</b></p><p>셋째</p>']);
  // Graph lists bodies as HTML unless it says otherwise.
  const unmarked = mapMessage({ body: { content: '<p>안녕<b>하세요</b></p>' } }, { body: true });
  assert.deepEqual([unmarked.body_text, unmarked.body_html], ['안녕하세요', '<p>안녕<b>하세요</b></p>']);
  const empty = mapMessage({});
  assert.deepEqual([empty.provider_message_id, empty.sender, empty.body_text, empty.body_html, empty.received_at, empty.thread_id], ['', '', '', '', null, null]);
});

test('the Inbox is read by its changes: a first read in pages from a moment on, then a place to ask next time', async () => {
  const messages = ['3', '2', '1'].map((id) => graphMessage({ id, subject: `메일 ${id}`, from: 'kim@lg.com', receivedDateTime: `2026-12-0${id}T09:00:00Z`, text: `본문 ${id}` }));
  const graph = await startGraphStub({ messages, pageSize: 2 });
  try {
    const config = { ...graphConfig({ ...ready, GRAPH_LOGIN_BASE_URL: graph.baseUrl, GRAPH_BASE_URL: `${graph.baseUrl}/v1.0` }), clientSecret: 'stub-graph-secret-only-not-real' };
    const client = createGraphClient(config);
    let link = client.initialDeltaLink(USER, new Date('2026-11-01T00:00:00Z'));
    const first = new URL(link);
    assert.equal(first.pathname, '/v1.0/users/insider%40bizmatrixx.com/mailFolders/inbox/messages/delta');
    assert.deepEqual([first.searchParams.get('$filter'), first.searchParams.get('$orderby'), first.searchParams.get('$top'), first.searchParams.get('$select')],
      ['receivedDateTime ge 2026-11-01T00:00:00.000Z', 'receivedDateTime desc', '50', INDEX_SELECT]);

    const page1 = await client.deltaPage(link);
    assert.deepEqual([page1.items.map((item) => item.message.provider_message_id), page1.items[0].removed, page1.items[0].message.body_text], [['3', '2'], null, '본문 3'], 'the index carries a preview, not the body');
    assert.equal(page1.deltaLink, null);
    assert.match(page1.nextLink, /skiptoken=rest/, 'the next page is where Microsoft said it is');
    const page2 = await client.deltaPage(page1.nextLink);
    assert.deepEqual([page2.items.map((item) => item.message.provider_message_id), page2.nextLink], [['1'], null]);
    assert.match(page2.deltaLink, /deltatoken=round-done$/, 'the end of a round is where the next one starts');

    const token = graph.requests[0];
    assert.deepEqual([token.method, token.url, token.form], ['POST', '/stub-tenant/oauth2/v2.0/token', {
      client_id: 'stub-client', client_secret: 'stub-graph-secret-only-not-real', scope: 'https://graph.microsoft.com/.default', grant_type: 'client_credentials',
    }]);
    assert.equal(graph.requests[1].headers.authorization, 'Bearer stub-graph-token');
    assert.equal(graph.requests.filter((sent) => sent.method === 'POST').length, 1, 'one token serves every page');

    // A link that leads anywhere but this account's folder is not followed. One given to be
    // read is the place kept from the last read: it is a forgotten place, never a bad answer.
    const asked = graph.requests.length;
    for (const bad of ['https://elsewhere.example/v1.0/users/x/messages/delta', `${graph.baseUrl}/somewhere-else/delta`, `${graph.baseUrl}/v1.0#frag`]) {
      const error = await rejected(() => client.deltaPage(bad));
      assert.deepEqual([error.code, error.status], ['GRAPH_CURSOR_EXPIRED', 409], bad);
    }
    assert.equal(graph.requests.length, asked, 'none of them is asked for');
    // A link that comes back in an answer and leads anywhere but there is a bad answer.
    graph.failWith(200, { value: [], '@odata.nextLink': 'https://elsewhere.example/v1.0/users/x/messages/delta' });
    assert.equal((await rejected(() => client.deltaPage(link))).code, 'GRAPH_BAD_RESPONSE');
    graph.clear();
    // An answer with neither kind of link, or with both, is not understood as a place to continue.
    graph.failWith(200, { value: [] });
    assert.equal((await rejected(() => client.deltaPage(link))).code, 'GRAPH_BAD_RESPONSE');
    graph.clear();
  } finally { await graph.close(); }
});

test('the conversation of one thread is read whole, oldest first once sorted, and only from that thread', async () => {
  const thread = [
    graphMessage({ id: 'in1', conversationId: 'AAQk', subject: '팝업 요청', from: 'kim@lg.com', name: '김현주', receivedDateTime: '2026-12-01T09:00:00Z', text: '팝업을 요청드립니다.', hasAttachments: true }),
    graphMessage({ id: 'out1', conversationId: 'AAQk', subject: 'RE: 팝업 요청', from: USER, to: 'kim@lg.com', receivedDateTime: '2026-12-01T10:00:00Z', text: '확인했습니다.', folder: 'sent' }),
    graphMessage({ id: 'in2', conversationId: 'AAQk', subject: 'RE: 팝업 요청', from: 'kim@lg.com', name: '김현주', receivedDateTime: '2026-12-02T09:00:00Z', text: '기간을 12월 10일로 바꿔 주세요.' }),
    graphMessage({ id: 'other', conversationId: "AAQk'2", subject: '다른 대화', from: 'lee@samsung.com', receivedDateTime: '2026-12-02T10:00:00Z', text: 'x' }),
  ];
  const graph = await startGraphStub({ messages: thread, conversationPageSize: 2 });
  try {
    const client = createGraphClient({ ...graphConfig({ ...ready, GRAPH_LOGIN_BASE_URL: graph.baseUrl, GRAPH_BASE_URL: `${graph.baseUrl}/v1.0` }), clientSecret: 'stub-graph-secret-only-not-real' });
    const first = await client.conversationPage(USER, "AAQk'2");
    const url = queryOf(graph.requests.at(-1));
    assert.equal(url.get('$filter'), "conversationId eq 'AAQk''2'", 'a quote in the id cannot end the comparison');
    assert.equal(url.get('$select'), CONVERSATION_SELECT);
    assert.equal(graph.requests.at(-1).headers.prefer, 'outlook.body-content-type=text');
    assert.deepEqual([first.messages.map((message) => message.provider_message_id), first.nextLink !== null], [['other'], false]);

    const second = await client.conversationPage(USER, 'AAQk');
    const third = await client.conversationPage(USER, 'AAQk', second.nextLink);
    const all = [...second.messages, ...third.messages].sort((left, right) => (left.received_at < right.received_at ? -1 : 1));
    assert.deepEqual(all.map((message) => [message.provider_message_id, message.thread_id, message.body_text, message.has_attachments]),
      [['in1', 'AAQk', '팝업을 요청드립니다.', true], ['out1', 'AAQk', '확인했습니다.', false], ['in2', 'AAQk', '기간을 12월 10일로 바꿔 주세요.', false]]);
    assert.equal((await rejected(() => client.conversationPage(USER, ''))).code, 'VALIDATION_ERROR');
  } finally { await graph.close(); }
});

test('attachments are listed on request only, and a file is fetched whole within its limit', async () => {
  const graph = await startGraphStub({ messages: [graphMessage({ id: 'in1', from: 'kim@lg.com', receivedDateTime: '2026-12-01T09:00:00Z', text: 'x' })] });
  try {
    const client = createGraphClient({ ...graphConfig({ ...ready, GRAPH_LOGIN_BASE_URL: graph.baseUrl, GRAPH_BASE_URL: `${graph.baseUrl}/v1.0` }), clientSecret: 'stub-graph-secret-only-not-real' });
    graph.attach('in1', [
      { id: 'f1', name: '소재.png', contentType: 'image/png', size: 5, isInline: false, '@odata.type': '#microsoft.graph.fileAttachment' },
      { id: 'i1', name: 'logo.png', contentType: 'image/png', size: 3, isInline: true, '@odata.type': '#microsoft.graph.itemAttachment' },
    ], { f1: Buffer.from('bytes'), i1: Buffer.from('logo') });
    const listed = await client.attachments(USER, 'in1');
    assert.deepEqual(listed, { conversationId: 'conv-in1', attachments: [
      { id: 'f1', name: '소재.png', contentType: 'image/png', size: 5, isInline: false, isFile: true },
      { id: 'i1', name: 'logo.png', contentType: 'image/png', size: 3, isInline: true, isFile: false },
    ] });
    assert.deepEqual((await client.attachmentContent(USER, 'in1', 'f1')).toString(), 'bytes');
    const before = graph.requests.length;
    const tooLarge = await rejected(() => client.attachmentContent(USER, 'in1', 'f1', ATTACHMENT_MAX_BYTES + 1));
    assert.deepEqual([tooLarge.code, tooLarge.status, graph.requests.length], ['GRAPH_ATTACHMENT_TOO_LARGE', 413, before], 'a file Microsoft called too large is never started');
    assert.equal((await rejected(() => client.attachmentContent(USER, 'in1', 'nope'))).code, 'GRAPH_USER_NOT_FOUND');
  } finally { await graph.close(); }
});

test('a read that is refused is named without keeping the secret, an expired place is said, and silence is a timeout', async () => {
  const graph = await startGraphStub({ messages: [] });
  const config = () => ({ ...graphConfig({ ...ready, GRAPH_LOGIN_BASE_URL: graph.baseUrl, GRAPH_BASE_URL: `${graph.baseUrl}/v1.0` }), clientSecret: 'stub-graph-secret-only-not-real' });
  const start = (client) => client.deltaPage(client.initialDeltaLink(USER, new Date('2026-11-01T00:00:00Z')));
  try {
    graph.tokenAnswers(400, { error: 'invalid_client', error_description: 'AADSTS7000215: Invalid client secret provided. Value: stub-graph-secret-only-not-real' });
    const secret = await rejected(() => start(createGraphClient(config())));
    assert.deepEqual([secret.code, secret.status, secret.expose], ['GRAPH_AUTH_FAILED', 502, true]);
    assert.equal(secret.message.includes('AADSTS'), false);
    assert.match(secret.detail, /Value: \[redacted\]/);
    graph.clear();

    const cases = [
      [403, { error: { code: 'ErrorAccessDenied', message: 'Access is denied.' } }, 'GRAPH_FORBIDDEN'],
      [404, { error: { code: 'ErrorItemNotFound', message: 'The specified object was not found' } }, 'GRAPH_USER_NOT_FOUND'],
      [429, { error: { message: 'TooManyRequests' } }, 'GRAPH_RATE_LIMITED'],
      [503, { error: { message: 'maintenance' } }, 'GRAPH_UPSTREAM_ERROR'],
      [410, { error: { code: 'syncStateNotFound', message: 'The sync state generation has expired' } }, 'GRAPH_CURSOR_EXPIRED'],
    ];
    for (const [status, body, code] of cases) {
      graph.failWith(status, body);
      const error = await rejected(() => start(createGraphClient(config())));
      assert.deepEqual([error.code, error.status], [code, status === 429 ? 429 : code === 'GRAPH_CURSOR_EXPIRED' ? 409 : 502], JSON.stringify(body));
    }
    assert.match((await rejected(() => start(createGraphClient(config())))).message, /다시 시작/);
  } finally { await graph.close(); }

  // Nothing answers at the address any more: on the token step, and on the
  // folder step when only the login still answers.
  const closed = await startGraphStub({ messages: [] });
  const gone = closed.baseUrl;
  await closed.close();
  const open = await startGraphStub({ messages: [] });
  const stalled = await startGraphStub({ messages: [] });
  try {
    const at = (login, folder) => ({ ...graphConfig({ ...ready, GRAPH_LOGIN_BASE_URL: login, GRAPH_BASE_URL: `${folder}/v1.0` }), clientSecret: 'stub-graph-secret-only-not-real' });
    assert.equal((await rejected(() => start(createGraphClient(at(gone, gone))))).code, 'GRAPH_UNREACHABLE');
    assert.equal((await rejected(() => start(createGraphClient(at(open.baseUrl, gone))))).code, 'GRAPH_UNREACHABLE');

    // A service that takes the request and never answers is a timeout, not a failure of the credentials.
    stalled.hang();
    const quick = (folder) => createGraphClient(at(stalled.baseUrl, folder), { timeoutMs: 40 });
    for (const client of [quick(gone), quick(stalled.baseUrl)]) {
      const error = await rejected(() => start(client));
      assert.deepEqual([error.code, error.status], ['GRAPH_TIMEOUT', 504]);
    }
  } finally { await open.close(); await stalled.close(); }
});
