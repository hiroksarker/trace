-- Indexes for the lookups test pages make per case and per ticket. Without them each case's
-- latest result, each ticket's criteria and each bug's finding result read whole tables, which
-- made case review, test reports and the roadmap take seconds on a big project.
CREATE INDEX IF NOT EXISTS test_results_case_idx ON test_results (test_case_id, recorded_at DESC);
CREATE INDEX IF NOT EXISTS acceptance_criteria_item_idx ON acceptance_criteria (work_item_id, position);
CREATE INDEX IF NOT EXISTS criterion_coverage_case_idx ON criterion_coverage (test_case_id);
CREATE INDEX IF NOT EXISTS work_items_found_in_idx ON work_items (found_in_result_id) WHERE found_in_result_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS work_items_epics_idx ON work_items (project_id) WHERE type = 'epic';
