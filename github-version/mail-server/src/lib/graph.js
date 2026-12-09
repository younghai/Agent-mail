// Microsoft Graph, read only: a token for the app, the changes of the Inbox
// folder since a cursor, the whole of one conversation, and attachments.
// Nothing here writes to Microsoft 365.
import { escapeHtml } from './campaign-demo.js';
import { htmlToPlainText } from './html.js';

export const GRAPH_VARIABLES = ['GRAPH_TENANT_ID', 'GRAPH_CLIENT_ID', 'GRAPH_CLIENT_SECRET'];
// What the Inbox index keeps about a message: no body. `bodyPreview` is the
// few lines Outlook shows in its own list.
export const INDEX_SELECT = [
  'id', 'conversationId', 'internetMessageId', 'subject', 'receivedDateTime', 'hasAttachments', 'isRead',
  'bodyPreview', 'from', 'toRecipients', 'ccRecipients',
].join(',');
// What reading a conversation asks for. The body is asked for as text; Graph
// answers in HTML only when the message has no text form.
export const CONVERSATION_SELECT = [
  'id', 'conversationId', 'internetMessageId', 'subject', 'receivedDateTime', 'hasAttachments', 'isRead',
  'bodyPreview', 'body', 'from', 'toRecipients', 'ccRecipients',
].join(',');
const SCOPE = 'https://graph.microsoft.com/.default';
export const PREVIEW_MAX = 2000;
export const ATTACHMENT_MAX_BYTES = 25 * 1024 * 1024;

// `expose` tells the global error handler that the message was written here
// and may be shown. `detail` keeps what Microsoft answered, for the log only.
export class GraphError extends Error {
  constructor(status, code, message, { detail = '' } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.expose = true;
    this.detail = detail;
  }
}

const NUMBERS = [
  ['GRAPH_BOOTSTRAP_DAYS', 'bootstrapDays', 7, 1, 30],
  ['GRAPH_MAX_PAGES', 'maxPages', 4, 1, 10],
  ['GRAPH_PAGE_SIZE', 'pageSize', 50, 1, 100],
  ['GRAPH_TIMEOUT_MS', 'timeoutMs', 30_000, 1_000, 60_000],
];

// Four states. Not configured at all; configured only in part (almost always a
// typo or a forgotten secret); configured with a number that is not one of the
// allowed ones, which is refused rather than quietly replaced; and ready.
export function graphConfig(env = process.env) {
  const values = GRAPH_VARIABLES.map((name) => String(env[name] || '').trim());
  if (values.every((value) => !value)) return { state: 'not_configured' };
  const missing = GRAPH_VARIABLES.filter((_, index) => !values[index]);
  if (missing.length) return { state: 'incomplete', missing };
  const numbers = {};
  for (const [name, key, fallback, min, max] of NUMBERS) {
    const raw = env[name];
    const value = raw === undefined || String(raw).trim() === '' ? fallback : Number(raw);
    if (!Number.isSafeInteger(value) || value < min || value > max) {
      return { state: 'invalid', invalid: name, allowed: `${min}~${max}` };
    }
    numbers[key] = value;
  }
  return {
    state: 'ready',
    tenantId: values[0], clientId: values[1], clientSecret: values[2],
    loginBaseUrl: String(env.GRAPH_LOGIN_BASE_URL || 'https://login.microsoftonline.com').replace(/\/+$/, ''),
    graphBaseUrl: String(env.GRAPH_BASE_URL || 'https://graph.microsoft.com/v1.0').replace(/\/+$/, ''),
    ...numbers,
  };
}

export function notConfiguredError() {
  return new GraphError(503, 'GRAPH_NOT_CONFIGURED', 'Outlook 연동이 설정되지 않았습니다. Replit Secrets에 GRAPH_TENANT_ID, GRAPH_CLIENT_ID, GRAPH_CLIENT_SECRET을 추가한 뒤 다시 시도해 주세요.');
}

// The one error for every configuration state: it names what is wrong.
export function configurationError(conf) {
  if (conf.state === 'incomplete') {
    return new GraphError(503, 'GRAPH_NOT_CONFIGURED', `Outlook 연동이 온전하지 않습니다. ${conf.missing.join(', ')} 값을 추가한 뒤 다시 시도해 주세요.`);
  }
  if (conf.state === 'invalid') {
    return new GraphError(503, 'GRAPH_NOT_CONFIGURED', `Outlook 연동 설정의 ${conf.invalid} 값이 올바르지 않습니다. ${conf.allowed} 범위의 정수여야 합니다.`);
  }
  return notConfiguredError();
}

