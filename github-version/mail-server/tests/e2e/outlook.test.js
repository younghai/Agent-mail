// Outlook mail coming into the Inbox listing (the first row of the reference
// deployment's completion table): a message appears once, a change to it is
// brought in, a message that leaves leaves, and a forgotten reading position
// is an alert rather than a quiet "nothing new".
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { APPROVER_PASSWORD, bootProductionServer, testDatabase } from './harness.js';
import { graphMessage, startGraphStub } from './stubs.js';
import { BODY_1, T1, allMail, letterMail, requestMail } from './fixtures.js';
import { syncIntervalMs } from '../../src/routes/graph-intake.js';

const { url: DATABASE_URL, skip } = testDatabase();
let graph;
let app;
let db;
const GRAPH = {
  GRAPH_TENANT_ID: 'stub-tenant', GRAPH_CLIENT_ID: 'stub-client', GRAPH_CLIENT_SECRET: 'stub-graph-secret-only-not-real',
  GRAPH_LOGIN_BASE_URL: '', GRAPH_BASE_URL: '', GRAPH_MAX_PAGES: '1', GRAPH_PAGE_SIZE: '2',
};

before(async () => {
  if (!DATABASE_URL) return;
  graph = await startGraphStub({ pageSize: 2 });
  GRAPH.GRAPH_LOGIN_BASE_URL = graph.baseUrl;
  GRAPH.GRAPH_BASE_URL = `${graph.baseUrl}/v1.0`;
  app = await bootProductionServer(DATABASE_URL, { ...GRAPH, INBOX_APPROVER_PASSWORD: APPROVER_PASSWORD });
  db = new pg.Pool({ connectionString: DATABASE_URL, max: 1 });
});
after(async () => {
  if (app) await app.stop();
  if (graph) await graph.close();
  if (db) await db.end();
});

const rows = (text, params) => db.query(text, params).then((result) => result.rows);
const checkpoint = async (mailboxId) => (await rows('SELECT generation, desync_reason, round_completed_at IS NOT NULL AS complete FROM graph_intake_checkpoints WHERE mailbox_id = $1', [mailboxId]))[0];
const inbox = async (base) => (await app.call(`${base}/emails?folder=inbox&limit=50`)).body.data;
const sync = (call, base) => call(`${base}/outlook/sync`, { method: 'POST', body: {} });
const hex = () => randomBytes(4).toString('hex');
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

test('how often mailboxes are read is named in minutes, and is off unless it is named', () => {
  assert.deepEqual([syncIntervalMs({}), syncIntervalMs({ GRAPH_SYNC_MINUTES: '0' }), syncIntervalMs({ GRAPH_SYNC_MINUTES: 'abc' }), syncIntervalMs({ GRAPH_SYNC_MINUTES: '10' }), syncIntervalMs({ GRAPH_SYNC_MINUTES: '0.03' })],
    [null, null, null, 600_000, 1800]);
});

