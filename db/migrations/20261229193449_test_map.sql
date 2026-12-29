-- The map of a browser run: which pages its tests went to and what they did there, written while they run.
-- One picture of each page is enough for a whole run.
CREATE TABLE run_pages (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id      uuid NOT NULL REFERENCES test_runs(id) ON DELETE CASCADE,
  path        text NOT NULL,
  data        bytea NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (run_id, path)
);

-- Where on the page is kept as parts of the window: x 0.5 is the middle, and y over 1 is further down.
CREATE TABLE result_moves (
  result_id   uuid NOT NULL REFERENCES test_results(id) ON DELETE CASCADE,
  seq         int  NOT NULL,
  step        int  NOT NULL,
  kind        text NOT NULL CHECK (kind IN ('open', 'click', 'fill', 'select', 'check', 'press', 'see', 'arrive', 'stop')),
  path        text NOT NULL,
  target      text,
  box         real[],
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (result_id, seq)
);
