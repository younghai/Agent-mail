# 2026-12-07 Pre-deploy audit fixes

## Scope

- Client, Replit production build: `app/components/MailboxSplitView.tsx`, `app/components/EmailPanel.tsx`, `app/components/email-panel/EmailPanelToolbar.tsx`, `app/components/RichTextEditor.tsx`, `app/components/Sidebar.tsx`, `app/components/request-steps/StepCard.tsx`, `app/components/operations/ReportUsageSection.tsx`, `app/routes/email-list.tsx`, `app/routes/search-results.tsx`, `app/routes/home.tsx`, `app/routes/not-found.tsx`, `app/routes/mailbox-admin-sla.tsx`, `app/queries/pipeline.ts`, `app/queries/sla.ts`, `app/services/api.ts`.
- Mail server: `src/index.js`, `src/lib/admin.js`, `src/lib/graph-store.js`, `src/lib/search.js`, `src/routes/ai.js`, `src/routes/compat.js`, `tests/e2e/audit-fixes.test.js` (new), `tests/e2e/outlook.test.js`, `tests/e2e/contract.test.js`, `tests/e2e/stubs.js`.
- Branch `request-pipeline`, still an uncommitted working tree. No deploy, no commit, no push.
- Source of change: the owner's request of 2026-12-06 to exercise the service, including buttons, before deployment, and to fix what that exercise found.

## User journey or operational reason

An administrator opens the Inbox, a conversation, a task that came from a campaign step, and the response-time page, and expects each control to do what it says. A failed load must not look like an empty Inbox. An approver opening a message must not write. A due day shown on a task must survive a save.

## Applied changes

| Area | Change | Reason |
| --- | --- | --- |
| Task due day | A date column is formatted from its calendar parts, and a value that is not `YYYY-MM-DD` is refused before it reaches the database. | The page sent the display string `Sat Dec 05` back and the save answered 500. The date input was also empty. |
| Response time | Figures are counted. A reply is a later message this mailbox sent. Percentiles are percentiles. Ages are numbers. When no sent mail is indexed, the page shows a dash and says the time cannot be calculated. | The page crashed on `age_hours.toFixed`, and p50/p90 were copies of the average. |
| Read mark | A later Outlook listing that still says unread does not clear a mark made here. | Opening a row marked it read, then the next sync put it back. |
| Mailbox settings | A mailbox update that sends no settings is refused. Clearing them is an empty object. | `PUT {}` erased stored settings. |
| Inbox load | A failed list says it failed and offers retry. It is not the empty-Inbox state. | Aborting the list request showed "nothing has been read from Outlook yet". |
| Narrow width | Below 1024px an open conversation uses the full width. | At 768px the panel was 133px and the toolbar was clipped. |
| Session not yet known | Until the login answer arrives, the page writes nothing. | An approver who opened a message before that answer sent a read request and got 403. |
| Move menu | Escape closes the menu, not the conversation. The control is named "폴더로 이동". | Escape inside the menu closed the panel. |
| Mailbox list | "사서함" goes to `/?list=1`, which shows the list instead of redirecting to the first mailbox. | The control said Mailboxes and opened the first mailbox. |
| Other | Star buttons are named and 24px. The list count says "메일 N건". A link to a message marks it read. Network failures and the unknown-address page are in Korean. The editor no longer registers link and underline twice. | Each was observed in the audit. |

## Explicit non-changed areas

- No commit, push, or deploy. No production data deleted. No mail sent.
- Conversation grouping is unchanged: the server still lists one row per message. The header now counts messages, so it no longer calls them conversations.
- Delete still removes the row after a confirmation. It does not move mail to Trash.
- Legacy English labels outside the controls above (Compose, Reply, the SLA page chrome, the task page, the customer page) are unchanged.
- Cloudflare Workers SLA math is unchanged. The Replit route now uses the same reply definition.

## Verification performed

- Mail server, fresh database `agentmail_test`: 110 passed, 0 failed.
- Client unit tests: 242 passed. `tsc --noEmit`: passed.
- Replit production build: succeeded. Cloudflare build and 32 Workers integration tests: passed. The Cloudflare build output was removed afterwards.
- Browser against the local preview at `http://localhost:5443`: task save 200 with the due day kept; SLA ages are numbers; unknown folder is empty; empty folder name refused in Korean; at 768px the conversation panel is 512px; a linked message is marked read; Escape leaves the conversation open; the mailbox list shows the addresses; the date input holds `2026-12-05`; a failed list shows the error after retries; an approver click before the session answer writes nothing.
