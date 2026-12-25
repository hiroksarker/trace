-- The rest of TestRail's test management: test plans that group runs, a project's own result
-- statuses (Flaky, Passed with errors, N/A...), deleted cases that can be restored, and run edits.

-- A test plan groups several runs, as TestRail's "Add Test Plan": one per platform, area or tester.
-- (test_plans already holds each milestone's written plan and sign-off, so these are run_plans.)
ALTER TABLE projects ADD COLUMN IF NOT EXISTS next_plan_number int NOT NULL DEFAULT 1;
CREATE TABLE IF NOT EXISTS run_plans (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id  uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  number      int  NOT NULL,
  name        text NOT NULL,
  description text,
  release_id  uuid REFERENCES releases(id) ON DELETE SET NULL,
  created_by  text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  closed_by   text,
  closed_at   timestamptz,
  UNIQUE (project_id, number)
);
ALTER TABLE test_runs ADD COLUMN IF NOT EXISTS plan_id uuid REFERENCES run_plans(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS test_runs_plan_idx ON test_runs (plan_id);
-- A rerun remembers the run it came from.
ALTER TABLE test_runs ADD COLUMN IF NOT EXISTS rerun_of uuid REFERENCES test_runs(id) ON DELETE SET NULL;
ALTER TABLE test_runs ADD COLUMN IF NOT EXISTS created_by text;

-- A project's own result statuses, as TestRail's Customizations > Result Statuses. Each one counts
-- as one of the built-in statuses, so pass rates, readiness and dashboards keep working.
CREATE TABLE IF NOT EXISTS result_statuses (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name       text NOT NULL CHECK (length(name) BETWEEN 1 AND 40),
  color      text NOT NULL DEFAULT '#8a6bd1' CHECK (color ~ '^#[0-9a-fA-F]{6}$'),
  counts_as  text NOT NULL CHECK (counts_as IN ('passed', 'failed', 'blocked', 'retest', 'skipped')),
  position   int  NOT NULL DEFAULT 0,
  active     boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, name)
);
ALTER TABLE test_results ADD COLUMN IF NOT EXISTS custom_status_id uuid REFERENCES result_statuses(id) ON DELETE SET NULL;

-- Deleted cases, as TestRail's "Display Deleted Test Cases": hidden everywhere, kept with their
-- results, and restorable. Their links and automation key are put aside so nothing counts them.
ALTER TABLE test_cases
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz,
  ADD COLUMN IF NOT EXISTS deleted_by text,
  ADD COLUMN IF NOT EXISTS deleted_links jsonb;
CREATE INDEX IF NOT EXISTS test_cases_live_idx ON test_cases (project_id) WHERE deleted_at IS NULL;
