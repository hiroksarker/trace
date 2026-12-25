-- TestRail-style manual runs: a Retest status, who a test is assigned to,
-- and runs that can be closed (read-only after).
ALTER TABLE test_results DROP CONSTRAINT IF EXISTS test_results_status_check;
ALTER TABLE test_results ADD CONSTRAINT test_results_status_check
  CHECK (status IN ('untested', 'passed', 'failed', 'blocked', 'retest', 'skipped'));
ALTER TABLE test_results ADD COLUMN IF NOT EXISTS assigned_to uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE test_runs ADD COLUMN IF NOT EXISTS description text;
ALTER TABLE test_runs ADD COLUMN IF NOT EXISTS closed_by text;

-- Test cases live in feature folders, as TestRail sections do ("Checkout > Payments").
ALTER TABLE test_cases ADD COLUMN IF NOT EXISTS feature text NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS test_cases_feature_idx ON test_cases (project_id, feature);

-- QA maps a case straight to the story or epic it tests, besides any acceptance
-- criteria it covers. An epic's tests include its stories' tests.
CREATE TABLE IF NOT EXISTS case_items (
  test_case_id uuid NOT NULL REFERENCES test_cases(id) ON DELETE CASCADE,
  work_item_id uuid NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
  mapped_by    text NOT NULL,
  mapped_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (test_case_id, work_item_id)
);
CREATE INDEX IF NOT EXISTS case_items_item_idx ON case_items (work_item_id);
