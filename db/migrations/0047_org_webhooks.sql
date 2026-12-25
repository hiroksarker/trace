-- A project can connect a whole GitHub organization: one organization webhook covers every
-- repository in it. `repo` then holds the organization's login.
ALTER TABLE project_repositories ADD COLUMN kind text NOT NULL DEFAULT 'repo' CHECK (kind IN ('repo', 'org'));
