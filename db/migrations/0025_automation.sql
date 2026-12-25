-- Automation rules, in the spirit of Jira Automation: when something happens (or on a
-- schedule), if the item matches a TQL condition, then do one or more actions.
CREATE TABLE automation_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  -- Empty means every project.
  projects text[] NOT NULL DEFAULT '{}',
  -- {"on": "item.transitioned", "to": "Done"}, {"on": "schedule", "every": "hour", "query": "..."}, ...
  trigger jsonb NOT NULL,
  -- TQL the trigger item must match; '' means any item.
  condition text NOT NULL DEFAULT '',
  actions jsonb NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  -- Rules act as this member (for `assignee = me` in conditions and for permission checks).
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_by text NOT NULL,
  next_run_at timestamptz,
  last_run_at timestamptz,
  runs int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX automation_rules_workspace ON automation_rules (workspace_id) WHERE enabled;
CREATE INDEX automation_rules_due ON automation_rules (next_run_at) WHERE enabled AND next_run_at IS NOT NULL;

-- What each rule did, newest first; the oldest are trimmed.
CREATE TABLE automation_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rule_id uuid NOT NULL REFERENCES automation_rules(id) ON DELETE CASCADE,
  trigger text NOT NULL,
  ref text NOT NULL DEFAULT '',
  status text NOT NULL CHECK (status IN ('done', 'no_match', 'failed')),
  -- [{"do": "set", "target": "WEB-3", "result": "status: To do → Done"}]
  actions jsonb NOT NULL DEFAULT '[]',
  error text,
  ms int NOT NULL DEFAULT 0,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX automation_runs_rule ON automation_runs (rule_id, at DESC);

-- Scheduled rules act once on an item for each stay in a status, like an SLA breach.
CREATE TABLE automation_hits (
  rule_id uuid NOT NULL REFERENCES automation_rules(id) ON DELETE CASCADE,
  work_item_id uuid NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (rule_id, work_item_id)
);
