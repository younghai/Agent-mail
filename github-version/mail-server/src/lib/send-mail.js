// One place where a message is delivered and stored. The Replit build refuses
// delivery before this is reached (production-web.js); development and the
// Docker path reach it, and every route that sends uses the same code so that
// the sent copy, the thread and the message id are recorded the same way.
export async function deliverAndStore({
  query, uuidv4, sendEmail, mailboxId, to, subject, text = '', html = '',
  threadId, inReplyTo, references,
}) {
  const { rows: mailboxRows } = await query('SELECT email FROM mailboxes WHERE id = $1', [mailboxId]);
  const fromAddress = mailboxRows[0]?.email;
  if (!fromAddress) {
    const error = new Error('Mailbox not found');
    error.status = 404;
    throw error;
  }
  const info = await sendEmail({ from: fromAddress, to, subject, text, html, inReplyTo, references });
  const { rows: folderRows } = await query('SELECT id FROM folders WHERE mailbox_id = $1 AND slug = $2', [mailboxId, 'sent']);
  const folderId = folderRows[0]?.id;
  const id = uuidv4();
  if (folderId) {
    const resolvedThread = threadId || inReplyTo || id;
    await query(
      `INSERT INTO emails
         (id, mailbox_id, folder_id, thread_id, subject, sender, recipient, body_text, body_html,
          message_id, in_reply_to, is_read)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, true)`,
      [
        id, mailboxId, folderId, resolvedThread, subject, fromAddress,
        Array.isArray(to) ? to.join(', ') : to, text, html,
        info.messageId || null, inReplyTo || null,
      ],
    );
  }
  return { id, messageId: info.messageId || null };
}
