// The defects the pre-deploy audit of 2026-12-06 found on the server, each kept with its fix.
// Every check here failed before the fix it stands next to.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import { bootProductionServer, testDatabase } from './harness.js';

const { url: DATABASE_URL, skip } = testDatabase();
let app;
let db;

before(async () => {
  if (!DATABASE_URL) return;
  app = await bootProductionServer(DATABASE_URL);
  db = new pg.Pool({ connectionString: DATABASE_URL, max: 1 });
});
after(async () => {
  if (app) await app.stop();
  if (db) await db.end();
});

const hex = () => randomBytes(4).toString('hex');
const rows = (text, params) => db.query(text, params).then((result) => result.rows);
const taskBody = (clientId, extra = {}) => ({ clientId, title: '할 일', type: 'task', status: 'new', priority: 'normal', owner: '', dueDate: '', completion: 0, issue: '', notes: '', ...extra });
const newClient = async () => (await app.call('/api/v1/admin/clients', { method: 'POST', body: { name: 'Audit', company: `Audit ${hex()}` } })).body.data;
const localDay = (date) => {
  const part = (number) => String(number).padStart(2, '0');
  return `${date.getFullYear()}-${part(date.getMonth() + 1)}-${part(date.getDate())}`;
};

test('a task with a due day can be changed from its page: the day comes back as it went in, and anything but a day is refused', { skip }, async () => {
  const client = await newClient();
  const made = await app.call('/api/v1/admin/tasks', { method: 'POST', body: taskBody(client.id, { dueDate: '2026-12-05' }) });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const task = made.body.data;
  // The page puts this value into a date input, and sends it back on every save.
  assert.equal(task.dueDate, '2026-12-05');

  // The page sends every field back as it read them, with the status changed.
  const { id, createdAt, updatedAt, category, requestThreadId, parentId, ...fields } = task;
  const changed = await app.call(`/api/v1/admin/tasks/${id}`, { method: 'PUT', body: { ...fields, status: 'in_progress', completion: 60 } });
  assert.deepEqual([changed.status, changed.body.data?.status, changed.body.data?.completion, changed.body.data?.dueDate],
    [200, 'in_progress', 60, '2026-12-05'], JSON.stringify(changed.body));

  // Text that is not a day is the caller's mistake, said before the database sees it.
  for (const dueDate of ['Sat Dec 05', '2026-13-45', '2026-02-30', 'tomorrow']) {
    const refused = await app.call(`/api/v1/admin/tasks/${id}`, { method: 'PUT', body: { ...fields, dueDate } });
    assert.deepEqual([refused.status, refused.body.error?.message], [400, '마감일은 비워 두거나 날짜로 적어 주세요.'], dueDate);
  }
});

test('a task whose day has passed is counted as overdue, on the overview and on its customer\'s page', { skip }, async () => {
  const client = await newClient();
  const late = await app.call('/api/v1/admin/tasks', { method: 'POST', body: taskBody(client.id, { dueDate: '2000-01-01' }) });
  await app.call('/api/v1/admin/tasks', { method: 'POST', body: taskBody(client.id, { title: '오늘까지', dueDate: localDay(new Date()) }) });
  assert.equal(late.status, 201);
  const overview = (await app.call('/api/v1/admin/overview')).body.data;
  const perClient = overview.charts.tasksByClient.find((entry) => entry.clientId === client.id);
  assert.deepEqual([perClient.total, perClient.overdue], [2, 1], 'the old day is overdue, today\'s is not yet');
  const page = (await app.call(`/api/v1/admin/clients/${client.id}`)).body.data;
  assert.deepEqual([page.stats.openTasks, page.stats.overdueTasks], [2, 1]);
});

