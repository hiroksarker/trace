-- TestRail runs and their results, brought in with their dates so pass rates, flaky tests
-- and release readiness see the history from before the move.
ALTER TABLE test_runs DROP CONSTRAINT test_runs_source_check;
ALTER TABLE test_runs ADD CONSTRAINT test_runs_source_check CHECK (source IN ('manual', 'ci', 'testrail'));

-- A run remembers its TestRail id ("R12"), so pulling again updates it instead of copying it twice.
ALTER TABLE external_refs DROP CONSTRAINT external_refs_entity_type_check;
ALTER TABLE external_refs ADD CONSTRAINT external_refs_entity_type_check
  CHECK (entity_type IN ('work_item', 'test_case', 'test_run'));

-- How many results TestRail had for a test in a run; Trace keeps the latest as the result.
ALTER TABLE test_results ADD COLUMN attempts int NOT NULL DEFAULT 1;
