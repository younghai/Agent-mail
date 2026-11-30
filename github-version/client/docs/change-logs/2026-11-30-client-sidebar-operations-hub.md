# 2026-11-30 Sidebar and admin pages: eleven links, the sections inside their page

## Scope

- Applied to the React client in both build targets: `app/components/Sidebar.tsx`, `app/routes/admin.tsx`, and the page root of every admin page (`admin.tsx`, `admin-cost.tsx`, `admin-client.tsx`, `admin-task.tsx`, `mailbox-admin-sla.tsx`).
- Four commits on branch `sidebar-operations-hub`, each verified on its own: the page height (`8388f9e`), the navigation (`e6b7f58`), the empty states (`efd77ec`), the stacking order (`1dfeca7`).
- Source of change: the item the 2026-11-26 audit left to the owner, "restructure the 18-link sidebar". The owner asked to proceed. Three layouts were built and measured on the production build, and the measured one is kept.

## User journey or operational reason

An operator opens the Operations page from the sidebar, then moves between its seven sections: Requests, Tasks, Clients, Timeline, Draft Review, AI Agents, Reports. Until now those sections were seven sidebar links under a group of the same name, next to a twelfth link, "Dashboard", that opened the page they all belong to. At a window 900px high the sidebar ran past the fold: SLA and logout were not visible without scrolling the sidebar. On a phone the sidebar is a drawer, so reaching a section from inside the page meant opening the drawer again or scrolling past ten stat cards.

Two defects of the same page came out while measuring. The page was 57px taller than the space the layout gives it, so the first scroll slid its top under the banner and the back link disappeared. And the address of a section (`/admin#requests`) did nothing when it was opened in a new tab.

## Applied changes

| Area | Change | Reason |
| --- | --- | --- |
| Sidebar | The "Operations" group (seven links) is removed. "Dashboard" becomes "Operations" and moves to the top of "Admin & Settings". 18 links become 11: six folders, Inbox Zero, Operations, Settings, SLA, logout. | Seven links to sections of one page, and a twelfth to the page itself. The owner's UX budget is seven main and three auxiliary links. |
| Sidebar, active state | A link is active when the path matches, whatever section the address names. | "Operations" was not marked while one of its sections (`#requests`) was open. |
| Operations page | A row of seven pills between the header and the content, fixed under the banner while the page scrolls. A click puts the section in the address. The section opens, is marked, and scrolls under the row. Clicking the pill that is already active scrolls back to its section. On a phone the row scrolls sideways. | The sections are reachable from inside the page, on a phone without the drawer. The address can be shared, and back and forward move between sections. |
| Section address | The scroll to the linked section runs again once the sections have rendered. | On a cold load it ran once, before the data had arrived, and did nothing. |
| Admin page height | `adminPageFill(mailboxSlug)` gives a page under the mailbox layout `h-full`, and a standalone `/admin` page `h-full min-h-screen`. Ten roots use it, loaders and error states included. | The viewport minimum is 57px more than the layout gives. The first `scrollIntoView` scrolled the hidden container and put the top of the page under the banner. |
| Guard test | `tests/admin-page-layout.test.ts` reads `routes.ts`, follows the one-line re-exports, and fails if a page under the mailbox layout contains `min-h-screen`. | The same line was in five files. |
| AI Agents section | With no usage, the table says so in one row. The two made-up rows are removed. | They showed 58 calls at $3.20 under cards that said zero, with nothing that marked them as samples. |
| Timeline empty state | "Add a task and today's operator flow will appear here." | It told the reader to enable an environment variable. |
| Stacking order | The page root isolates its stacking context (`isolate`). | Kumo draws its menus and dialogs at the end of the document without a z-index. The row, at `z-10`, covered the top of any menu that reached it. |

What it costs: from the Inbox a section is two clicks instead of one, and three taps on a phone instead of two.

The layouts that were measured, and the one that was kept:

| | Links in the sidebar | Below the fold at 900px | From the Inbox to a section | Inside the page, desktop | Inside the page, phone |
|---|---|---|---|---|---|
| Until 2026-11-26 | 18 | 2 (SLA, logout) | 1 click | 1 click (sidebar) | drawer and link, or past ten cards |
| Collapsed group (built, discarded) | 11, and 18 when open | 0, and 2 when open | 2 clicks | 2 clicks | drawer, group, link |
| Since 2026-11-30 | 11 | 0 | 2 clicks | 1 click (the row) | 1 tap (the row) |

