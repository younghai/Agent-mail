# 2026-12-04 Outlook intake, the four request steps, internal approval, reports and usage

## Scope

- The build that reads Microsoft 365 (`VITE_REPLIT_PRODUCTION`): `app/routes/email-list.tsx`, `app/components/EmailPanel.tsx`, `app/components/email-panel/*`, `app/components/request-steps/*` (new), `app/components/operations/*` (new), `app/components/settings/*` (new), `app/routes/admin.tsx`, `app/routes/admin-task.tsx`, `app/routes/settings.tsx`, `app/components/Sidebar.tsx`, `app/lib/pipeline.ts` (new), `app/queries/pipeline.ts` (new), `app/types/pipeline.ts` (new), `app/services/api.ts`, `app/lib/utils.ts`.
- On the mail server: `src/routes/graph-intake.js`, `graph-mail.js`, `request-pipeline.js`, `ai.js`, `ai-approvals.js`, `ai-reports.js`, `sample-campaigns.js`, `src/lib/graph.js`, `graph-store.js`, `request-pipeline.js`, `ai.js`, `ai-cards.js`, `report-range.js`, `admin.js`, `production-web.js`, `migrations/008_request_pipeline.sql`.
- Branch `request-pipeline`, on top of `sidebar-operations-hub`. Nothing is committed yet.
- Source of change: the owner's request of 2026-12-04, with the reference folder `insider-automation` as the functional design (delta intake with a checkpoint, a conversation read whole when it is opened, one saved result per conversation, settings and step, internal approval by someone else, reports and usage in Korean standard time).

## User journey or operational reason

The Inbox of `insider@bizmatrixx.com` is read from Microsoft 365. An operator opens a customer conversation and runs four steps on it: Summarize, Draft Reply, Check Request, Prepare Campaign. Each step saves a result that keeps the change timeline, the passages of the original messages it rests on (and says which quotes it could not find), and to-dos for the person in charge. Check Request and Prepare Campaign results can be sent up for internal approval; a second login, the approver, reads them with the original conversation and approves or rejects them with a reason. The Operations page shows the saved results, the request categories, the approval states, the token usage per step and model, and the customers by domain, with a CSV of the usage. In Settings, the administrator sees whether Outlook is connected, chooses the model each kind of step calls among OpenAI, Kimi, DeepSeek and Z.ai, and checks the connection.

Until this change the build could not read Outlook, had no steps on a conversation, and offered no approval, no usage and no per-customer view. Its Inbox offered nine sample campaigns instead.

## Applied changes

| Area | Change | Reason |
| --- | --- | --- |
| Inbox intake | A delta query per mailbox with a stored checkpoint: the Inbox listing is indexed, a message body is read only when its conversation is opened. A first read covers `GRAPH_BOOTSTRAP_DAYS` days. If Microsoft no longer knows the checkpoint, reading stops and the settings card says so; the administrator can read again from the start, and nothing already stored is lost. | The reference design: the listing is cheap and the bodies are read on demand, so opening a conversation again does not raise AI usage. |
| Stored reading position | A place kept from a previous read that is not this account's any more (the server was pointed at another Graph) is handled as a forgotten one: reading stops with `resync_required`, the settings card says to start over, and nothing is asked of the other address. | Before, every read of that mailbox, the scheduled ones too, failed with a message that blamed Outlook. |
| Multi-page read | The reading position moves on with every page a run stores. | A run allowed two pages answered `race_lost` after the first one, because page two began again from page one. Found on the production build; fixed with a test. |
| Conversation view | For mail from Outlook the conversation panel shows the four steps above the messages, the newest result of the chosen step, earlier versions, attachments fetched on demand, and a jump to the message a quote or a timeline entry comes from. The legacy agent bar and its placement switches are not shown for this mail. | The steps are the work; the legacy panel described sending. |
| Saved results | One card per conversation, input, settings and step, never changed. Clicking a step that has a card shows it and does not call the model. The latest card of a step for the conversation as it stands is the one that can be sent up. | The same definition of "latest" in the conversation view and in the approvals. Before, the view preferred the card made with the settings in force while the approvals took the newest; after settings were changed and changed back, the view offered a submission that could never be decided. |
| Running a step again | When the latest card was made with other settings than the ones in force, the conversation says so and offers "run again with the settings in force". A card those settings already made becomes the latest again without a call. | The owner asked for several providers to drive the steps; without this, a saved result could never be remade on an unchanged conversation. |
| Evidence | A quote the step cites is looked up in the message it names. One that is not there is kept and marked as not found in the original. | A quote the model invented must not read as proof. |
| Internal approval | A Check Request result that found a request, or campaign review material, can be sent up. The approver login reads it with the original conversation and approves, or rejects with a reason. A decision is made once. The one who sent it up cannot decide it. A waiting submission for which a newer result was stored is shown as replaced and cannot be decided. | The reference's rule: the one who made the result does not approve it, and an older version is not approved after a newer one exists. |
| Approver login | A second password, `INBOX_APPROVER_PASSWORD`. That login reads everything and decides submissions; every other change, on the routes that came before the steps too, is refused in one place. The interface offers it nothing that changes: no Compose, Inbox Zero or new folder, no mark-as-read, no hand-written customer or task form, no task controls, no save or read-now button; the sidebar says which login it is. It signs in to the Operations page with internal approval open. | The login page promised read and decide; before the guard, the role the login carries was allowed to write on the older routes, including deleting a mailbox. |
| Operations page | Seven sections for this build: dashboard, requests, campaigns, internal approval, reports and usage, customers, work. Each has an empty state that names the next step; all but one offer it as a button. | One page, read in the order of the work. |
| Operations page, mailbox scope | The widgets of the page that came before (queue counts, two charts, the customer list and its forms, the action queue) are counted over every mailbox of the account and are not shown in this build. The work board shows the tasks of the mailbox selected. | Walking a new mailbox through every section showed another mailbox's tasks, customers and counts under sections that were right. |
| Reports and usage | Periods of today, this week, this month and the last 30 days in Korean standard time; saved results by step, requests by category, approval states, tokens per step and model, and a CSV with a byte-order mark so Excel opens it. | The owner asked for a dashboard of the requests and a report; KST is the working day of the agency. |
| Settings | Three cards: the Outlook connection and its state (by the name of a missing secret, never its value), the model each kind of step uses with a connection check, and the approver login with the monthly limit. Keys are deployment secrets and are not shown. | The owner asked for several providers to be set here. The legacy prompt and key fields are not shown in this build. |
| Empty Inbox | Says that nothing was read from Outlook yet, and offers to read now and to open the connection settings. | A real mailbox is not filled with nine sample campaigns. |
| Task page | Shows the request category, opens the original conversation, and goes to the request card a to-do was added under. | A to-do made from a result should lead back to it. |
| Contract test | The route table of the contract suite has 24 rows for the new routes, read from the client's `/api/v1` calls as before. | A route the page calls must answer. |

