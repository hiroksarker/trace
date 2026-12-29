-- An exploration shows each part of each page, on its picture, with the tests that are possible there.

-- Pages with links that were left for another time.
ALTER TABLE app_explorations ADD COLUMN pages_left int NOT NULL DEFAULT 0;

ALTER TABLE exploration_drafts
  -- The page and the part of it (its place in the page's list) a test is about. Both empty for a flow over several pages,
  -- the part alone for a test of a whole page.
  ADD COLUMN page     text,
  ADD COLUMN section  int,
  ADD COLUMN kind     text NOT NULL DEFAULT 'works' CHECK (kind IN ('works', 'refused', 'moves', 'looks', 'flow')),
  -- 1 is the most important.
  ADD COLUMN priority smallint NOT NULL DEFAULT 2 CHECK (priority BETWEEN 1 AND 3),
  -- False while a person still has to say what the page should show at the end.
  ADD COLUMN ready    boolean NOT NULL DEFAULT true;

-- A picture of each whole page a runner saw.
CREATE TABLE exploration_pictures (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  exploration_id uuid NOT NULL REFERENCES app_explorations(id) ON DELETE CASCADE,
  path           text NOT NULL,
  data           bytea NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (exploration_id, path)
);

-- Where the app of a git project most likely answers, for one that has no tests yet.
ALTER TABLE code_projects ADD COLUMN site text;
