-- A suite can sign in once: a runner follows one test first, and every other test of the run starts from there.
ALTER TABLE test_suites ADD COLUMN first_case_id uuid REFERENCES test_cases(id) ON DELETE SET NULL;
-- What a run started with, kept as it was: the steps to follow first.
ALTER TABLE test_runs
  ADD COLUMN first_case_id uuid REFERENCES test_cases(id) ON DELETE SET NULL,
  ADD COLUMN first_steps jsonb NOT NULL DEFAULT '[]';

-- The map also shows what a test points at and where it gives a file. The check only gets wider.
ALTER TABLE result_moves DROP CONSTRAINT result_moves_kind_check;
ALTER TABLE result_moves ADD CONSTRAINT result_moves_kind_check
  CHECK (kind IN ('open', 'click', 'fill', 'select', 'check', 'press', 'hover', 'upload', 'see', 'arrive', 'stop'));
