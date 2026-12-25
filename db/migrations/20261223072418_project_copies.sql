-- Copying a project to another Trace, such as from the Mac app to the team's online one. Copying again
-- brings the copy up to date. The first table is on the Trace that sends, the other two on the one that receives.

CREATE TABLE project_copy_targets (
  project_id        uuid PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  url               text NOT NULL,
  token_enc         text NOT NULL,
  token_hint        text NOT NULL,
  -- The token's id there, when this Trace made it, to end it again.
  token_id          uuid,
  -- The workspace there, the person the token belongs to, and the project's key there.
  remote_workspace  uuid NOT NULL,
  workspace_name    text NOT NULL,
  remote_user       uuid NOT NULL,
  account_email     text NOT NULL,
  remote_key        text NOT NULL,
  connected_by      text NOT NULL,
  connected_at      timestamptz NOT NULL DEFAULT now(),
  status            text NOT NULL DEFAULT 'ready' CHECK (status IN ('ready', 'running', 'done', 'failed', 'stopped')),
  total             int NOT NULL DEFAULT 0,
  sent              int NOT NULL DEFAULT 0,
  report            jsonb,
  error             text,
  started_by        text,
  started_at        timestamptz,
  finished_at       timestamptz
);

CREATE TABLE project_copies (
  project_id  uuid PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  -- The project's id on the Trace it came from.
  source_id   uuid NOT NULL,
  -- People there and the member each one is here.
  people      jsonb NOT NULL DEFAULT '{}',
  -- Goes up with every copy, so a second one started meanwhile stops the first.
  run         int NOT NULL DEFAULT 1,
  history_to  bigint NOT NULL DEFAULT 0,
  copied_by   text NOT NULL,
  started_at  timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE INDEX project_copies_source_idx ON project_copies (source_id);

CREATE TABLE project_copy_rows (
  project_id uuid NOT NULL REFERENCES project_copies(project_id) ON DELETE CASCADE,
  table_name text NOT NULL,
  source_key text NOT NULL,
  row_key    text NOT NULL,
  -- The row as the last copy left it: a field that differs from this was changed here, and stays.
  snapshot   jsonb,
  run        int NOT NULL,
  PRIMARY KEY (project_id, table_name, source_key)
);
CREATE INDEX project_copy_rows_row_idx ON project_copy_rows (project_id, table_name, row_key);
