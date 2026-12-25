-- Plain-English test runs: cases whose steps a browser runner can follow.
ALTER TABLE test_runs DROP CONSTRAINT test_runs_source_check;
ALTER TABLE test_runs ADD CONSTRAINT test_runs_source_check CHECK (source IN ('manual', 'ci', 'testrail', 'browser'));
ALTER TABLE test_runs ADD COLUMN base_url text;

-- One case to run in a browser. A runner claims the oldest queued job in its workspace,
-- follows the plan and reports back; a job claimed but silent for 10 minutes is claimed again.
CREATE TABLE browser_jobs (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  run_id       uuid NOT NULL REFERENCES test_runs(id) ON DELETE CASCADE,
  test_case_id uuid NOT NULL REFERENCES test_cases(id) ON DELETE CASCADE,
  plan         jsonb NOT NULL,
  status       text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'done')),
  claimed_by   text,
  claimed_at   timestamptz,
  finished_at  timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (run_id, test_case_id)
);
CREATE INDEX browser_jobs_queue_idx ON browser_jobs (workspace_id, status, created_at);

-- Screenshots a runner took, one per step; results' evidence points at them by id.
CREATE TABLE result_shots (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  result_id  uuid NOT NULL REFERENCES test_results(id) ON DELETE CASCADE,
  step       int  NOT NULL,
  mime       text NOT NULL CHECK (mime IN ('image/jpeg', 'image/png')),
  data       bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX result_shots_result_idx ON result_shots (result_id);
