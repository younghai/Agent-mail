// The admin rows the request pipeline shares with the admin routes: how they
// are shown to the client, how a change is audited, and how one email becomes
// one request card with its customer.
import { query as runQuery, withTransaction } from '../db.js';

// pg hands a date column back as a Date at local midnight, never as text.
// The day is read from its own parts: toISOString() would move it a day in some time zones.
export function calendarDay(value) {
  if (!value) return '';
  if (!(value instanceof Date)) return String(value).slice(0, 10);
  const part = (number) => String(number).padStart(2, '0');
  return `${value.getFullYear()}-${part(value.getMonth() + 1)}-${part(value.getDate())}`;
}

export function taskToApi(row) {
  return {
    id: row.id,
    clientId: row.client_id,
    title: row.title,
    type: row.type,
    status: row.status,
    priority: row.priority,
    owner: row.owner || '',
    dueDate: calendarDay(row.due_date),
    completion: row.completion,
    mailboxId: row.mailbox_id || '',
    requestEmailId: row.request_email_id || '',
    parentId: row.parent_task_id || '',
    category: row.category || '',
    requestThreadId: row.request_thread_id || '',
    issue: row.issue || '',
    notes: row.notes || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function clientToApi(row) {
  return {
    id: row.id,
    name: row.name,
    company: row.company,
    email: row.email || '',
    domain: row.domain || '',
    owner: row.owner || '',
    status: row.status,
    tags: Array.isArray(row.tags) ? row.tags : [],
    notes: row.notes || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function taskEventToApi(row) {
  return {
    id: row.id,
    taskId: row.task_id,
    eventType: row.event_type,
    fromStatus: row.from_status || '',
    toStatus: row.to_status || '',
    actorEmail: row.actor_email,
    actorRole: row.actor_role,
    metadata: row.metadata || {},
    createdAt: row.created_at,
  };
}

export function auditToApi(row) {
  return {
    id: row.id,
    entityType: row.entity_type,
    entityId: row.entity_id,
    action: row.action,
    actorEmail: row.actor_email,
    actorRole: row.actor_role,
    before: row.before_json || null,
    after: row.after_json || null,
    createdAt: row.created_at,
  };
}

// `db` is the transaction a caller is already inside, so the audit row commits with the change it describes.
export async function audit(entityType, entityId, action, actor, before, after, db = runQuery) {
  await db(
    `INSERT INTO admin_audit_logs (entity_type, entity_id, action, actor_email, actor_role, before_json, after_json)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [entityType, entityId, action, actor.email, actor.role, before ? JSON.stringify(before) : null, after ? JSON.stringify(after) : null]
  );
}

export const senderDomain = (sender) => String(sender || '').split('@')[1]?.toLowerCase().trim() || '';

// The customer a sender belongs to: by the domain registered for it, then by
// the address, then by a company named after the domain's first label, which
// is how cards made before domains existed named their customers. That last
// rule takes only a customer without a domain whose own address sits in the
// sender's domain: "lg" of lg.example is not "lg" of lg.com.
export async function findClientForSender(db, sender) {
  const domain = senderDomain(sender);
  const address = String(sender || '').toLowerCase();
  const label = domain.split('.')[0] || '';
  const { rows } = await db(
    `SELECT * FROM admin_clients
     WHERE ($1 <> '' AND LOWER(domain) = $1)
        OR ($2 <> '' AND LOWER(email) = $2)
        OR ($1 <> '' AND $3 <> '' AND domain IS NULL AND LOWER(company) = $3
            AND (COALESCE(email, '') = '' OR LOWER(SPLIT_PART(email, '@', 2)) = $1))
     ORDER BY ($1 <> '' AND LOWER(domain) = $1) DESC, updated_at DESC
     LIMIT 1`,
    [domain, address, label],
  );
  return rows[0] || null;
}

export async function findRequestCard(db, mailboxId, emailId) {
  const { rows } = await db(
    'SELECT * FROM admin_tasks WHERE mailbox_id = $1 AND request_email_id = $2 ORDER BY updated_at DESC LIMIT 1',
    [mailboxId, emailId],
  );
  return rows[0] || null;
}

// A card for an email that has none, under the customer the caller names or
// the one the sender's address belongs to. Must run inside a transaction: the
// unique indexes on (mailbox, request email) and on a customer's domain are
// what settle a race, and the loser's transaction rolls back whole.
export async function insertRequestCard(db, { mailboxId, email, actor, owner = '', category = '', customerName = '', clientId = '' }) {
  let client = null;
  if (clientId) {
    const { rows } = await db('SELECT * FROM admin_clients WHERE id = $1', [clientId]);
    if (!rows.length) throw Object.assign(new Error('Referenced record not found'), { code: '23503' });
    client = rows[0];
  } else {
    client = await findClientForSender(db, email.sender);
    const domain = senderDomain(email.sender);
    if (!client) {
      const name = customerName || domain.split('.')[0] || domain || '미등록 발신자';
      const { rows } = await db(
        `INSERT INTO admin_clients (name, company, email, domain, owner, status, tags, notes)
         VALUES ($1, $1, $2, NULLIF($3, ''), $4, 'active', '[]', '메일 발신 주소에서 만든 고객') RETURNING *`,
        [name, email.sender || '', domain, owner],
      );
      client = rows[0];
      await audit('client', client.id, 'create_from_email', actor, null, clientToApi(client), db);
    } else if (!client.domain && domain) {
      // A customer named before domains existed now claims its sender's domain, unless another customer holds it.
      await db(
        'UPDATE admin_clients SET domain = $1, updated_at = now() WHERE id = $2 AND domain IS NULL AND NOT EXISTS (SELECT 1 FROM admin_clients WHERE domain = $1)',
        [domain, client.id],
      );
      const { rows } = await db('SELECT * FROM admin_clients WHERE id = $1', [client.id]);
      client = rows[0];
    }
  }
  const bodyText = String(email.body_text || '').replace(/\s+/g, ' ').trim();
  const { rows } = await db(
    `INSERT INTO admin_tasks (client_id, title, type, status, priority, owner, completion, mailbox_id, request_email_id, category, issue, notes)
     VALUES ($1, $2, 'request', 'triaged', 'normal', $3, 0, $4, $5, NULLIF($6, ''), $7, $8) RETURNING *`,
    [client.id, email.subject || bodyText.slice(0, 80) || 'Email request', owner, mailboxId, email.id, category,
      bodyText.slice(0, 240), `Created from email ${email.id}`],
  );
  const task = rows[0];
  await db(
    `INSERT INTO admin_task_events (task_id, event_type, to_status, actor_email, actor_role, metadata)
     VALUES ($1, 'create_from_email', $2, $3, $4, $5)`,
    [task.id, task.status, actor.email, actor.role, JSON.stringify({ mailboxId, emailId: email.id, category })]
  );
  await audit('task', task.id, 'create_from_email', actor, null, taskToApi(task), db);
  return { task, client };
}

// One card per email, made if missing. A race leaves exactly one card and
// every caller gets it.
export async function ensureRequestCard(query, { mailboxId, email, actor, owner = '', category = '', customerName = '', clientId = '' }) {
  const existing = await findRequestCard(query, mailboxId, email.id);
  if (existing) return existing;
  try {
    return (await withTransaction((tx) => insertRequestCard(tx, { mailboxId, email, actor, owner, category, customerName, clientId }))).task;
  } catch (error) {
    if (error.code !== '23505') throw error;
    const winner = await findRequestCard(query, mailboxId, email.id);
    if (!winner) throw error;
    return winner;
  }
}

// One request card for a conversation, under the customer its first sender
// belongs to, made if missing. The conversation, not one message, is what the
// card follows: a message that leaves the Inbox does not take the card with it.
export async function ensureThreadRequestCard(query, { mailboxId, threadId, email, actor, owner = '', category = '', customerName = '' }) {
  const find = async (db) => (await db('SELECT * FROM admin_tasks WHERE mailbox_id = $1 AND request_thread_id = $2 AND type = $3 ORDER BY updated_at DESC LIMIT 1', [mailboxId, threadId, 'request'])).rows[0] || null;
  const existing = await find(query);
  if (existing) return existing;
  try {
    return await withTransaction(async (tx) => {
      const { task } = await insertRequestCard(tx, { mailboxId, email, actor, owner, category, customerName });
      await tx('UPDATE admin_tasks SET request_thread_id = $2 WHERE id = $1', [task.id, threadId]);
      return (await find(tx)) || task;
    });
  } catch (error) {
    if (error.code !== '23505') throw error;
    const winner = await find(query);
    if (!winner) throw error;
    return winner;
  }
}

// What the four steps do to a request lands on its card, so the admin pages
// read the same timeline and totals the email shows.
export async function recordStep(db, cardId, { step, actor, summary, model = '', metadata = {} }) {
  if (!cardId) return;
  await db(
    'INSERT INTO admin_task_events (task_id, event_type, actor_email, actor_role, metadata) VALUES ($1, $2, $3, $4, $5)',
    [cardId, step, actor.email, actor.role, JSON.stringify({ summary, model, ...metadata })],
  );
  await db('UPDATE admin_tasks SET updated_at = now() WHERE id = $1', [cardId]);
}
