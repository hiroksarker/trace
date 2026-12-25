-- Indexes for projects with tens of thousands of items: text search, and the lists and
-- cascading deletes that still read a whole table.

-- "Contains" searches (title ~ refund, text ~ refund) match anywhere in the text, so they need trigrams.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX IF NOT EXISTS work_items_title_trgm_idx ON work_items USING gin (title gin_trgm_ops);
CREATE INDEX IF NOT EXISTS work_items_description_trgm_idx ON work_items USING gin (description gin_trgm_ops);

-- Recently updated items of a project.
CREATE INDEX IF NOT EXISTS work_items_updated_idx ON work_items (project_id, updated_at DESC);

-- Runs by date, and by the release or sprint they test.
CREATE INDEX IF NOT EXISTS test_runs_created_idx ON test_runs (project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS test_runs_release_idx ON test_runs (release_id) WHERE release_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS test_runs_sprint_idx ON test_runs (sprint_id) WHERE sprint_id IS NOT NULL;

-- A person's tests to do, and the latest results.
CREATE INDEX IF NOT EXISTS test_results_assigned_idx ON test_results (assigned_to) WHERE assigned_to IS NOT NULL;
CREATE INDEX IF NOT EXISTS test_results_recorded_idx ON test_results (recorded_at DESC);

-- A project's activity, newest first.
CREATE INDEX IF NOT EXISTS history_project_idx ON history (project_id, at DESC);

-- Read when an item is deleted; without them each delete scans the table.
CREATE INDEX IF NOT EXISTS item_views_item_idx ON item_views (work_item_id);
CREATE INDEX IF NOT EXISTS item_stars_item_idx ON item_stars (work_item_id);
CREATE INDEX IF NOT EXISTS notifications_item_idx ON notifications (work_item_id) WHERE work_item_id IS NOT NULL;
