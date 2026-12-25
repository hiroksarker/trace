-- GitHub repositories connected to a project from Trace: Trace made the webhook with the
-- person's token, so it can check, test and remove it. A repository belongs to one project
-- per workspace; links still go to whichever item a branch, commit or pull request names.
CREATE TABLE project_repositories (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  project_id      uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  repo            text NOT NULL,
  hook_id         bigint NOT NULL,
  webhook_url     text NOT NULL,
  token_enc       text NOT NULL,
  html_url        text,
  default_branch  text,
  health          text NOT NULL DEFAULT 'waiting'
                  CHECK (health IN ('waiting', 'healthy', 'failing', 'missing', 'token')),
  health_detail   text,
  checked_at      timestamptz,
  last_delivery_at timestamptz,
  last_event      text,
  connected_by    text NOT NULL,
  connected_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, repo)
);
CREATE INDEX project_repositories_project_idx ON project_repositories (project_id);
