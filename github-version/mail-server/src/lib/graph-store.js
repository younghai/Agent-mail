// Where mail read from Microsoft lives. The inbox table holds an index row
// for every message the Inbox listing showed (who, when, a preview) and the
// whole message once its conversation was opened; both are the same row.
import { stableDemoId } from './campaign-demo.js';
import { GraphError } from './graph.js';

const moment = (value) => (value && !Number.isNaN(Date.parse(value)) ? new Date(value) : null);
const INSERT = ['id', 'mailbox_id', 'folder_id', 'thread_id', 'subject', 'sender', 'sender_name', 'recipient', 'cc', 'body_text', 'body_html', 'message_id', 'provider', 'provider_message_id', 'email_date', 'received_at', 'is_read', 'has_attachments'];
// What a change in the folder may say about a message, and where the inbox keeps it.
const SAID = {
  subject: 'subject', sender: 'from', sender_name: 'from', recipient: 'toRecipients', cc: 'ccRecipients',
  is_read: 'isRead', email_date: 'receivedDateTime', received_at: 'receivedDateTime', thread_id: 'conversationId', message_id: 'internetMessageId',
  has_attachments: 'hasAttachments',
};
const taken = (error) => {
  // Another reader stored the same message in the meantime: it is updated instead.
  if (error.code !== '23505') throw error;
};

// The row of one message, by the id Microsoft lists it under, or by the id it
// carries in its headers when a move changed the first.
export async function findStored(db, mailboxId, mail) {
  if (mail.provider_message_id) {
    const { rows: [row] } = await db("SELECT id FROM emails WHERE mailbox_id = $1 AND provider = 'graph' AND provider_message_id = $2", [mailboxId, mail.provider_message_id]);
    if (row) return row;
  }
  if (mail.message_id) {
    const { rows: [row] } = await db("SELECT id FROM emails WHERE mailbox_id = $1 AND provider = 'graph' AND message_id = $2", [mailboxId, mail.message_id]);
    if (row) return row;
  }
  return undefined;
}

async function insert(db, values) {
  await db(`INSERT INTO emails (${INSERT.join(', ')}) VALUES (${INSERT.map((_, index) => `$${index + 1}`).join(', ')})`, INSERT.map((column) => values[column]));
}

// An UPDATE names only the values it uses: a value bound and never mentioned cannot be given a type.
function update(db) {
  const params = [];
  const bind = (value) => { params.push(value); return `$${params.length}`; };
  return {
    bind,
    run: async (table, sets, where) => db(`UPDATE ${table} SET ${sets.join(', ')} WHERE ${where}`, params),
  };
}