test('mail comes in from Outlook once, as a listing with a preview and no body; later reads bring only what changed', { skip }, async () => {
  const address = `intake-${hex()}@bizmatrixx.com`;
  const { base, id: mailboxId } = await app.createMailbox(address);
  graph.setMessages(allMail(address));

  // The status says what is configured and nothing of its values.
  const before = (await app.call(`${base}/outlook`)).body.data;
  assert.deepEqual([before.graph.state, before.graph.user, before.graph.scheduleMinutes, before.intake, before.syncing], ['ready', address, null, null, false]);
  for (const secret of ['stub-graph-secret-only-not-real', 'stub-tenant', 'stub-client']) assert.equal(JSON.stringify(before).includes(secret), false, secret);

  // Four messages are in the Inbox; a page of the stub holds two, so the first read needs two pages and the click keeps going.
  const first = (await sync(app.call, base)).body.data;
  assert.deepEqual([first.status, first.pages, first.changed, first.runs], ['completed', 2, 4, 2]);
  const reads = graph.requests.filter((sent) => sent.method === 'GET' && /\/mailFolders\/inbox\/messages\/delta/.test(sent.url));
  const start = new URL(reads[0].url, 'http://stub.local');
  assert.equal(start.pathname, `/v1.0/users/${encodeURIComponent(address)}/mailFolders/inbox/messages/delta`);
  assert.match(start.searchParams.get('$filter'), /^receivedDateTime ge /);
  assert.deepEqual([start.searchParams.get('$orderby'), start.searchParams.get('$top')], ['receivedDateTime desc', '2']);
  assert.match(reads[1].url, /skiptoken=/, 'the second page is where Microsoft said it is');
  assert.deepEqual(await checkpoint(mailboxId), { generation: 2, desync_reason: null, complete: true });

  // The listing is what Outlook's own list shows; the body is read only when the conversation is opened.
  const listing = await inbox(base);
  assert.equal(listing.totalCount, 4);
  const stored = listing.emails.find((email) => email.provider_message_id === 'in1');
  assert.deepEqual([stored.provider, stored.sender, stored.sender_name, stored.subject, stored.thread_id, stored.recipient, stored.read, stored.date, stored.attachments.length],
    ['graph', 'kim.hero@lg.com', '김현주', 'OLED evo 신모델 런칭 팝업 캠페인 요청', 'AAQk-conv-A', address, false, T1, 0]);
  assert.equal(listing.emails.some((email) => email.provider_message_id === 'out1'), false, 'a message this mailbox sent is not in the Inbox');
  assert.deepEqual((await rows("SELECT body_text, body_html FROM emails WHERE mailbox_id = $1 AND provider_message_id = 'in1'", [mailboxId]))[0],
    { body_text: BODY_1.slice(0, 255), body_html: '' });
  const status = (await app.call(`${base}/outlook`)).body.data;
  assert.deepEqual([status.intake.generation, status.intake.complete, status.intake.indexed, status.intake.desyncReason], [2, true, 4, null]);

  // Nothing changed: one round-trip that brings nothing, and no duplicate.
  const quiet = (await sync(app.call, base)).body.data;
  assert.deepEqual([quiet.status, quiet.pages, quiet.changed, quiet.intake.indexed], ['completed', 1, 0, 4]);
  const round = graph.requests.filter((sent) => sent.method === 'GET').at(-1);
  assert.match(round.url, /deltatoken=/, 'later rounds start where the last one ended');
  assert.equal(graph.requests.filter((sent) => sent.method === 'GET').length, 3, 'two pages, then one round-trip');

  // One message is read, one is deleted, one arrives.
  graph.remove('in1');
  graph.add({ ...requestMail(address)[2], isRead: true });
  graph.add(graphMessage({ id: 'sam2', conversationId: 'AAQk-conv-S', subject: 'RE: 갤럭시 사전알림 요청', from: 'park.ji@samsung.com', name: '박지은', to: address, receivedDateTime: new Date().toISOString(), text: '추가로 웹푸시도 요청드립니다.' }));
  const changed = (await sync(app.call, base)).body.data;
  assert.deepEqual([changed.status, changed.pages, changed.changed, changed.intake.indexed], ['completed', 1, 3, 4]);
  const after = (await inbox(base)).emails;
  assert.deepEqual([after.some((email) => email.provider_message_id === 'in1'), after.find((email) => email.provider_message_id === 'in2').read, after.some((email) => email.provider_message_id === 'sam2')], [false, true, true]);

  // An approver reads the state and nothing more.
  const approver = await app.asApprover();
  assert.equal((await approver(`${base}/outlook`)).status, 200);
  assert.deepEqual([(await sync(approver, base)).status, (await approver(`${base}/outlook/resync`, { method: 'POST', body: {} })).status], [403, 403]);
});

