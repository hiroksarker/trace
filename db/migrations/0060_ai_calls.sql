-- What Trace's own AI does and how people judge it: one row for each request to the model, without the
-- words sent or received, so a team can see cost, speed, failures and how often the result was kept.
CREATE TABLE ai_calls (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id   uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  project_id     uuid REFERENCES projects(id) ON DELETE CASCADE,
  feature        text NOT NULL,
  -- A fingerprint of the instructions and the answer's shape: it changes when either does.
  prompt_version text NOT NULL,
  model          text NOT NULL,
  -- NULL when the answer was usable; otherwise why not.
  error          text,
  input_tokens   integer NOT NULL DEFAULT 0,
  output_tokens  integer NOT NULL DEFAULT 0,
  duration_ms    integer NOT NULL,
  attempts       smallint NOT NULL DEFAULT 1,
  -- How many secrets, card numbers and addresses were hidden from the model.
  masked         integer NOT NULL DEFAULT 0,
  -- For a text a person edits and posts: what became of it.
  outcome        text CHECK (outcome IN ('used', 'edited', 'not_used')),
  actor          text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ai_calls_month_idx ON ai_calls (workspace_id, created_at);
CREATE INDEX ai_calls_project_idx ON ai_calls (project_id, created_at);

-- Tokens a workspace may use in a calendar month (UTC); NULL is no limit.
ALTER TABLE ai_settings ADD COLUMN monthly_token_limit bigint CHECK (monthly_token_limit > 0);

-- Which request wrote a draft, whether the person changed it before accepting, and why one was rejected.
ALTER TABLE ai_drafts
  ADD COLUMN call_id       uuid REFERENCES ai_calls(id) ON DELETE SET NULL,
  ADD COLUMN edited        boolean,
  ADD COLUMN reject_reason text CHECK (reject_reason IN ('wrong', 'vague', 'duplicate', 'not_needed', 'other')),
  ADD COLUMN reject_note   text;
CREATE INDEX ai_drafts_decided_idx ON ai_drafts (project_id, decided_at) WHERE status <> 'pending';

-- The project plan's drafts are measured the same way.
ALTER TABLE plan_drafts
  ADD COLUMN call_id uuid REFERENCES ai_calls(id) ON DELETE SET NULL,
  ADD COLUMN edited  boolean;
