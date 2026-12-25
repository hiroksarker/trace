-- Sprint planning, as a Jira scrum team runs it: a ranked backlog, story points, and sprints
-- that are started with a goal and completed with their unfinished work carried on.

-- Story points: the team's size for an item (0, 0.5, 1, 2, 3, 5, 8 ...). Empty means not sized yet.
ALTER TABLE work_items ADD COLUMN IF NOT EXISTS story_points numeric(5, 1) CHECK (story_points >= 0 AND story_points <= 999);

-- Backlog order. Empty means "where its number puts it": an item's place is COALESCE(rank, number * 1024),
-- so new and imported items go to the bottom without a write, and a drag sets only the moved item.
ALTER TABLE work_items ADD COLUMN IF NOT EXISTS rank double precision;
CREATE INDEX IF NOT EXISTS work_items_rank_idx ON work_items (project_id, (COALESCE(rank, number * 1024.0::float8)));

-- A sprint's goal, when it was started and completed, what it held at the start (its commitment),
-- and, once completed, its report: what was done, what was carried on and what was added mid-sprint.
ALTER TABLE sprints ADD COLUMN IF NOT EXISTS goal text NOT NULL DEFAULT '';
ALTER TABLE sprints ADD COLUMN IF NOT EXISTS started_at timestamptz;
ALTER TABLE sprints ADD COLUMN IF NOT EXISTS completed_at timestamptz;
ALTER TABLE sprints ADD COLUMN IF NOT EXISTS start_scope jsonb;
ALTER TABLE sprints ADD COLUMN IF NOT EXISTS report jsonb;
ALTER TABLE sprints ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