// What the browser may know about the configuration: which state it is in,
// which name is missing or wrong, and how far back a first read goes. The
// values, the secret above all, stay on the server.
export function graphStatus(env = process.env) {
  const conf = graphConfig(env);
  return { state: conf.state, missing: conf.missing || [], invalid: conf.invalid || null, bootstrapDays: conf.bootstrapDays ?? null };
}

function failure(status, data, secret) {
  const code = typeof data?.error?.code === 'string' ? data.error.code : '';
  const detail = String(data?.error?.message || '').split(secret || '\u0000').join('[redacted]').slice(0, 300);
  if (status === 401) return new GraphError(502, 'GRAPH_AUTH_FAILED', 'Outlook 연결에 실패했습니다. GRAPH_TENANT_ID, GRAPH_CLIENT_ID, GRAPH_CLIENT_SECRET 값을 확인해 주세요.', { detail });
  if (status === 403) return new GraphError(502, 'GRAPH_FORBIDDEN', '앱에 메일함 읽기 권한이 없습니다. Entra 관리 센터에서 Mail.Read 응용 프로그램 권한에 관리자 동의를 부여해 주세요.', { detail });
  if (status === 404) return new GraphError(502, 'GRAPH_USER_NOT_FOUND', 'Outlook 계정을 찾지 못했습니다. 메일함 주소가 로그인 계정(UPN)과 같은지 확인해 주세요.', { detail });
  if (status === 429) return new GraphError(429, 'GRAPH_RATE_LIMITED', 'Outlook 요청 한도에 걸렸습니다. 잠시 후 다시 동기화해 주세요.', { detail });
  if (status === 400 || status === 409) return new GraphError(502, 'GRAPH_BAD_REQUEST', 'Outlook이 요청을 거절했습니다. 폴더 이름과 계정을 확인해 주세요.', { detail });
  return new GraphError(502, 'GRAPH_UPSTREAM_ERROR', 'Outlook이 오류를 돌려보냈습니다. 잠시 후 다시 시도해 주세요.', { detail });
}

const badResponse = (message = 'Outlook이 알 수 없는 형태로 답했습니다. 잠시 후 다시 시도해 주세요.') =>
  new GraphError(502, 'GRAPH_BAD_RESPONSE', message);

const address = (entry) => String(entry?.emailAddress?.address || '').trim();
const lines = (list) => (Array.isArray(list) ? list : []).map(address).filter(Boolean).join(', ');

// One Graph message as the inbox stores mail. The id is Graph's own, the
// thread is Graph's conversation. Graph lists bodies as HTML unless it says
// otherwise, even when asked for text: only a body that says it is text is
// kept as it is. The index keeps a short preview in place of the body.
export function mapMessage(message, { body = false } = {}) {
  const raw = String(message.body?.content || '').trim();
  const text = String(message.body?.contentType || '').toLowerCase() === 'text';
  const preview = String(message.bodyPreview ?? '').slice(0, PREVIEW_MAX);
  return {
    provider: 'graph',
    provider_message_id: String(message.id || ''),
    message_id: String(message.internetMessageId || ''),
    thread_id: String(message.conversationId || '') || null,
    subject: message.subject || '',
    sender: address(message.from),
    sender_name: String(message.from?.emailAddress?.name || ''),
    recipient: lines(message.toRecipients),
    cc: lines(message.ccRecipients),
    received_at: message.receivedDateTime || null,
    is_read: message.isRead === true,
    has_attachments: message.hasAttachments === true,
    body_text: body ? (text ? raw : htmlToPlainText(raw)) : preview,
    body_html: body ? (text ? (raw ? `<div style="white-space:pre-wrap">${escapeHtml(raw)}</div>` : '') : raw) : '',
  };
}

const initialDelta = (config, user, after) => {
  const url = new URL(`${config.graphBaseUrl}/users/${encodeURIComponent(user)}/mailFolders/inbox/messages/delta`);
  url.searchParams.set('$select', INDEX_SELECT);
  url.searchParams.set('$filter', `receivedDateTime ge ${new Date(after).toISOString()}`);
  url.searchParams.set('$orderby', 'receivedDateTime desc');
  url.searchParams.set('$top', String(config.pageSize));
  return url.toString();
};

