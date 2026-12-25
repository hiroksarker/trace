-- Releases carry what Jira's Releases page shows for a version: a start date, a description,
-- a driver (the person who sees it out) and whether it is archived, beside the release date
-- (target_date) and released status they already had. Archived sits apart from released, as
-- in Jira: an archived version keeps whether it shipped.
ALTER TABLE releases ADD COLUMN IF NOT EXISTS start_date  date;
ALTER TABLE releases ADD COLUMN IF NOT EXISTS description text NOT NULL DEFAULT '';
ALTER TABLE releases ADD COLUMN IF NOT EXISTS driver_id   uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE releases ADD COLUMN IF NOT EXISTS archived    boolean NOT NULL DEFAULT false;
-- When it was marked released in Trace.
ALTER TABLE releases ADD COLUMN IF NOT EXISTS released_at timestamptz;
-- Jira's own order of its versions (its sequence), so the list reads as Jira's does:
-- newest version first. Releases made in Trace have none and come above those from Jira.
ALTER TABLE releases ADD COLUMN IF NOT EXISTS position int;
-- The Jira version a release came from, so a later sync updates the same one after a rename.
ALTER TABLE releases ADD COLUMN IF NOT EXISTS external_id text;
