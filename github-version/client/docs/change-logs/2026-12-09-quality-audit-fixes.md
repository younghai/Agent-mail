# 2026-12-09 — Quality audit fixes (client and server boundary)

## Scope

The fixes that came out of the repository-wide quality audit of 2026-12-09:
data loss in the task page and the composer, error states that looked like
success or loading, read-only gating for the approver login, stale search
caches, the agent panel crossing mailboxes, mobile/accessibility gaps, and the
server-side defects the same audit found (mandatory fixtures, legacy approval
guards, the Docker module path, the AI claim race, search folder case, and a
few write paths).

## User journey or operational reason

- An operator opening a task and pressing **Save notes** without typing erased
  the note that was already there. A note cleared on purpose snapped back.
- Escape, the X, or **Discard** closed a half-written reply without asking,
  and a discarded new message came back on the next compose. The last second
  of typing before a refresh was also lost.
- A deleted or unreachable email showed an endless skeleton; a failed unread
  list showed "Inbox Zero!"; a failed cost read showed `$0.00` as fact; a 30 s
  timeout surfaced the browser's raw abort sentence.
- The approver (read-only) login saw Reply, Star, Move, Delete and draft
  actions that the server refuses with 403.
- Marking a message read from search left the search rows stale.
- The agent panel kept the previous mailbox's chat session when the operator
  moved to another mailbox, and its Analysis tab was a dead end.
- On a phone, row actions existed only on hover; wide admin tables clipped;
  the composer dialog had no focus trap, initial focus, or focus restore.
- The migration/baseline story could silently adopt a half-applied schema, and
  the Docker image could not start because the server imported a client file.

## Applied changes

### Client

- `routes/admin-task.tsx`: notes are a draft over the loaded value; Save is
  disabled until changed, and cannot wipe an existing note.
- `hooks/useComposeForm.ts`, `components/ComposePanel.tsx`,
  `components/ComposeDialog.tsx`, `hooks/useUIStore.ts`,
  `hooks/useDraftAutosave.ts`: dirty tracking (`composeDirty`), confirm before
  discarding, discard clears the local snapshot, autosave covers reply/forward
  under their own slot, and a pagehide/visibility flush keeps the last second.
  The dialog traps Tab, restores focus and page scroll, and asks the panel to
  close. Global Escape no longer closes a composer.
- `components/EmailPanel.tsx`, `email-panel/EmailPanelToolbar.tsx`,
  `components/InboxZeroCard.tsx`, `routes/inbox-zero.tsx`: an error state with
  retry instead of a skeleton; archive/delete advance only on success, delete
  confirms, and the approver sees no write actions.
- `routes/mailbox-admin-sla.tsx`: an overdue item opens the conversation by
  address (`?email=`), which survives the list's panel reset.
- `routes/admin-cost.tsx`, `routes/admin.tsx`, `routes/home.tsx`: explicit
  load/error states, a failed-config retry, inline task-form validation, and
  scrollable admin tables.
- `services/api.ts`: a timeout is an `ApiError` in Korean, not a raw abort.
- `root.tsx`, `lib/mutation-errors.ts`: one toast for mutations that would
  otherwise fail silently; `lang="ko"`.
- `queries/emails.ts`: search caches are patched and invalidated with list
  caches; the dead `threaded=true` request is no longer sent.
- `components/AgentPanel.tsx`, `hooks/useUIStore.ts`: chat state resets on a
  mailbox change; the always-empty Analysis tab is gone.
- `components/EmailIframe.tsx`: no top navigation from an email, no referrer.
- `routes/mailbox.tsx`, `routes/email-list.tsx`: the drawer closes on Escape
  and is a labelled modal; row actions are reachable without hover.
- `components/MailboxSplitView.tsx`: the compose-over-thread layout has
  definite pane heights.

### Server

- `tests/e2e/fixtures.js` and the e2e assertions: fixture mail is relative to
  the run, not fixed December dates that fall out of the seven-day intake
  window.
- `src/routes/compat.js`: the legacy draft approval takes its actor from the
  verified login, records the submitter, refuses self-approval, and refuses a
  decision on a draft that was never submitted.
- `src/routes/request-pipeline.js`: a claim is scoped by actor and claim
  moment (`generated_at::text`); a failed run can no longer delete or complete
  another actor's takeover.
- `src/lib/search.js`: a folder name is compared in the stored case.
- `src/lib/send-mail.js`, `src/index.js`, `src/routes/compat.js`: one send and
  store path; `POST /emails` now actually sends in the development/Docker
  build instead of answering `status: 'sent'` without a call.
- `src/index.js`: AI proxy calls have timeouts, webhook secret comparison is
  timing-safe and required outside local development, CORS refusal is a
  browser refusal rather than a 500, JSON bodies are bounded, the list query
  aggregates thread figures once, admin lists are bounded, and the default
  port matches the Replit launcher (5000).
- `src/lib/production-web.js`: per-credential scrypt salts and a global login
  attempt ceiling alongside the per-address one.
- `src/lib/admin-auth.js`: a verified Access account not named in
  `ADMIN_EMAILS` is not an actor.
- `src/routes/graph-mail.js`: `</style` cannot escape the review page's style
  element. `src/routes/graph-intake.js`: the Outlook status needs a reader role.
- `src/lib/campaign-demo.js`, `src/lib/campaign-email-content.js`: the server
  owns its copy of the sample-campaign modules, so the Docker image starts
  without the client tree; a test fails if the copies drift.
- `src/migrations.js`: "already exists" is adopted only with
  `MIGRATION_BASELINE=true`; `src/repair-admin-schema.js` is deleted;
  `src/verify-schema.js` and `verify:schema` name missing tables/columns.
- `src/seed.js`: refuses to seed a production deployment.
- `Dockerfile`, `docker-compose.yml`: the image default port is 5000, and
  Compose names 8080 explicitly.

## Explicit non-changed areas

- The Cloudflare Workers tree and its deployment config are preserved.
- `index.js` and `admin.tsx` were not split into modules; the audit's larger
  refactors (god-file split, selector subscriptions, a client design-system
  pass, full Korean copy) remain follow-ups. The behavioral defects those files
  carried were fixed in place.
- No emails are sent and no AI service is connected in the Replit production
  build; the send/AI gates are unchanged.
- The demo data flag (`VITE_ADMIN_DEMO_DATA`) is still opt-in; only its banner
  copy changed.
- The deletion flow still deletes without a trash step (now confirmed in Inbox
  Zero too).

## Verification performed

- `pnpm typecheck`: passed.
- Client unit tests: 242 passed.
- mail-server unit + contract + e2e against a throwaway PostgreSQL 15:
  114 passed, 0 failed, 0 skipped (including the new fixture-relative intake
  runs, the legacy approval guard, the folder-name search, and the vendored
  sample-module check).
- `scripts/build-replit.sh`: passed.
- `node src/verify-schema.js` against the migrated test database: 16 tables
  and 7 columns present.
- Reproduced before fixing: the intake suite failed 8 tests on 2026-12-09
  because fixed fixture dates fell outside the seven-day window; after the
  relative dates the same suite passes.