test('a place Microsoft has forgotten is an alert, never an empty Inbox; an administrator starts over and nothing indexed is lost', { skip }, async () => {
  const address = `expired-${hex()}@bizmatrixx.com`;
  const { base, id: mailboxId } = await app.createMailbox(address);
  graph.setMessages([...requestMail(address), letterMail(address)]);
  await sync(app.call, base);
  graph.add(graphMessage({ id: 'news1', conversationId: 'AAQk-conv-N', subject: '[뉴스레터] 이번 주 할인', from: 'news@letters.example', to: address, receivedDateTime: new Date().toISOString(), text: '이번 주 할인 소식입니다.' }));
  graph.failWith(410, { error: { code: 'syncStateNotFound', message: 'The sync state generation has expired because too many changes were made.' } });

  const expired = (await sync(app.call, base)).body.data;
  assert.deepEqual([expired.status, expired.reason, expired.pages], ['resync_required', 'cursor_expired', 0]);
  const status = (await app.call(`${base}/outlook`)).body.data;
  assert.deepEqual([status.intake.desyncReason, status.intake.complete], ['cursor_expired', true]);
  assert.equal((await inbox(base)).totalCount, 3, 'what was indexed stays');
  const asked = graph.requests.length;
  const quiet = await sync(app.call, base);
  assert.deepEqual([quiet.status, quiet.body.data?.status, graph.requests.length], [200, 'resync_required', asked], `nothing is asked of Microsoft while the place is expired: ${JSON.stringify(quiet.body)}`);

  // Starting over is the administrator's, and leaves a record.
  graph.clear();
  const again = (await app.call(`${base}/outlook/resync`, { method: 'POST', body: {} }));
  assert.equal(again.status, 200, JSON.stringify(again.body));
  assert.equal(again.body.data.desyncReason, null);
  assert.deepEqual(await rows("SELECT action, actor_email FROM admin_audit_logs WHERE entity_type = 'mailbox' AND action = 'graph_resync' AND entity_id = $1", [mailboxId]),
    [{ action: 'graph_resync', actor_email: 'inbox-admin@replit.local' }]);
  const resumed = (await sync(app.call, base)).body.data;
  assert.deepEqual([resumed.status, resumed.intake.desyncReason], ['completed', null]);
  assert.equal(resumed.changed, 3, 'the whole bounded window is read again, once');
  assert.equal((await inbox(base)).totalCount, 3);

  // A wrong number in the configuration is refused by name, not quietly replaced.
  const wrong = await bootProductionServer(DATABASE_URL, { ...GRAPH, GRAPH_PAGE_SIZE: '5000' });
  try {
    const other = await wrong.createMailbox(`wrong-${hex()}@bizmatrixx.com`);
    const refused = await sync(wrong.call, other.base);
    assert.deepEqual([refused.status, refused.body.error.code], [503, 'GRAPH_NOT_CONFIGURED']);
    assert.match(refused.body.error.message, /GRAPH_PAGE_SIZE/);
    assert.deepEqual((await wrong.call(`${other.base}/outlook`)).body.data.graph, { state: 'invalid', missing: [], invalid: 'GRAPH_PAGE_SIZE', bootstrapDays: null, user: other.email, scheduleMinutes: null });
  } finally { await wrong.stop(); }
});

test('a stored place that is not this account\'s any more is a forgotten place: an alert and a new start, not an error on every read', { skip }, async () => {
  // After the server is pointed at another Graph, the place kept from the last read names an address that is not this account's.
  const address = `elsewhere-${hex()}@bizmatrixx.com`;
  const { base, id: mailboxId } = await app.createMailbox(address);
  graph.setMessages([...requestMail(address), letterMail(address)]);
  assert.equal((await sync(app.call, base)).body.data.status, 'completed');
  await db.query("UPDATE graph_intake_checkpoints SET cursor = 'https://another-graph.example/v1.0/me/mailFolders/inbox/messages/delta?$deltatoken=x' WHERE mailbox_id = $1", [mailboxId]);

  const asked = graph.requests.length;
  const gone = (await sync(app.call, base)).body.data;
  assert.deepEqual([gone.status, gone.reason], ['resync_required', 'cursor_expired']);
  assert.equal(graph.requests.length, asked, 'nothing is asked of an address that is not this account\'s');
  assert.equal((await checkpoint(mailboxId)).desync_reason, 'cursor_expired');
  assert.equal((await app.call(`${base}/outlook`)).body.data.last.status, 'resync_required');

  await app.call(`${base}/outlook/resync`, { method: 'POST', body: {} });
  assert.equal((await sync(app.call, base)).body.data.status, 'completed');
});

test('a run reads as many pages as it may, each continuing from the page before it', { skip }, async () => {
  // Four messages, two to a page, and a run may take two pages: one run reads the whole listing.
  const roomy = await bootProductionServer(DATABASE_URL, { ...GRAPH, GRAPH_MAX_PAGES: '2' });
  try {
    const address = `pages-${hex()}@bizmatrixx.com`;
    const mailbox = await roomy.createMailbox(address);
    graph.setMessages(allMail(address));
    const read = await sync(roomy.call, mailbox.base);
    assert.deepEqual([read.status, read.body.data.status, read.body.data.pages, read.body.data.changed, read.body.data.runs, read.body.data.reason],
      [200, 'completed', 2, 4, 1, null], JSON.stringify(read.body.data));
    assert.deepEqual(await checkpoint(mailbox.id), { generation: 2, desync_reason: null, complete: true });
    assert.equal((await inbox(mailbox.base)).totalCount, 4);
    // Reading nothing new takes one page and says so.
    const quiet = await sync(roomy.call, mailbox.base);
    assert.deepEqual([quiet.body.data.status, quiet.body.data.pages, quiet.body.data.changed], ['completed', 1, 0]);
  } finally { await roomy.stop(); }
});

