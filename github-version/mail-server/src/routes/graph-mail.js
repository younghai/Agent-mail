// Two things read from Microsoft or from a saved card on request only: the
// attachments of one message, and the page a Prepare Campaign card describes.
import { requireAdminRole } from '../lib/admin-auth.js';
import { configurationError, createGraphClient, graphConfig, GraphError } from '../lib/graph.js';
import { sendError } from '../lib/http.js';

const READERS = ['admin', 'manager', 'operator', 'viewer'];
const css = `*{box-sizing:border-box}body{margin:0;padding:16px 18px;color:#172b40;background:#f4f7fb;font:15px/1.55 system-ui,sans-serif;overflow-wrap:anywhere}h1{font-size:1.2rem;margin:0 0 8px}pre{white-space:pre-wrap;font:inherit;background:#fff;border:1px solid #dae3ed;border-radius:12px;padding:12px;margin:8px 0}dl{display:grid;grid-template-columns:max-content 1fr;gap:4px 12px;margin:8px 0}dt{font-weight:600}dd{margin:0}`;

// A file name comes from the sender. It reaches the browser only encoded, and
// the browser is never told to show the bytes as anything but a download.
const disposition = (name) => {
  const extension = /^\.?[A-Za-z0-9]{1,10}$/.test(String(name).split('.').pop() || '') ? `.${String(name).split('.').pop()}` : '';
  return `attachment; filename="attachment${extension}"; filename*=UTF-8''${encodeURIComponent(String(name).slice(0, 200) || 'attachment')}`;
};

export function createGraphMail({ query, env = process.env, fetchImpl = fetch }) {
  const readyConfig = () => {
    const conf = graphConfig(env);
    if (conf.state === 'ready') return conf;
    throw configurationError(conf);
  };
  const mailboxOf = async (mailboxId) => (await query('SELECT id, email FROM mailboxes WHERE id = $1', [mailboxId])).rows[0];

  // The message must be one of this mailbox's stored conversation, and Microsoft must agree on which conversation it is in.
  async function messageIn(mailboxId, threadId, messageId) {
    if (!threadId || threadId.length > 2048 || !messageId || messageId.length > 2048) return null;
    const { rows } = await query("SELECT id FROM emails WHERE mailbox_id = $1 AND provider = 'graph' AND thread_id = $2 AND provider_message_id = $3 LIMIT 1", [mailboxId, threadId, messageId]);
    return rows[0] ? mailboxOf(mailboxId) : null;
  }

  const escapeHtml = (value) => value.replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);

  // The page a campaign card describes: its HTML with its CSS, and nothing
  // else. No script, nothing loaded from anywhere.
  function campaignDocument(card) {
    const result = card.result || {};
    const body = String(result.html || '').slice(0, 200_000) || (result.brief ? `<pre>${escapeHtml(String(result.brief).slice(0, 20_000))}</pre>` : '<p>이 버전에는 미리 볼 페이지가 없습니다.</p>');
    // Model-written CSS is shown as CSS only: a closing style tag in it must
    // not end the element and put HTML into the review page.
    const cardCss = String(result.css || '').slice(0, 100_000).replace(/<\/style/gi, '');
    return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>캠페인 검토 자료</title><style>${css}${cardCss}</style></head><body>${body}</body></html>`;
  }

  function register(app) {
    app.get('/api/v1/mailboxes/:mailboxId/outlook/attachments', async (req, res) => {
      if (!requireAdminRole(req, res, READERS)) return;
      const thread = String(req.query.thread || '');
      const message = String(req.query.message || '');
      const mailbox = await messageIn(req.params.mailboxId, thread, message);
      if (!mailbox) return sendError(res, 404, 'Attachment not found');
      const listed = await createGraphClient(readyConfig(), { fetchImpl }).attachments(mailbox.email, message);
      if (listed.conversationId !== thread) return sendError(res, 404, 'Attachment not found');
      res.setHeader('Cache-Control', 'private, no-store');
      res.json({ success: true, data: { attachments: listed.attachments, thread, message } });
    });

    app.get('/api/v1/mailboxes/:mailboxId/outlook/attachments/file', async (req, res) => {
      if (!requireAdminRole(req, res, READERS)) return;
      const thread = String(req.query.thread || '');
      const message = String(req.query.message || '');
      const attachment = String(req.query.attachment || '');
      const mailbox = await messageIn(req.params.mailboxId, thread, message);
      if (!mailbox) return sendError(res, 404, 'Attachment not found');
      const client = createGraphClient(readyConfig(), { fetchImpl });
      const listed = await client.attachments(mailbox.email, message);
      if (listed.conversationId !== thread) return sendError(res, 404, 'Attachment not found');
      const file = listed.attachments.find((item) => item.id === attachment);
      // Only a file is downloaded; an attached contact or event is not a file.
      if (!file?.isFile) return sendError(res, 404, 'Attachment not found');
      const bytes = await client.attachmentContent(mailbox.email, message, attachment, file.size);
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Disposition', disposition(file.name));
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.send(bytes);
    });

    const campaignCard = async (cardId, mailboxId) => (await query("SELECT * FROM ai_cards WHERE id = $1 AND mailbox_id = $2 AND state = 'done' AND action = 'prepare_campaign'", [cardId, mailboxId])).rows[0];

    // One version's page, saved as it was: nothing is generated again to show it.
    app.get('/api/v1/mailboxes/:mailboxId/ai/cards/:cardId/output', async (req, res) => {
      if (!requireAdminRole(req, res, READERS)) return;
      const card = await campaignCard(req.params.cardId, req.params.mailboxId);
      if (!card) return sendError(res, 404, '이 버전의 검토 자료가 없습니다.');
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.send(campaignDocument(card));
    });

    app.get('/api/v1/mailboxes/:mailboxId/ai/cards/:cardId/output.json', async (req, res) => {
      if (!requireAdminRole(req, res, READERS)) return;
      const card = await campaignCard(req.params.cardId, req.params.mailboxId);
      if (!card) return sendError(res, 404, '이 버전의 검토 자료가 없습니다.');
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="campaign-review.json"');
      res.setHeader('Cache-Control', 'private, no-store');
      res.send(JSON.stringify(card.result, null, 2));
    });
  }

  return { register, campaignDocument };
}