## Explicit non-changed areas

- The content and order of the seven sections on the page. Only their navigation moved.
- The Cost Dashboard, the client page and the task page: their layout is unchanged, only the height class of their root. "Cost Dashboard" is reached from the Operations header, as before, and no sidebar entry is marked on that page, as before.
- The standalone pages at `/admin`, `/admin/cost` and `/admin/clients/:id`: they keep the viewport minimum and grow with their content.
- The other empty states of the Operations page. Reports says "No data yet", Draft Review shows two empty lists without a sentence, Requests says "No items in this queue". They are thin and were left: they say nothing that is false.
- The sidebar's mail folders, their order and labels, the custom folders group and the Compose button.
- `workers/`, `wrangler.jsonc` and the Cloudflare build config: the Workers target is preserved. This change builds there and passes its tests.
- The command palette's "Open admin overview" and the document title "Admin Dashboard".

## Verification performed

On the production build (`scripts/build-replit.sh`) served by the production launcher on `127.0.0.1`, with a throwaway PostgreSQL and the in-app browser at 1440×900 and 390×844. Clicks were dispatched inside the page: the embedded browser delivers no pointer events.

| Check | Result |
| --- | --- |
| `pnpm typecheck` | passes |
| Client unit tests | 235 pass (233 before; two new in `admin-page-layout.test.ts`) |
| The guard test against the previous tree | fails and names the five files; against this tree it passes. Its first version read nothing from `routes.ts`. A mutation run caught that before the commit. |
| Mail server unit tests and contract suite, with `TEST_DATABASE_URL` | 65 pass, none skipped |
| Replit production build | succeeds |
| Cloudflare build and Workers integration tests (local; not in CI) | the build succeeds; 32 tests in 10 files pass |
| Sidebar | 11 links on Inbox, Operations, Settings, SLA, Cost and Inbox Zero. None below the fold at 900px, and the sidebar does not scroll. On a phone the drawer shows the same 11. |
| Active state | Operations at `/admin` and at `/admin#ai-agents`; Settings; SLA; Inbox Zero; Inbox |
| Cold load of `/admin#tasks` | on the build of `e6b7f58`, with animation frames available: the section is open, its pill is marked, and the row sits at y=57 under the banner. Not observed again on the final build: the embedded browser had stopped producing frames. The effect's code is unchanged since `e6b7f58`. |
| A menu over the row | measured with a stand-in, since no real menu can be opened in the embedded browser: an element appended to the body, position fixed, no z-index, placed on the row. Before `1dfeca7`, `elementFromPoint` over it returned one of the row's buttons. After it, the stand-in. One step beside it, the row. |
| The row | a click leads to `#requests` with the section at y=153. A second click on the active pill after scrolling away returns to y=153. Back leads to `#tasks`, forward to `#requests`. |
| Phone, 390×844 | the row is 390 wide with 606 of content. Scrolled to its end, "Reports" is fully visible. |
| Inbox, Operations, Clients | two clicks, and the Clients section is open under the row |
| Page height | the layout's container is 843 high with `scrollHeight` 843 and `scrollTop` 0 after a section scroll. Before: 900 high, scrolled to 57. The back link is at y=75 on Operations, Cost and SLA. The client and task error states fit the same way. The standalone pages are still 900. |
| Empty workspace | the AI Agents table shows one row, "No AI usage yet". The timeline says "Add a task and today's operator flow will appear here." |
| Workspace with data | after the test suites had filled the database: the sidebar shows its unread badges, the page shows its cards and its timeline, and the row is in place |
| Everything again on the final tree (`1dfeca7`) | typecheck, client unit tests (235), mail server unit tests and contract suite (65, none skipped), Replit production build, Cloudflare build and its 32 integration tests: all pass |

Not verified: a real Kumo menu opened over the row. A real phone. Demo mode (`VITE_ADMIN_DEMO_DATA`) in a browser. The last sections cannot scroll fully under the row because the page ends there; that was true before this change as well.

The review of this change was a self-review. An independent reviewer was started and did not run (usage limit). Its question list was worked through by the author; the stacking order above is the one finding that changed code.
