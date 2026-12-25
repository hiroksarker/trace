-- AI settings: each workspace brings its own model key. The key is stored
-- encrypted with the server's TRACE_SECRET_KEY and is never returned by the API.
CREATE TABLE ai_settings (
  workspace_id uuid PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  provider     text NOT NULL DEFAULT 'anthropic' CHECK (provider IN ('anthropic')),
  model        text NOT NULL,
  api_key_enc  text NOT NULL,
  key_hint     text NOT NULL,
  updated_by   text NOT NULL,
  updated_at   timestamptz NOT NULL DEFAULT now()
);

-- AI output waits here until a person accepts or rejects it. AI never
-- creates a test case, closes a defect or changes a release on its own.
CREATE TABLE ai_drafts (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id   uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  work_item_id uuid NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
  kind         text NOT NULL CHECK (kind IN ('test_case')),
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected')),
  payload      jsonb NOT NULL,
  model        text NOT NULL,
  created_by   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  decided_by   text,
  decided_at   timestamptz,
  result_id    uuid
);
CREATE INDEX ai_drafts_item_idx ON ai_drafts (work_item_id, status);
