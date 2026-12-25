-- Files each commit changed, from GitHub push webhooks or from CI asking for
-- test picks. Joined with item links and run results, they tell Trace which
-- tests have caught problems in which files before.
CREATE TABLE commit_files (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  sha          text NOT NULL,
  path         text NOT NULL,
  recorded_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, sha, path)
);
CREATE INDEX commit_files_path_idx ON commit_files (workspace_id, path);
