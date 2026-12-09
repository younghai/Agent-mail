-- Request pipeline, following the Insider Automation v1 design.
-- Customers are matched by sender domain, request cards carry a category, and
-- to-dos point at the card they came from.
--
-- Outlook mail comes in as an index of the Inbox, read through Microsoft
-- Graph's delta query; one checkpoint per mailbox says where reading stands.
--
-- AI work is done on a conversation (thread). Every saved result is one card,
-- tied to the exact input and settings it was made from; a card can be sent up
-- for internal approval by one person and decided by another.
--
-- A NULL model on a mailbox means "the provider's preset". gpt-4o was only the
-- column default; existing rows keep their value and show it in Settings.
ALTER TABLE mailboxes
  ALTER COLUMN ai_model DROP DEFAULT,
  ADD COLUMN IF NOT EXISTS ai_campaign_provider TEXT,
  ADD COLUMN IF NOT EXISTS ai_campaign_model TEXT;

ALTER TABLE admin_clients ADD COLUMN IF NOT EXISTS domain TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_admin_clients_domain
  ON admin_clients(domain) WHERE domain IS NOT NULL;

ALTER TABLE admin_tasks
  ADD COLUMN IF NOT EXISTS category TEXT,
  ADD COLUMN IF NOT EXISTS parent_task_id UUID REFERENCES admin_tasks(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_admin_tasks_category
  ON admin_tasks(category) WHERE category IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_admin_tasks_parent
  ON admin_tasks(parent_task_id) WHERE parent_task_id IS NOT NULL;

-- Whether Microsoft lists a message with attachments. The files themselves are
-- read from Microsoft only when someone asks for them.
ALTER TABLE emails ADD COLUMN IF NOT EXISTS has_attachments BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS graph_intake_checkpoints (
  mailbox_id UUID PRIMARY KEY REFERENCES mailboxes(id) ON DELETE CASCADE,
  -- The link Microsoft handed back for the page after the last one read.
  cursor TEXT NOT NULL,
  generation INTEGER NOT NULL DEFAULT 0,
  bootstrap_after TIMESTAMPTZ NOT NULL,
  initialized_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Set once a whole round of the folder has been read.
  round_completed_at TIMESTAMPTZ,
  -- NULL, or 'cursor_expired' once Microsoft no longer knows the place.
  desync_reason TEXT
);

CREATE TABLE IF NOT EXISTS ai_cards (
  id UUID PRIMARY KEY,
  mailbox_id UUID NOT NULL REFERENCES mailboxes(id) ON DELETE CASCADE,
  thread_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('summarize', 'draft_reply', 'check_request', 'prepare_campaign')),
  input_fingerprint TEXT NOT NULL,
  settings_fingerprint TEXT NOT NULL,
  -- 'running' between the claim and the answer; a failed call removes its row.
  state TEXT NOT NULL DEFAULT 'running' CHECK (state IN ('running', 'done')),
  generated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  actor_email TEXT NOT NULL DEFAULT '',
  subject TEXT NOT NULL DEFAULT '',
  contact_domain TEXT NOT NULL DEFAULT '',
  provider TEXT NOT NULL DEFAULT '',
  model TEXT NOT NULL DEFAULT '',
  configured_model TEXT NOT NULL DEFAULT '',
  prompt_tokens INTEGER,
  completion_tokens INTEGER,
  cost_usd NUMERIC(14,8),
  source_coverage JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_request BOOLEAN,
  operation TEXT,
  summary TEXT NOT NULL DEFAULT '',
  tasks JSONB NOT NULL DEFAULT '[]'::jsonb,
  result JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- The same conversation, input, settings and step has one result: asking
  -- again reads it instead of paying for it again.
  UNIQUE (mailbox_id, thread_id, action, input_fingerprint, settings_fingerprint)
);
CREATE INDEX IF NOT EXISTS idx_ai_cards_mailbox_created ON ai_cards(mailbox_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_cards_thread ON ai_cards(mailbox_id, thread_id, action, generated_at DESC);

CREATE TABLE IF NOT EXISTS ai_card_reviews (
  card_id UUID PRIMARY KEY REFERENCES ai_cards(id) ON DELETE CASCADE,
  state TEXT NOT NULL CHECK (state IN ('in_progress', 'reviewed')),
  owner TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ai_card_approvals (
  card_id UUID PRIMARY KEY REFERENCES ai_cards(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')),
  submitted_by TEXT NOT NULL,
  submitted_email TEXT NOT NULL,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_by TEXT,
  decided_email TEXT,
  decided_at TIMESTAMPTZ,
  reason TEXT
);

-- The request card of a conversation is found by the conversation, so that it
-- does not depend on one message staying in the Inbox.
ALTER TABLE admin_tasks ADD COLUMN IF NOT EXISTS request_thread_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_admin_tasks_request_thread
  ON admin_tasks(mailbox_id, request_thread_id) WHERE request_thread_id IS NOT NULL;
