-- AI on top of GitHub links.
-- Commits pushed to GitHub that name no Trace item. People link each one to
-- the item it belongs to, helped by rule and AI suggestions, or ignore it.
CREATE TABLE unlinked_commits (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id  uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  sha           text NOT NULL,
  repo          text NOT NULL,
  branch        text,
  url           text NOT NULL,
  message       text NOT NULL,
  author        text,
  files         text[] NOT NULL DEFAULT '{}',
  pushed_at     timestamptz NOT NULL DEFAULT now(),
  -- The model's latest pick: {ref, confidence, reason, model, at}, or null.
  ai_suggestion jsonb,
  -- Set once a person links it ('linked') or sets it aside ('ignored').
  resolution    text CHECK (resolution IN ('linked', 'ignored')),
  linked_ref    text,
  resolved_by   text,
  resolved_at   timestamptz,
  UNIQUE (workspace_id, sha)
);
CREATE INDEX unlinked_commits_open_idx ON unlinked_commits (workspace_id, pushed_at DESC) WHERE resolution IS NULL;

-- The latest "what changed" summary of an item's linked code. One per item;
-- summarising again replaces it.
CREATE TABLE item_code_insights (
  work_item_id uuid PRIMARY KEY REFERENCES work_items(id) ON DELETE CASCADE,
  report       jsonb NOT NULL,
  model        text,
  created_by   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
