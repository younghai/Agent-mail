// Local stand-ins for the two outside services the server talks to. Each speaks
// the other side's documented wire format over real HTTP, so the server's own
// request and parsing code runs unchanged. No real provider is ever called.
import { createServer } from 'node:http';
import { once } from 'node:events';

const listen = async (handler) => {
  const requests = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      const type = String(req.headers['content-type'] || '');
      const sent = { method: req.method, url: req.url, headers: req.headers, body: null, form: null, raw: body };
      if (type.startsWith('application/json') && body) sent.body = JSON.parse(body);
      if (type.startsWith('application/x-www-form-urlencoded')) sent.form = Object.fromEntries(new URLSearchParams(body));
      requests.push(sent);
      // A script may take its time, as a provider that is still thinking.
      Promise.resolve().then(() => handler(sent, res)).catch(() => answer(res, 500, { error: { message: 'stub failed' } }));
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    requests,
    close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }),
  };
};

const answer = (res, status, body) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};

// An OpenAI-compatible chat completions endpoint. `script` receives the
// request body and returns the assistant's content, or `{ status, body }` to answer with a failure.
export async function startProviderStub(script = () => '{"ok":true}') {
  const state = { script };
  const stub = await listen(async (sent, res) => {
    const result = await state.script(sent.body);
    if (result && result.status) return answer(res, result.status, result.body);
    const prompts = sent.body.messages.map((message) => message.content).join('\n');
    answer(res, 200, {
      model: 'stub-model', choices: [{ message: { content: result }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 120 + prompts.length % 50, completion_tokens: 40 + String(result).length % 50 },
    });
  });
  return { ...stub, setScript: (next) => { state.script = next; } };
}

// Microsoft's identity token endpoint and the mail of one mailbox: the Inbox's
// changes since a cursor, the messages of one conversation, and attachments.
// A delta round has two shapes here, as it does at Microsoft: a first read
// lists what is in the folder from a moment on, in pages when there is more
// than `pageSize`; every later read answers only with what changed since.
// `pageSize` is how many messages one page of the Inbox listing carries;
// `conversationPageSize` is the same for a conversation.
export async function startGraphStub({ messages = [], pageSize = messages.length || 50, conversationPageSize = 1000 } = {}) {
  const state = { messages, pageSize, conversationPageSize, token: null, fail: null, hang: false, changes: new Map(), attachments: {}, bytes: {} };
  // Each Inbox is its own, as it is at Microsoft: mail that came for one address is neither listed nor waiting for another.
  const addressOf = (message) => message.toRecipients[0].emailAddress.address;
  const addressRead = (path) => decodeURIComponent(/\/users\/([^/]+)\//.exec(path)[1]);
  const json = (res, status, body) => answer(res, status, body);
  const notFound = (res) => json(res, 404, { error: { code: 'ErrorItemNotFound', message: 'The specified object was not found in the store.' } });
  // What the Inbox index sees: everything about a message but its body.
  const indexed = (message) => { const { body, ...rest } = message; return rest; };
  const byTime = (direction) => (left, right) => (left.receivedDateTime < right.receivedDateTime ? direction : -direction);
  const stub = await listen((sent, res) => {
    // Hanging: the request is taken and never answered, as a stalled service would.
    if (state.hang) return;
    const url = new URL(sent.url, 'http://stub.local');
    if (sent.method === 'POST' && /\/oauth2\/v2\.0\/token$/.test(url.pathname)) {
      return state.token ? json(res, state.token.status, state.token.body)
        : json(res, 200, { token_type: 'Bearer', expires_in: 3599, access_token: 'stub-graph-token' });
    }
    if (state.fail) return json(res, state.fail.status, state.fail.body);
    if (sent.method !== 'GET' || !/^\/v1\.0\/users\/[^/]+\//.test(url.pathname)) return notFound(res);
    // The link for the page after this one carries what this one asked.
    const link = (params) => {
      const next = new URL(stub.baseUrl + url.pathname);
      for (const [key, value] of [...url.searchParams, ...Object.entries(params)]) next.searchParams.set(key, value);
      return next.toString();
    };
    const deltaPage = (items, more) => json(res, 200, { value: items, ...(more
      ? { '@odata.nextLink': link({ $skiptoken: 'rest' }) }
      : { '@odata.deltaLink': link({ $deltatoken: 'round-done' }) }) });

    const delta = /\/mailFolders\/([^/]+)\/messages\/delta$/.exec(url.pathname);
    if (delta) {
      if (delta[1] !== 'inbox') return notFound(res);
      const address = addressRead(url.pathname);
      if (url.searchParams.has('$deltatoken')) {
        const changes = state.changes.get(address) || [];
        state.changes.set(address, []);
        return deltaPage(changes, false);
      }
      const ge = /receivedDateTime ge (\S+)/.exec(url.searchParams.get('$filter') || '');
      const sorted = state.messages
        .filter((message) => message.folder !== 'sent' && addressOf(message) === address && (!ge || message.receivedDateTime >= ge[1]))
        .sort(byTime(1));
      const rest = url.searchParams.has('$skiptoken');
      const shown = rest ? sorted.slice(state.pageSize) : sorted.slice(0, state.pageSize);
      const more = !rest && sorted.length > state.pageSize;
      if (!more) state.changes.set(address, []);
      return deltaPage(shown.map(indexed), more);
    }

    const conversation = /\/messages$/.exec(url.pathname);
    if (conversation) {
      const id = /^conversationId eq '(.*)'$/.exec(url.searchParams.get('$filter') || '');
      if (!id) return json(res, 400, { error: { code: 'ErrorInvalidProperty', message: 'The filter is not allowed.' } });
      const sorted = state.messages.filter((message) => message.conversationId === id[1].replaceAll("''", "'"))
        .sort(byTime(-1));
      const next = new URL(stub.baseUrl + url.pathname);
      for (const key of ['$select', '$filter', '$top']) next.searchParams.set(key, url.searchParams.get(key));
      const size = state.conversationPageSize;
      // The page after this one starts where this one ended; the token names that place.
      const offset = Number(url.searchParams.get('$skiptoken') || 0);
      const shown = sorted.slice(offset, offset + size);
      return json(res, 200, { value: shown, ...(offset + size < sorted.length ? { '@odata.nextLink': `${next}&$skiptoken=${offset + size}` } : {}) });
    }

    const value = /\/messages\/([^/]+)\/attachments\/([^/]+)\/\$value$/.exec(url.pathname);
    if (value) {
      const known = (state.attachments[value[1]] || []).some((item) => item.id === value[2]);
      const bytes = known ? state.bytes[value[2]] || Buffer.alloc(0) : null;
      if (!bytes) return notFound(res);
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': String(bytes.byteLength) });
      return res.end(bytes);
    }
    const one = /\/messages\/([^/]+)$/.exec(url.pathname);
    if (one && url.searchParams.get('$select') === 'conversationId,attachments') {
      const message = state.messages.find((item) => item.id === one[1]);
      if (!message) return notFound(res);
      return json(res, 200, { conversationId: message.conversationId, attachments: state.attachments[one[1]] || [] });
    }
    return notFound(res);
  });
  return {
    ...stub,
    // Starts the folder over: what a first read lists, and nothing changed yet.
    setMessages: (next) => { state.messages = next; state.changes.clear(); },
    // A message that arrives, or changes, after the first read: the next round lists it.
    add: (message) => {
      state.messages = state.messages.filter((item) => item.id !== message.id).concat(message);
      const address = addressOf(message);
      state.changes.set(address, [...(state.changes.get(address) || []).filter((item) => item.id !== message.id), indexed(message)]);
    },
    remove: (id, reason = 'deleted') => {
      const gone = state.messages.find((item) => item.id === id);
      state.messages = state.messages.filter((item) => item.id !== id);
      if (gone) state.changes.set(addressOf(gone), [...(state.changes.get(addressOf(gone)) || []).filter((item) => item.id !== id), { id, '@removed': { reason } }]);
    },
    setConversationPageSize: (size) => { state.conversationPageSize = size; },
    // A message that has attachments says so in its listing, the way Microsoft's own does.
    attach: (messageId, attachments, bytes = {}) => {
      state.attachments[messageId] = attachments;
      state.bytes = { ...state.bytes, ...bytes };
      state.messages = state.messages.map((message) => (message.id === messageId ? { ...message, hasAttachments: attachments.length > 0 } : message));
    },
    tokenAnswers: (status, body) => { state.token = { status, body }; },
    failWith: (status, body) => { state.fail = { status, body }; },
    hang: () => { state.hang = true; },
    clear: () => { state.fail = null; state.token = null; state.hang = false; },
  };
}

// One message as Graph writes it. `folder: 'sent'` marks one this mailbox sent.
export function graphMessage({ id, conversationId = `conv-${id}`, internetMessageId = `<${id}@lg.com>`, subject, from, name = '', to = 'insider@bizmatrixx.com', receivedDateTime, text, ...extra }) {
  return {
    id, conversationId, internetMessageId, subject,
    from: { emailAddress: { name, address: from } },
    toRecipients: [{ emailAddress: { address: to } }], ccRecipients: [],
    receivedDateTime, body: { contentType: 'text', content: text }, bodyPreview: text.slice(0, 255), hasAttachments: false, isRead: false, ...extra,
  };
}