test('with an interval named, a mailbox read once is kept up to date on its own, and one never read is left alone', { skip }, async () => {
  const keeper = await bootProductionServer(DATABASE_URL, { ...GRAPH, GRAPH_SYNC_MINUTES: '0.03' });
  try {
    const watched = await keeper.createMailbox(`watched-${hex()}@bizmatrixx.com`);
    const untouched = await keeper.createMailbox(`untouched-${hex()}@bizmatrixx.com`);
    graph.setMessages(requestMail(watched.email));
    assert.equal((await sync(keeper.call, watched.base)).status, 200);
    graph.add(graphMessage({ id: 'late1', conversationId: 'AAQk-conv-L', subject: '늦게 온 메일', from: 'kim.hero@lg.com', name: '김현주', to: watched.email, receivedDateTime: new Date().toISOString(), text: '늦었습니다.' }));

    let late;
    for (let attempt = 0; attempt < 80 && !late; attempt++) {
      await sleep(100);
      late = (await keeper.call(`${watched.base}/emails?folder=inbox&limit=50`)).body.data.emails.find((email) => email.provider_message_id === 'late1');
    }
    assert.ok(late, `the scheduled read brought the late mail in without anyone asking\n${(await keeper.log()).split('\n').filter((line) => /Scheduled|Intake|intake/.test(line)).slice(-6).join('\n')}`);
    assert.equal((await inbox(watched.base)).totalCount, 3, 'and nothing twice');
    assert.equal((await keeper.call(`${untouched.base}/outlook`)).body.data.intake, null, 'a mailbox nobody read by hand is not read at all');
    assert.equal(graph.requests.filter((sent) => sent.url.includes(`/users/${encodeURIComponent(untouched.email)}/`)).length, 0);
    assert.equal((await keeper.call(`${watched.base}/outlook`)).body.data.graph.scheduleMinutes, 0.03);
  } finally { await keeper.stop(); }
});

test('reading a conversation here is not undone by a later listing that still says unread', { skip }, async () => {
  const address = `kept-${hex()}@bizmatrixx.com`;
  const { base, id: mailboxId } = await app.createMailbox(address);
  const mail = requestMail(address);
  graph.setMessages(mail);
  await sync(app.call, base);
  const rowOf = async (id) => (await inbox(base)).emails.find((email) => email.provider_message_id === id);
  const thread = mail.find((item) => item.id === 'in1').conversationId;
  assert.equal((await rowOf('in1')).read, false);

  // The row was opened: the conversation read, then the conversation marked read, as the page does it.
  const opened = await app.call(`${base}/outlook/conversation?thread=${encodeURIComponent(thread)}`);
  assert.equal(opened.status, 200, JSON.stringify(opened.body));
  const marked = await app.call(`${base}/threads/${thread}/read`, { method: 'POST', body: {} });
  assert.equal(marked.status, 200, JSON.stringify(marked.body));
  assert.equal((await rowOf('in1')).read, true);

  // Outlook still says unread, and lists the message again because something else on it changed.
  graph.add({ ...mail.find((item) => item.id === 'in1'), isRead: false, categories: ['changed-at-outlook'] });
  assert.equal((await sync(app.call, base)).body.data.changed, 1);
  assert.equal((await rowOf('in1')).read, true, 'a listing that still says unread undid the reading done here');

  // The conversation opened again reads the message in full, and still leaves the mark alone.
  assert.equal((await app.call(`${base}/outlook/conversation?thread=${encodeURIComponent(thread)}`)).status, 200);
  assert.equal((await rows('SELECT is_read FROM emails WHERE mailbox_id = $1 AND provider_message_id = $2', [mailboxId, 'in1']))[0].is_read, true);

  // Mail read at Outlook is read here as well: one mark is kept, whichever side made it.
  graph.add({ ...mail.find((item) => item.id === 'in2'), isRead: true });
  await sync(app.call, base);
  assert.equal((await rowOf('in2')).read, true);
});
