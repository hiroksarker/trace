-- The git projects a runner has on its computer. Only the person whose runner it is may choose from them.
CREATE TABLE runner_folders (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  runner       text NOT NULL,
  -- One start of the runner. The newest with a name counts, so two never take the same test.
  session      text NOT NULL,
  projects     jsonb NOT NULL DEFAULT '[]',
  seen_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, user_id, runner)
);

-- A git project whose own tests this project runs, on the computer of the person who chose it.
CREATE TABLE code_projects (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id  uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  runner      text NOT NULL,
  path        text NOT NULL,
  name        text NOT NULL,
  branch      text NOT NULL DEFAULT '',
  commit_sha  text NOT NULL DEFAULT '',
  tools       jsonb NOT NULL DEFAULT '[]',
  status      text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'reading', 'ready', 'failed')),
  problems    jsonb NOT NULL DEFAULT '[]',
  read_at     timestamptz,
  created_by  text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, user_id, runner, path)
);

-- The tests in its code when it was last read. A test gets a test case the first time it runs.
CREATE TABLE code_tests (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code_project_id uuid NOT NULL REFERENCES code_projects(id) ON DELETE CASCADE,
  key             text NOT NULL,
  ci_key          text,
  tool            text NOT NULL CHECK (tool IN ('playwright', 'jest', 'vitest')),
  dir             text NOT NULL DEFAULT '',
  file            text NOT NULL,
  line            int,
  titles          jsonb NOT NULL,
  variant         text NOT NULL DEFAULT '',
  position        int NOT NULL,
  test_case_id    uuid REFERENCES test_cases(id) ON DELETE SET NULL,
  UNIQUE (code_project_id, key)
);

-- A job for a test in someone's code. Only the runner that has the code takes it.
ALTER TABLE browser_jobs
  ADD COLUMN code_project_id uuid REFERENCES code_projects(id) ON DELETE SET NULL,
  ADD COLUMN code jsonb;
CREATE INDEX browser_jobs_code_idx ON browser_jobs (code_project_id) WHERE status <> 'done';
