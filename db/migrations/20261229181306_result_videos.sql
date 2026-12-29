-- A video of a test in a browser run, to watch what led up to a failure. Only the newest few of each test are kept.
CREATE TABLE result_videos (
  result_id   uuid PRIMARY KEY REFERENCES test_results(id) ON DELETE CASCADE,
  mime        text NOT NULL CHECK (mime = 'video/webm'),
  data        bytea NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
