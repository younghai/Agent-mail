import express from 'express';
import { createHash, createHmac, randomBytes, scrypt, scryptSync, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { existsSync } from 'node:fs';
import { extname, join } from 'node:path';
import { loginPage } from './login-page.js';

const SESSION_SECONDS = 8 * 60 * 60;
const COOKIE = '__Host-agent-mail';
const hash = value => createHash('sha256').update(value).digest('hex');
const deriveKey = promisify(scrypt);
const safe = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

export function createSessionStore(query) {
  return {
    async allowAttempt(key, limit = 10) {
      const { rows } = await query(`
        INSERT INTO inbox_login_limits (key_hash, attempts, resets_at)
        VALUES ($1, 1, NOW() + INTERVAL '15 minutes')
        ON CONFLICT (key_hash) DO UPDATE SET
          attempts = CASE WHEN inbox_login_limits.resets_at <= NOW() THEN 1 ELSE inbox_login_limits.attempts + 1 END,
          resets_at = CASE WHEN inbox_login_limits.resets_at <= NOW() THEN NOW() + INTERVAL '15 minutes' ELSE inbox_login_limits.resets_at END
        RETURNING attempts`, [key]);
      return Number(rows[0].attempts) <= limit;
    },
    async create(tokenHash, version) {
      await query(`INSERT INTO inbox_web_sessions (token_hash, credential_version, expires_at)
        VALUES ($1, $2, NOW() + INTERVAL '8 hours')`, [tokenHash, version]);
      // Request-driven cleanup works across autoscaling instances.
      await query('DELETE FROM inbox_web_sessions WHERE expires_at <= NOW()');
      await query('DELETE FROM inbox_login_limits WHERE resets_at <= NOW()');
    },
    async credentialOf(tokenHash) {
      const { rows } = await query('SELECT credential_version FROM inbox_web_sessions WHERE token_hash = $1 AND expires_at > NOW()', [tokenHash]);
      return rows[0]?.credential_version || '';
    },
    async has(tokenHash, version) {
      const { rows } = await query(`SELECT 1 FROM inbox_web_sessions
        WHERE token_hash = $1 AND credential_version = $2 AND expires_at > NOW()`, [tokenHash, version]);
      return rows.length > 0;
    },
    async remove(tokenHash) {
      await query('DELETE FROM inbox_web_sessions WHERE token_hash = $1', [tokenHash]);
    },
  };
}

export function registerProductionWeb(app, {
  store, clientDir, password = '', approverPassword = '', sessionSecret = '',
}) {
  if (sessionSecret.length < 32) throw new Error('SESSION_SECRET must contain at least 32 characters');
  if (!existsSync(join(clientDir, 'index.html'))) throw new Error('Replit SPA build is missing. Run scripts/build-replit.sh first.');
  const configured = password.length >= 16 && password.length <= 1024;
  // Each credential gets its own salt, so two passwords are not comparable
  // under one hash even if the shared session secret is known.
  const saltOf = (name) => `${sessionSecret}:${name}`;
  const expected = configured ? scryptSync(password, saltOf('admin'), 32) : null;
  const version = createHmac('sha256', sessionSecret).update(`inbox-password:${password}`).digest('hex');
  // A second, separate credential for the person who decides approvals. It must
  // not be the administrator's: the one who submits must not be the one who decides.
  const approverConfigured = configured && approverPassword.length >= 16 && approverPassword.length <= 1024 && approverPassword !== password;
  const approverExpected = approverConfigured ? scryptSync(approverPassword, saltOf('approver'), 32) : null;
  const approverVersion = approverConfigured ? createHmac('sha256', sessionSecret).update(`inbox-approver-password:${approverPassword}`).digest('hex') : '';
  const ipKey = ip => createHmac('sha256', sessionSecret).update(`login:${ip}`).digest('hex');
  const cookieOptions = { httpOnly: true, secure: true, sameSite: 'lax', path: '/' };
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use((_req, res, next) => {
    res.set({
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin',
      'X-Robots-Tag': 'noindex, nofollow',
    });
    next();
  });

  function readToken(req) {
    const entry = (req.headers.cookie || '').split(';').map(v => v.trim()).find(v => v.startsWith(`${COOKIE}=`));
    const token = entry?.slice(COOKIE.length + 1) || '';
    return /^[a-f0-9]{64}$/.test(token) ? token : '';
  }
  // The one change that is the approver's: a decision on a submission.
  const DECISION = /^\/api\/v1\/mailboxes\/[^/]+\/ai\/approvals\/[^/]+\/decide$/;
  // Which login a session was made with: 'admin', 'approver', or nothing.
  async function credential(req) {
    const token = readToken(req);
    if (!token) return null;
    const made = await store.credentialOf(hash(token));
    if (configured && made === version) return 'admin';
    if (approverConfigured && made === approverVersion) return 'approver';
    return null;
  }
  async function authenticated(req) {
    return Boolean(await credential(req));
  }
  function sameOrigin(req, res, next) {
    // No state-changing cookie-authenticated requests from other sites.
    if (req.get('origin') !== `https://${req.get('host')}` || req.get('sec-fetch-site') === 'cross-site') {
      return res.status(403).json({ success: false, error: { code: 'INVALID_ORIGIN', message: 'Same-origin request required' } });
    }
    next();
  }
  function showLogin(res, status = 200, message = '') {
    res.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'self' https://replit.com https://*.replit.com");
    return res.status(status).type('html').send(loginPage({ configured, approver: approverConfigured, message }));
  }
  // `login` says which of the two logins this session is, so the page knows what to offer.
  app.get('/auth/session', safe(async (req, res) => res.json({ authenticated: await authenticated(req), configured, approverConfigured, login: await credential(req) })));
  app.get('/auth/login', safe(async (req, res) => {
    if (await authenticated(req)) return res.redirect(303, '/');
    return showLogin(res);
  }));
  app.post('/auth/login', sameOrigin, express.urlencoded({ extended: false, limit: '4kb' }), safe(async (req, res) => {
    if (!configured) return showLogin(res, 503);
    // One address may try ten times in fifteen minutes; all addresses together
    // may try sixty, so a distributed guess against the one shared password
    // meets a ceiling too.
    const perAddress = await store.allowAttempt(ipKey(req.ip || 'unknown'));
    const global = await store.allowAttempt(ipKey('all-addresses'), 60);
    if (!perAddress || !global) {
      res.set('Retry-After', '900');
      return showLogin(res, 429, '로그인 시도가 너무 많습니다. 15분 후 다시 시도하세요.');
    }
    const asApprover = req.body?.as === 'approver';
    if (asApprover && !approverConfigured) return showLogin(res, 503);
    const input = typeof req.body?.password === 'string' ? req.body.password : '';
    const wanted = asApprover ? approverExpected : expected;
    if (!input || input.length > 1024 || !timingSafeEqual(wanted, await deriveKey(input, saltOf(asApprover ? 'approver' : 'admin'), 32))) {
      return showLogin(res, 401, '비밀번호를 확인해 주세요.');
    }
    const old = readToken(req);
    if (old) await store.remove(hash(old));
    const token = randomBytes(32).toString('hex');
    await store.create(hash(token), asApprover ? approverVersion : version);
    res.cookie(COOKIE, token, { ...cookieOptions, maxAge: SESSION_SECONDS * 1000 });
    return res.redirect(303, '/');
  }));
  app.post('/auth/logout', sameOrigin, safe(async (req, res) => {
    const token = readToken(req);
    if (token) await store.remove(hash(token));
    res.clearCookie(COOKIE, cookieOptions);
    return res.redirect(303, '/auth/login');
  }));

  // These are bundled, non-private campaign example photos, never uploaded
  // attachments. Opaque email iframes cannot send SameSite session cookies.
  app.use('/campaign-examples', express.static(join(clientDir, 'campaign-examples'), {
    index: false, dotfiles: 'deny', redirect: false,
  }));
  app.use(safe(async (req, res, next) => {
    if (['/health', '/ready'].includes(req.path)) return next();
    if (!await authenticated(req)) {
      if (/^\/(?:api|agents)(?:\/|$)/i.test(req.path)) {
        return res.status(401).json({ success: false, error: { code: 'LOGIN_REQUIRED', message: 'Administrator login required' } });
      }
      return showLogin(res);
    }
    // Identity is assigned only after a database-backed session was verified.
    // Authorization and identity headers never grant access in this mode.
    // The approver reads everything and decides submissions; editing and submitting are not theirs.
    const login = await credential(req);
    res.locals.adminActor = login === 'approver'
      ? { email: 'inbox-approver@replit.local', role: 'viewer', canApprove: true }
      : { email: 'inbox-admin@replit.local', role: 'admin' };
    // The approver changes one thing, a decision on a submission someone else sent up.
    // Every other route that changes anything, old or new, refuses that login here.
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      return sameOrigin(req, res, () => {
        if (login === 'approver' && !DECISION.test(req.path)) {
          return res.status(403).json({ success: false, error: { code: 'READ_ONLY_LOGIN', message: '승인권자는 읽고 결정만 할 수 있습니다. 편집과 상신은 관리자 로그인에서 합니다.' } });
        }
        next();
      });
    }
    next();
  }));
  app.get('/auth/logout', (_req, res) => res.type('html').send(loginPage({ configured, logout: true })));
  app.use((req, res, next) => {
    const path = req.path.toLowerCase();
    // Every route that delivers mail: new send, SMTP send, reply, forward.
    if (req.method === 'POST' &&
        /^\/api\/v1\/mailboxes\/[^/]+\/emails(?:\/(?:send|[^/]+\/(?:reply|forward)))?\/?$/.test(path)) {
      return res.status(403).json({ success: false, error: { code: 'SENDING_DISABLED', message: '메일 발송은 활성화되지 않았습니다. 초안으로 저장해 주세요.' } });
    }
    // The Python AI agent and mail intake are deliberately not started by this
    // production launcher, so the routes that need them refuse here. The four
    // request steps call the AI provider from this process and are not among them.
    if (/^\/agents(?:\/|$)/.test(path) ||
        /^\/api\/v1\/mailboxes\/[^/]+\/(?:ai\/(?:chat|draft)|agent-feedback(?:\/|$)|test-autodraft$)/.test(path) ||
        path === '/api/v1/admin/agent-usage' ||
        path.startsWith('/api/v1/webhooks/') || path.startsWith('/api/v1/inbound')) {
      return res.status(503).json({ success: false, error: { code: 'SERVICE_NOT_CONFIGURED', message: '이 운영 환경에는 실제 AI 및 메일 수신 서비스가 연결되지 않았습니다.' } });
    }
    next();
  });
  const staticFiles = express.static(clientDir, { index: false, dotfiles: 'deny', redirect: false });
  app.use((req, res, next) => {
    if (!['GET', 'HEAD'].includes(req.method) || /^\/(?:api|agents|auth|health|ready)(?:\/|$)/i.test(req.path)) return next();
    return staticFiles(req, res, (err) => {
      if (err) return next(err);
      if (extname(req.path)) return res.sendStatus(404);
      return res.sendFile(join(clientDir, 'index.html'));
    });
  });
}
