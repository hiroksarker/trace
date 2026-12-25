-- Bringing in a connected repository's past work (pull requests, branches, commits from before
-- its webhook existed): where that stands, for the Repositories page.
ALTER TABLE project_repositories
  ADD COLUMN backfill_state  text CHECK (backfill_state IN ('running', 'done', 'failed')),
  ADD COLUMN backfill_detail text,
  ADD COLUMN backfill_at     timestamptz;
