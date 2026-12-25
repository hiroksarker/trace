-- Moving a whole Jira project and a TestRail instance into Trace.

-- A Jira parent that wasn't imported yet: the child keeps its parent's key here and
-- is linked as soon as the parent arrives, in whichever batch that is.
ALTER TABLE external_refs ADD COLUMN parent_key text;
CREATE INDEX external_refs_waiting_idx ON external_refs (project_id, source) WHERE parent_key IS NOT NULL;

-- A whole-project Jira sync, run in batches in the background. `cursor` is the last
-- Jira key imported, so a stopped sync picks up where it left off.
CREATE TABLE import_syncs (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  project_id   uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  source       text NOT NULL CHECK (source IN ('jira')),
  query        text NOT NULL,
  cursor       text,
  total        integer,
  fetched      integer NOT NULL DEFAULT 0,
  created      integer NOT NULL DEFAULT 0,
  skipped      integer NOT NULL DEFAULT 0,
  warnings     jsonb NOT NULL DEFAULT '[]',
  status       text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'done', 'failed', 'stopped')),
  error        text,
  started_by   text NOT NULL,
  started_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  finished_at  timestamptz
);
CREATE INDEX import_syncs_project_idx ON import_syncs (project_id, started_at DESC);
-- One running sync per project.
CREATE UNIQUE INDEX import_syncs_running_idx ON import_syncs (project_id) WHERE status = 'running';

-- A workspace's TestRail connection. The API key is encrypted with TRACE_SECRET_KEY and never returned.
CREATE TABLE testrail_settings (
  workspace_id uuid PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  site_url     text NOT NULL,
  email        text NOT NULL,
  key_enc      text NOT NULL,
  key_hint     text NOT NULL,
  account_name text,
  updated_by   text NOT NULL,
  updated_at   timestamptz NOT NULL DEFAULT now()
);