// One message as a change of the Inbox shows it. The change may name only the
// fields that changed, so only those are written; the preview never replaces a
// body that was read in full. The row is put in the Inbox, because that is the
// folder whose changes listed it. A message leaving the folder is removed.
export async function storeIndexItem(db, mailbox, folderId, item) {
  const mail = item.message;
  if (!mail.provider_message_id) return false;
  if (item.removed) {
    await db("DELETE FROM emails WHERE mailbox_id = $1 AND provider = 'graph' AND provider_message_id = $2", [mailbox.id, mail.provider_message_id]);
    return true;
  }
  const present = new Set(item.fields);
  const received = moment(mail.received_at);
  let existing = await findStored(db, mailbox.id, mail);
  // A message the index has never seen must say which conversation it is part
  // of and when it arrived. Until Microsoft does, the page it came in is not
  // taken: the next read asks for it again.
  if (!existing && (!mail.thread_id || !received)) {
    throw new GraphError(502, 'GRAPH_BAD_RESPONSE', 'Outlook이 메일의 대화나 수신 시각 없이 답했습니다. 잠시 후 다시 시도해 주세요.');
  }
  const values = {
    id: existing?.id || await stableDemoId(mailbox.id, `graph:${mail.provider_message_id}`), mailbox_id: mailbox.id, folder_id: folderId,
    thread_id: mail.thread_id, subject: mail.subject, sender: mail.sender, sender_name: mail.sender_name, recipient: mail.recipient, cc: mail.cc,
    body_text: mail.body_text, body_html: '', message_id: mail.message_id, provider: 'graph', provider_message_id: mail.provider_message_id,
    email_date: received || new Date(), received_at: received || new Date(), is_read: mail.is_read,
    has_attachments: Boolean(mail.has_attachments),
  };
  if (!existing) {
    try {
      await insert(db, values);
      return true;
    } catch (error) {
      taken(error);
      existing = await findStored(db, mailbox.id, mail);
      if (!existing) throw error;
    }
  }
  const statement = update(db);
  const sets = [];
  for (const [column, field] of Object.entries(SAID)) {
    // Reading here counts: a later listing that still says "unread" at Microsoft does not undo it.
    if (!present.has(field)) continue;
    const value = statement.bind(values[column]);
    sets.push(column === 'is_read' ? `${column} = emails.is_read OR COALESCE(${value}, false)` : `${column} = ${value}`);
  }
  if (present.has('bodyPreview')) {
    const preview = statement.bind(values.body_text);
    sets.push(`body_text = CASE WHEN length(${preview}) > length(emails.body_text) THEN ${preview} ELSE emails.body_text END`);
  }
  sets.push(`folder_id = ${statement.bind(folderId)}`, `provider_message_id = ${statement.bind(values.provider_message_id)}`, 'updated_at = now()');
  await statement.run('emails', sets, `id = ${statement.bind(values.id)}`);
  return true;
}

// One message with everything it says, read while its conversation was opened.
// Where it is kept is the caller's: the listing's folder, the sent mail, or the archive.
export async function storeConversationMessage(db, mailbox, folderId, mail) {
  const received = moment(mail.received_at) || new Date();
  const existing = await findStored(db, mailbox.id, mail);
  const values = {
    id: existing?.id || await stableDemoId(mailbox.id, `graph:${mail.provider_message_id}`), mailbox_id: mailbox.id, folder_id: folderId,
    thread_id: mail.thread_id, subject: mail.subject, sender: mail.sender, sender_name: mail.sender_name, recipient: mail.recipient, cc: mail.cc,
    body_text: mail.body_text, body_html: mail.body_html, message_id: mail.message_id, provider: 'graph', provider_message_id: mail.provider_message_id,
    email_date: received, received_at: received, is_read: mail.is_read,
    has_attachments: Boolean(mail.has_attachments),
  };
  if (!existing) {
    try {
      await insert(db, values);
      return { id: values.id, inserted: true };
    } catch (error) {
      taken(error);
      const raced = await findStored(db, mailbox.id, mail);
      if (!raced) throw error;
      values.id = raced.id;
    }
  }
  // The body read in full is the message; an empty one leaves what was there.
  const statement = update(db);
  const sets = [];
  for (const column of ['thread_id', 'subject', 'sender', 'sender_name', 'recipient', 'cc', 'message_id', 'email_date', 'received_at', 'is_read', 'has_attachments']) {
    const value = statement.bind(values[column]);
    // Reading here counts: a conversation read again, still "unread" at Microsoft, does not undo it.
    sets.push(column === 'is_read' ? `${column} = emails.is_read OR COALESCE(${value}, false)` : `${column} = ${value}`);
  }
  const text = statement.bind(values.body_text);
  const html = statement.bind(values.body_html);
  sets.push(
    `body_text = CASE WHEN ${text} <> '' THEN ${text} ELSE emails.body_text END`,
    `body_html = CASE WHEN ${html} <> '' THEN ${html} ELSE emails.body_html END`,
    `provider_message_id = ${statement.bind(values.provider_message_id)}`,
    'updated_at = now()',
  );
  await statement.run('emails', sets, `id = ${statement.bind(values.id)}`);
  return { id: values.id, inserted: false };
}
