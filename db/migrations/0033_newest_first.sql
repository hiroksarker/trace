-- Work is newest first unless someone ranks it: an item's place is COALESCE(rank, -number * 1024),
-- so the latest item sits on top of the backlog and the board, and a drag still sets any order.
-- Ranks set since 0032 were on the oldest-first scale, so they start again from the new default.
DROP INDEX IF EXISTS work_items_rank_idx;
UPDATE work_items SET rank = NULL WHERE rank IS NOT NULL;
CREATE INDEX IF NOT EXISTS work_items_place_idx ON work_items (project_id, (COALESCE(rank, -number * 1024.0::float8)));