What it costs: the first read of a conversation waits for Microsoft, and the page says it is reading. A saved result is not remade when the model settings change unless the step is run again on purpose.

## Explicit non-changed areas

- The Cloudflare build: its sidebar, its seven legacy sections, its settings with the key fields, and its Inbox empty state with the sample campaigns. The new interface is behind `capabilities.requestPipeline`.
- Sending mail, running a campaign, publishing anywhere: every step says its result is review material. Nothing is sent or deployed by a step or by a decision.
- The legacy routes and their tests. The sample-campaign workspace keeps its server routes and its tests.
- The rows of the tables that came before; `008_request_pipeline.sql` adds four tables and columns to existing ones (two model columns on mailboxes, `domain` on customers, `category`, `parent_task_id` and `request_thread_id` on tasks, `has_attachments` on emails) and rewrites no row.
- The administrator login and its password. The approver is a second password, not named accounts.
- The account-wide overview, action queue and charts on the server: they are hidden in this build, not made per-mailbox.

## Verification performed

With a throwaway PostgreSQL 15 on `127.0.0.1`, the production bundle built by `scripts/build-replit.sh`, the production launcher, and stand-ins for Microsoft and for the model. Every key and every message in them is invented.

| Check | Result |
| --- | --- |
| Mail server tests, `TEST_DATABASE_URL`, a fresh test database | 103 pass, none skipped (99 before this day's last round; new: a run reads as many pages as it may; the approver's reach; a step run again on purpose; a stored place that is not this account's) |
| Client unit tests | 242 pass (235 before; seven new in `pipeline-labels.test.ts`) |
| `tsc --noEmit` | passes |
| Replit production build | succeeds |
| Cloudflare build and Workers integration tests (local; not in CI) | the build succeeds; 32 tests in 10 files pass |
| Sign-in | The page offers the administrator's and the approver's form. The approver's password is refused on the administrator's form and the other way round (the production-web suite). |
| Administrator | Inbox 13; conversation with the four steps; four cards; a quote not found in the original is marked; jump to the quoted message; submit twice ("승인 대기" on the step buttons); a to-do added from a result and shown on the work board; "write the reply from this draft" opens the composer with the draft; the campaign page is served sandboxed and its JSON as a download; the usage CSV carries the byte-order mark. |
| Administrator on own submission | "내가 상신한 건은 결정할 수 없습니다" instead of a decision box. |
| Approver | Signs in; Operations opens with internal approval expanded; rejects without a reason and is told why not; approves one, rejects one with a reason; tabs count 0 / 1 / 1; the rejected tab shows the reason; the decided item has no decision box. Sidebar, settings, task page and conversation offer no change; steps show "승인권자는 단계를 실행할 수 없습니다". |
| Replaced version | A waiting submission for which a newer result was stored is listed under "새 결과로 대체", says it is read-only, links to the latest result, and has no decision box. |
| Run again | After the model setting was changed and changed back, the conversation showed the newest card with the note that it was made with other settings; "지금 설정으로 다시 실행" made the earlier card the latest again, with its earlier decision, and the model was not called. |
| First-run audit, new mailbox | Empty Inbox: the Outlook note and two actions; read now answers in one sentence. All seven sections of the Operations page: this mailbox's data only, an empty state with its next step, a button in all but the customers section before it was added there. |
| Not verified | A real Microsoft tenant, a real model's output quality, the Replit deployment itself. |