test('the SLA figures are counted, not copied: a reply is this mailbox\'s own answer, percentiles are percentiles, ages are numbers', { skip }, async () => {
  const { base, id: mailboxId, email } = await app.createMailbox(`sla-${hex()}@example.test`);
  const folders = await rows('SELECT id, slug FROM folders WHERE mailbox_id = $1', [mailboxId]);
  const folder = (slug) => folders.find((row) => row.slug === slug).id;
  const insert = (thread, sender, recipient, ago, folderSlug = 'inbox') => rows(
    `INSERT INTO emails (mailbox_id, folder_id, thread_id, subject, sender, recipient, body_text, email_date, received_at)
     VALUES ($1, $2, $3, $4, $5, $6, '내용', now() - $7::interval, now() - $7::interval) RETURNING id`,
    [mailboxId, folder(folderSlug), thread, `제목 ${thread}`, sender, recipient, ago]);

  // Five customer letters in four conversations. In two of them this mailbox answered, after 2 and after 6 hours.
  // In one a second customer wrote later: that is not this mailbox's answer.
  await insert('t-answered-2h', 'customer@example.test', email, '10 hours');
  await insert('t-second-writer', 'first@example.test', email, '10 hours');
  await insert('t-second-writer', 'second@example.test', email, '9 hours');
  await insert('t-answered-6h', 'late@example.test', email, '48 hours');
  await insert('t-never-answered', 'quiet@example.test', email, '30 hours');
  // This mailbox's own two answers, where sent mail is kept. They are not letters received.
  await insert('t-answered-2h', email, 'customer@example.test', '8 hours', 'sent');
  await insert('t-answered-6h', email, 'late@example.test', '42 hours', 'sent');

  const data = (await app.call(`${base}/admin/sla?window=7d`)).body.data;
  assert.deepEqual([data.totalReceived, data.totalReplied, data.unreplied, data.sentIndexed], [5, 2, 3, 2], JSON.stringify(data));

  // The two answers took 2 and 6 hours: the middle is 4, the ninth tenth of the way is 5.6. They are no longer copies of the average.
  const near = (value, expected) => assert.ok(Math.abs(value - expected) < 0.05, `${value} is not about ${expected}`);
  near(data.avgResponseHours, 4);
  near(data.p50ResponseHours, 4);
  near(data.p90ResponseHours, 5.6);

  // Only the letter nobody answered is overdue, and its age is a number the page can format.
  assert.deepEqual(data.overdue.map((item) => [item.subject, typeof item.age_hours]), [['제목 t-never-answered', 'number']]);
  assert.ok(data.overdue[0].age_hours > 29.9 && data.overdue[0].age_hours < 30.1, String(data.overdue[0].age_hours));

  // Fourteen days, every figure counted: the five letters, the two answers.
  assert.equal(data.trend.length, 14);
  assert.deepEqual(data.trend.reduce((sum, day) => [sum[0] + day.received, sum[1] + day.replied], [0, 0]), [5, 2]);
  assert.equal(data.trend.reduce((sum, day) => sum + (day.avgHours ? 1 : 0), 0), 2, 'two days have an average of their own');
  assert.ok(data.trend.every((day) => typeof day.received === 'number' && typeof day.replied === 'number' && typeof day.avgHours === 'number'));

  // A mailbox whose sent mail is not read (the Outlook build) cannot know a response time, and says so.
  const outlook = await app.createMailbox(`sla-outlook-${hex()}@example.test`);
  await rows(`INSERT INTO emails (mailbox_id, folder_id, thread_id, subject, sender, recipient, body_text, email_date)
    VALUES ($1, $2, 't', '제목', 'customer@example.test', $3, '내용', now())`, [outlook.id, (await rows("SELECT id FROM folders WHERE mailbox_id = $1 AND slug = 'inbox'", [outlook.id]))[0].id, outlook.email]);
  const unknown = (await app.call(`${outlook.base}/admin/sla`)).body.data;
  assert.deepEqual([unknown.totalReceived, unknown.totalReplied, unknown.sentIndexed, unknown.p50ResponseHours], [1, 0, 0, 0]);
});

test('a listing of a folder that does not exist is empty, not the whole mailbox', { skip }, async () => {
  const { base, id: mailboxId } = await app.createMailbox(`folders-${hex()}@example.test`);
  await rows(`INSERT INTO emails (mailbox_id, folder_id, thread_id, subject, sender, recipient, body_text, email_date)
    VALUES ($1, $2, 't', '제목', 'customer@example.test', 'someone@example.test', '내용', now())`,
    [mailboxId, (await rows("SELECT id FROM folders WHERE mailbox_id = $1 AND slug = 'inbox'", [mailboxId]))[0].id]);
  assert.equal((await app.call(`${base}/emails?folder=inbox`)).body.data.totalCount, 1);
  // A folder named Inbox is found by its name in any case the operator types.
  assert.equal((await app.call(`${base}/search?folder=Inbox`)).body.data.totalCount, 1);
  for (const folder of ['no-such-folder', '00000000-0000-4000-8000-000000000000']) {
    assert.deepEqual((await app.call(`${base}/emails?folder=${folder}`)).body.data, { emails: [], totalCount: 0 }, folder);
  }
});

