# Agent Mail

Agent Mail is a self-hosted email operations workspace for receiving mail, reviewing inbox threads, generating AI-assisted summaries and draft replies, and operating the queue through a browser UI.

This package is prepared as the GitHub repository root for `https://github.com/younghai/Agent-mail`. It includes the React client, Node.js Mail Server API, Python AI Agent, PostgreSQL/Redis/MinIO Docker runtime, startup scripts, CI, and English deployment documentation.

## Runtime Ports

- React UI: `http://localhost:5000`
- Mail Server API: `http://localhost:5174`
- AI Agent API: `http://localhost:5100`
- PostgreSQL: `localhost:5432`
- Redis: `localhost:6379`
- MinIO API: `localhost:9000`
- MinIO Console: `http://localhost:9001`

## Repository Layout

```text
.
├── client/              # React Router inbox UI and operations workspace
├── mail-server/         # Node.js API, migrations, mail operations, SMTP helpers
├── ai-agent/            # Python FastAPI draft generation and assistant service
├── scripts/             # Docker/local startup and health checks
├── docker-compose.yml   # Full local service runtime
├── package.json         # pnpm workspace commands
├── pnpm-lock.yaml
└── pnpm-workspace.yaml
```

## Service Architecture

```mermaid
flowchart TB
  subgraph Browser["User Surface"]
    user[User]
    ui[React Client<br/>localhost:5000]
  end

  subgraph Backend["Application Services"]
    api[Mail Server API<br/>Node.js / Express<br/>localhost:5174]
    agent[AI Agent<br/>Python / FastAPI<br/>localhost:5100]
  end

  subgraph Data["State and Infrastructure"]
    pg[(PostgreSQL<br/>mailboxes, emails, threads, drafts, tasks)]
    redis[(Redis Streams<br/>email events and AI queue)]
    minio[(MinIO / S3<br/>attachments)]
  end

  subgraph External["External Integrations"]
    smtp[SMTP / Webhook Mail Ingestion]
    llm[OpenAI-compatible LLM]
  end

  user --> ui
  ui -->|REST API with local service token| api
  smtp -->|incoming email| api
  api --> pg
  api --> redis
  api --> minio
  api -->|draft/chat request| agent
  agent --> pg
  agent --> redis
  agent --> llm
```

## Mail Agent Workflow

```mermaid
sequenceDiagram
  participant Sender as Sender
  participant API as Mail Server API
  participant DB as PostgreSQL
  participant Queue as Redis Stream
  participant Agent as AI Agent
  participant LLM as LLM Provider
  participant UI as React UI
  participant User as User

  Sender->>API: Inbound SMTP or webhook email
  API->>DB: Store mailbox, folder, email, thread, attachment metadata
  API->>Queue: Publish new_email event
  Agent->>Queue: Consume email event
  Agent->>DB: Load thread context
  Agent->>LLM: Generate summary or reply draft
  Agent->>DB: Save draft and usage metadata
  User->>UI: Open inbox and selected thread
  UI->>API: Request email detail, timeline, tasks, draft candidates
  API->>UI: Return mail and agent outputs
```

## User Flow

```mermaid
flowchart LR
  inbox[Open Inbox] --> list[Review Mail List]
  list --> detail[Open Thread Detail]
  detail --> summary[Read AI Summary]
  summary --> timeline[Review Timeline and Tasks]
  timeline --> draft[Review Reply Draft]
  draft --> decision{Human Decision}
  decision --> approve[Approve Draft]
  decision --> edit[Request or Apply Edits]
  decision --> hold[Keep for Review]
```

## Quick Start With Docker

```bash
cp .env.example .env
pnpm install
pnpm build
scripts/start-docker.sh
```

Open the UI:

```text
http://localhost:5000/
```

Run health checks:

```bash
scripts/healthcheck.sh
```

## Local Development Without Docker

Local development requires PostgreSQL and Redis to already be available.

```bash
cp .env.example .env
pnpm install
scripts/start-local.sh
```

Useful workspace commands:

```bash
pnpm build
pnpm typecheck
pnpm test
pnpm dev:client
pnpm dev:api
```

## Configuration

Update `.env` before real use:

- `LOCAL_SERVICE_TOKEN`
- `ADMIN_EMAILS`
- `TEAM_DOMAIN` and `POLICY_AUD` (required for production administrator identity)
- `APP_DOMAINS`
- `WEBHOOK_SECRET`
- `OPENAI_API_KEY`
- `POSTGRES_PASSWORD`
- `S3_ACCESS_KEY`
- `S3_SECRET_KEY`

Do not commit `.env`.

### Outlook intake and the four request steps (Replit production build)

The production launcher (`scripts/start-production.sh`, built by `scripts/build-replit.sh`) can read the Inbox of a Microsoft 365 mailbox and run four steps on a customer conversation: Summarize, Draft Reply, Check Request, Prepare Campaign. Each step saves a result with its change timeline, the passages of the original messages it rests on, and to-dos. A Check Request or Prepare Campaign result can be sent up for internal approval and decided by a second login. The Operations page shows the saved results, the request categories, the approval states and the token usage per step and model, with a CSV. Nothing is sent, published or deployed by a step or by a decision.