const conversation = (config, user, threadId) => {
  if (!threadId || threadId.length > 2048) throw new GraphError(400, 'VALIDATION_ERROR', '메일 식별자가 필요합니다.');
  const url = new URL(`${config.graphBaseUrl}/users/${encodeURIComponent(user)}/messages`);
  url.searchParams.set('$select', CONVERSATION_SELECT);
  url.searchParams.set('$filter', `conversationId eq '${threadId.replaceAll("'", "''")}'`);
  url.searchParams.set('$top', String(config.pageSize));
  return url.toString();
};

export function createGraphClient(config, { fetchImpl = fetch, timeoutMs = config.timeoutMs, now = () => Date.now() } = {}) {
  let token = '';
  let tokenExpiresAt = 0;
  const base = new URL(config.graphBaseUrl);
  const redact = (text) => String(text).split(config.clientSecret).join('[redacted]');
  const userPath = (user) => `${config.graphBaseUrl}/users/${encodeURIComponent(user)}`;

  // One request to Microsoft, with the two ways of not getting an answer named.
  async function request(url, options) {
    let response;
    try {
      response = await fetchImpl(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
    } catch (error) {
      if (error?.name === 'TimeoutError' || error?.name === 'AbortError') throw new GraphError(504, 'GRAPH_TIMEOUT', 'Outlook이 시간 안에 응답하지 않았습니다. 다시 시도해 주세요.');
      throw new GraphError(502, 'GRAPH_UNREACHABLE', 'Outlook에 연결하지 못했습니다.', { detail: redact(error?.message || error).slice(0, 300) });
    }
    const text = await response.text();
    let data = null;
    try { data = JSON.parse(text); } catch { /* the status alone still classifies the failure */ }
    return { response, data };
  }

  // A link Graph hands back (the next page, the place to ask next time) is
  // followed only when it is still the Graph this server was configured for.
  // A stored place that is not is one Microsoft cannot be asked about, so it
  // is a forgotten place: reading waits for a new start instead of failing on
  // every read.
  const EXPIRED = 'Outlook 수신 위치가 만료되었습니다. 설정에서 수신을 다시 시작해 주세요. 저장된 메일과 결과는 그대로 있습니다.';
  function trustedLink(value, { stored = false } = {}) {
    let url;
    let untrusted;
    try { url = new URL(String(value)); } catch { untrusted = 'Outlook이 돌려보낸 다음 위치를 읽을 수 없습니다.'; }
    const root = base.pathname.replace(/\/+$/, '');
    if (url && (url.origin !== base.origin || url.username || url.password || url.hash || !url.pathname.startsWith(`${root}/`))) {
      untrusted = 'Outlook이 돌려보낸 다음 위치가 연결된 계정의 것이 아닙니다.';
    }
    if (untrusted) {
      if (stored) throw new GraphError(409, 'GRAPH_CURSOR_EXPIRED', EXPIRED);
      throw badResponse(untrusted);
    }
    return url.toString();
  }

  async function accessToken() {
    if (token && now() < tokenExpiresAt - 60_000) return token;
    const { response, data } = await request(`${config.loginBaseUrl}/${encodeURIComponent(config.tenantId)}/oauth2/v2.0/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: config.clientId, client_secret: config.clientSecret, scope: SCOPE, grant_type: 'client_credentials',
      }),
    });
    // The token endpoint answers 400 for every credential problem, with the
    // reason in its own words; those stay in the log.
    if (!response.ok || typeof data?.access_token !== 'string') {
      const detail = String(data?.error_description || data?.error || '').split(config.clientSecret).join('[redacted]').slice(0, 300);
      throw new GraphError(502, 'GRAPH_AUTH_FAILED', 'Outlook 연결에 실패했습니다. GRAPH_TENANT_ID, GRAPH_CLIENT_ID, GRAPH_CLIENT_SECRET 값을 확인해 주세요.', { detail });
    }
    token = data.access_token;
    tokenExpiresAt = now() + (Number(data.expires_in) || 3600) * 1000;
    return token;
  }

  async function get(url, headers = {}) {
    const { response, data } = await request(url, { headers: { authorization: `Bearer ${await accessToken()}`, ...headers } });
    return { status: response.status, data };
  }

  const collection = (data) => (Array.isArray(data?.value) ? data : null);

  return {
    // The link a first read of the Inbox starts from: what arrived since a moment.
    initialDeltaLink: (user, after) => initialDelta(config, user, after),

    // One page of the Inbox's changes. `nextLink` means more pages are waiting;
    // `deltaLink` means the round is finished and is where the next round starts.
    // A removed item is a message that left the folder or was deleted.
    async deltaPage(link) {
      const { status, data } = await get(trustedLink(link, { stored: true }));
      if (status === 410) throw new GraphError(409, 'GRAPH_CURSOR_EXPIRED', EXPIRED);
      if (status !== 200) throw failure(status, data, config.clientSecret);
      const page = collection(data);
      const next = page?.['@odata.nextLink'];
      const delta = page?.['@odata.deltaLink'];
      if (!page || (next === undefined) === (delta === undefined)) throw badResponse('Outlook이 수신 위치 없이 답했습니다.');
      return {
        items: page.value.map((value) => ({
          removed: value?.['@removed'] ? String(value['@removed'].reason || 'deleted') : null,
          // Microsoft may describe a change with only the fields that changed.
          fields: Object.keys(value || {}),
          message: mapMessage(value),
        })),
        nextLink: next === undefined ? null : trustedLink(next),
        deltaLink: delta === undefined ? null : trustedLink(delta),
      };
    },

    // One page of one conversation, oldest first once the caller sorts them.
    async conversationPage(user, threadId, link = null) {
      const { status, data } = await get(link === null ? conversation(config, user, threadId) : trustedLink(link), { prefer: 'outlook.body-content-type=text' });
      if (status !== 200) throw failure(status, data, config.clientSecret);
      const page = collection(data);
      if (!page) throw badResponse();
      const next = page['@odata.nextLink'];
      return {
        messages: page.value.map((value) => mapMessage(value, { body: true })),
        nextLink: typeof next === 'string' ? trustedLink(next) : null,
      };
    },

    // The attachments of one message, read only when someone asks for them.
    async attachments(user, messageId) {
      const url = new URL(`${userPath(user)}/messages/${encodeURIComponent(messageId)}`);
      url.searchParams.set('$select', 'conversationId,attachments');
      const { status, data } = await get(url.toString());
      if (status !== 200) throw failure(status, data, config.clientSecret);
      if (typeof data?.conversationId !== 'string' || !Array.isArray(data.attachments)) throw badResponse();
      return {
        conversationId: data.conversationId,
        attachments: data.attachments.map((item) => ({
          id: String(item.id || ''),
          name: String(item.name || ''),
          contentType: String(item.contentType || ''),
          size: Number(item.size) || 0,
          isInline: item.isInline === true,
          isFile: item['@odata.type'] === '#microsoft.graph.fileAttachment',
        })),
      };
    },

    // The bytes of one file attachment, kept within the limit. `size` is what
    // Microsoft said about it when it listed the attachments; it is believed
    // first, so that a large file is never even started.
    async attachmentContent(user, messageId, attachmentId, size = 0) {
      const tooLarge = () => new GraphError(413, 'GRAPH_ATTACHMENT_TOO_LARGE', '첨부파일이 25MB를 넘어 여기에서는 열 수 없습니다. Outlook에서 확인해 주세요.');
      if (Number(size) > ATTACHMENT_MAX_BYTES) throw tooLarge();
      let response;
      try {
        response = await fetchImpl(`${userPath(user)}/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}/$value`, {
          headers: { authorization: `Bearer ${await accessToken()}` }, signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        if (error?.name === 'TimeoutError' || error?.name === 'AbortError') throw new GraphError(504, 'GRAPH_TIMEOUT', 'Outlook이 시간 안에 응답하지 않았습니다. 다시 시도해 주세요.');
        throw new GraphError(502, 'GRAPH_UNREACHABLE', 'Outlook에 연결하지 못했습니다.', { detail: redact(error?.message || error).slice(0, 300) });
      }
      if (!response.ok) throw failure(response.status, null, config.clientSecret);
      if (Number(response.headers.get('content-length')) > ATTACHMENT_MAX_BYTES) {
        await response.body?.cancel().catch(() => {});
        throw tooLarge();
      }
      const chunks = [];
      let received = 0;
      for await (const chunk of response.body) {
        received += chunk.byteLength;
        if (received > ATTACHMENT_MAX_BYTES) {
          await response.body.cancel().catch(() => {});
          throw tooLarge();
        }
        chunks.push(chunk);
      }
      return Buffer.concat(chunks);
    },
  };
}