test('a folder needs a name, a duplicate says so in Korean, and settings are not cleared by a request that sends none', { skip }, async () => {
  const { base, id: mailboxId } = await app.createMailbox(`settings-${hex()}@example.test`);
  for (const body of [{ name: '   ' }, {}, { name: 7 }]) {
    const refused = await app.call(`${base}/folders`, { method: 'POST', body });
    assert.deepEqual([refused.status, refused.body.error?.message], [400, '폴더 이름을 입력해 주세요.'], JSON.stringify(body));
  }
  const made = await app.call(`${base}/folders`, { method: 'POST', body: { name: '거래처' } });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  const duplicate = await app.call(`${base}/folders`, { method: 'POST', body: { name: '거래처' } });
  assert.deepEqual([duplicate.status, duplicate.body.error?.code, duplicate.body.error?.message], [409, 'ALREADY_EXISTS', '같은 내용이 이미 있습니다. 이름을 다르게 해 주세요.']);
  const erased = await app.call(`${base}/folders/${made.body.data.id}`, { method: 'PUT', body: { name: '' } });
  assert.equal(erased.status, 400, 'a folder cannot be renamed to nothing');

  // Settings are replaced as a whole; a request without them used to clear them.
  await app.call(`/api/v1/mailboxes/${mailboxId}`, { method: 'PUT', body: { settings: { model: 'one' } } });
  const kept = await app.call(`/api/v1/mailboxes/${mailboxId}`, { method: 'PUT', body: { name: 'Something else' } });
  assert.equal(kept.status, 400, JSON.stringify(kept.body));
  assert.equal((await app.call(`${base}`)).body.data.settings?.model, 'one');
  assert.equal((await app.call(`/api/v1/mailboxes/${mailboxId}`, { method: 'PUT', body: { settings: {} } })).status, 200);
  assert.deepEqual((await app.call(`${base}`)).body.data.settings, {}, 'clearing them is said with an empty object');
});

test('the old draft approval takes its actor from the login: a submission, then someone else, never the request body', { skip }, async () => {
  const { base, id: mailboxId } = await app.createMailbox(`draft-approval-${hex()}@example.test`);
  const [folder] = await rows("SELECT id FROM folders WHERE mailbox_id = $1 AND slug = 'draft'", [mailboxId]);
  const draft = async () => {
    const id = randomUUID();
    await rows(
      `INSERT INTO emails (id, mailbox_id, folder_id, subject, sender, recipient, body_html, is_draft, approval_state)
       VALUES ($1, $2, $3, '초안', 'me@example.test', 'customer@example.test', '<p>본문</p>', true, 'draft')`,
      [id, mailboxId, folder.id],
    );
    return id;
  };
  const decide = (id, action, extra = {}) => app.call(`${base}/drafts/${id}/approval`, { method: 'POST', body: { action, ...extra } });

  const first = await draft();
  const submit = await decide(first, 'submit', { decided_by: 'forged@example.test' });
  assert.equal(submit.status, 200, JSON.stringify(submit.body));
  assert.deepEqual([submit.body.data.meta.submitted_by, submit.body.data.meta.decided_by], ['inbox-admin@replit.local', null]);

  // The person who submitted is not the person who decides, and the forged name is not kept.
  const own = await decide(first, 'approve', { decided_by: 'forged@example.test' });
  assert.deepEqual([own.status, own.body.error?.message], [403, '자기 상신 건은 승인·반려할 수 없습니다.']);

  // A draft that was never sent up is not decided.
  const second = await draft();
  const early = await decide(second, 'reject');
  assert.deepEqual([early.status, early.body.error?.code], [409, 'NOT_SUBMITTED']);
});

test('what the caller did wrong on the search and AI settings is said in Korean, because the page shows that sentence', { skip }, async () => {
  const { base } = await app.createMailbox(`words-${hex()}@example.test`);
  const empty = await app.call(`${base}/search?q=%20`);
  assert.deepEqual([empty.status, empty.body.error?.message], [400, '검색어를 입력하거나 from, in, is 같은 조건을 지정해 주세요.']);
  const long = await app.call(`${base}/search?q=${'길'.repeat(501)}`);
  assert.deepEqual([long.status, long.body.error?.message], [400, '검색어는 500자 이내로 줄여 주세요.']);
  const spaced = await app.call(`${base}/ai`, { method: 'PUT', body: { group: 'campaign', provider: 'openai', model: 'two words' } });
  assert.equal(spaced.body.error?.message, '모델 이름에 공백을 넣을 수 없습니다.', JSON.stringify(spaced.body));
});
