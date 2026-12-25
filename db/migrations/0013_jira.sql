-- A workspace's Jira Cloud connection, for importing straight from Jira.
-- The API token is encrypted with the server's TRACE_SECRET_KEY and never returned.
CREATE TABLE jira_settings (
  workspace_id uuid PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  site_url     text NOT NULL,
  email        text NOT NULL,
  token_enc    text NOT NULL,
  token_hint   text NOT NULL,
  account_name text,
  updated_by   text NOT NULL,
  updated_at   timestamptz NOT NULL DEFAULT now()
);
