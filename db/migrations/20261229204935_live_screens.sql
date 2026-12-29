-- The screen of each test while it runs, for people who watch. Only the newest picture is there, and it goes
-- when the test ends, so it is kept out of the write-ahead log.
CREATE UNLOGGED TABLE live_screens (
  result_id uuid PRIMARY KEY REFERENCES test_results(id) ON DELETE CASCADE,
  seq       int NOT NULL DEFAULT 1,
  data      bytea NOT NULL,
  at        timestamptz NOT NULL DEFAULT now()
);