**Schema.** The production launcher does not change the database. Apply the migration once, from the Replit shell, before publishing a build that includes it:

```bash
pnpm --dir github-version exec node mail-server/src/migrate.js
```

`migrations/008_request_pipeline.sql` adds four tables and columns to existing ones. It rewrites no row.

**Microsoft 365.** Register an application in Microsoft Entra and grant the application permission `Mail.Read` with admin consent. The mailbox is the one the application reads; create it in the app with its address (for example `insider@bizmatrixx.com`). Only the Inbox listing is indexed; a message body is read when its conversation is opened.

**Replit Secrets.**

| Secret | Required | Meaning |
| --- | --- | --- |
| `GRAPH_TENANT_ID`, `GRAPH_CLIENT_ID`, `GRAPH_CLIENT_SECRET` | for Outlook | The Entra application above. |
| `GRAPH_SYNC_MINUTES` | no | Reads the Inbox on this schedule. Without it, mail is read when the administrator asks for it in Settings, or when an empty Inbox offers to. |
| `GRAPH_BOOTSTRAP_DAYS` | no | Days of Inbox the first read covers: 1 to 30, 7 by default. |
| `GRAPH_MAX_PAGES`, `GRAPH_PAGE_SIZE` | no | Pages per read (1 to 10, 4) and messages per page (1 to 100, 50). |
| `INBOX_APPROVER_PASSWORD` | for approvals | The approver's login: at least 16 characters and not the administrator's password. |
| `OPENAI_API_KEY`, `KIMI_API_KEY`, `DEEPSEEK_API_KEY`, `ZAI_API_KEY` | at least one | Keys of the providers a step may call. A provider without a key is listed as having none. |
| `OPENAI_MODEL`, `KIMI_MODEL`, `DEEPSEEK_MODEL`, `ZAI_MODEL` | no | Default model of a provider, in place of `gpt-4o-mini`, `kimi-k3`, `deepseek-flash`, `glm-5.4`. |
| `AI_MONTHLY_BUDGET_USD` | no | Stops a step before a paid call would pass this amount in the month. |
| `AI_PRICE_<PROVIDER>_INPUT_PER_1M`, `AI_PRICE_<PROVIDER>_OUTPUT_PER_1M` | with a budget | Price per million tokens, for example `AI_PRICE_OPENAI_INPUT_PER_1M`. A provider without a price cannot be checked against a budget. |

Keys are read from the environment only. They are not stored in the database and never reach the browser; Settings says which provider has a key and never shows one. In Settings, the administrator chooses the model that the summarizing steps use and the model that Prepare Campaign uses, and can check a connection with one small call.

**Limits.** A result is saved once per conversation, settings and step and is shown again without calling the model. The latest result of a step is the one that can be sent up. A conversation read only in part is not run. Mail is not sent from this build and a campaign is not executed by it.

## API Authentication

Most API routes require:

```text
Authorization: Bearer $LOCAL_SERVICE_TOKEN
```

The service token authenticates the proxy/service, **not a user**. Production
admin access also requires a signed Cloudflare Access JWT in
`cf-access-jwt-assertion`. The mail server verifies its signature, issuer,
audience, subject and expiration using `TEAM_DOMAIN` (the HTTPS Access team URL
or certs URL) and `POLICY_AUD`. Only the verified JWT's email is compared with
`ADMIN_EMAILS`; plain email identity headers are ignored and stripped by the
standalone proxy. Forward the signed assertion from Access to the mail server.
Missing user identity cannot read admin data or perform admin-only writes.
Verified non-admin teammates retain the existing viewer permissions.

Without Access configuration, local development uses the fixed identity
`local-admin@example.local`; an empty admin allowlist grants that local identity
admin access. Caller headers cannot select another local identity. Keep this
development mode private and use `NODE_ENV=production` plus Access configuration
for production. A production-built Worker no longer bypasses Access based on a
localhost URL; use the development build for local-only access.

Readiness routes are public:

```bash
curl http://localhost:5174/ready
curl http://localhost:5100/ready
```

Authenticated mailbox check:

```bash
source .env
curl -H "Authorization: Bearer $LOCAL_SERVICE_TOKEN" \
  http://localhost:5174/api/v1/mailboxes
```

## Release Updates Included

- English README prepared for GitHub publication.
- Mermaid service architecture, mail agent workflow, and user flow diagrams.
- Docker and local startup paths documented.
- Runtime ports and service responsibilities documented.
- GitHub Actions CI included for Mail Server, React client, Python AI Agent, and secret hygiene.
- Source package hygiene enforced through `.gitignore`.

## Verification Commands

```bash
bash -n scripts/start-docker.sh scripts/start-local.sh scripts/healthcheck.sh
docker-compose config
pnpm --filter agentic-inbox-mail-server test
pnpm --filter @agent-mail/client typecheck
pnpm build
```

## GitHub Push

This folder is already configured for:

```text
https://github.com/younghai/Agent-mail.git
```

Suggested publish flow:

```bash
git status
git add .
git commit -m "Document Agent Mail service flow"
git push origin main
```
