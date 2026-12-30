-- Test reports that someone saved: a release report keeps its numbers as they were that day, so what
-- was handed over doesn't change when testing goes on. `scope` says what it is about, a milestone or
-- chosen runs, so it can be made again with today's results.
CREATE TABLE test_reports (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  owner_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name       text NOT NULL,
  note       text NOT NULL DEFAULT '',
  -- Without this only its owner sees it.
  shared     boolean NOT NULL DEFAULT false,
  scope      jsonb NOT NULL,
  data       jsonb NOT NULL,
  -- When the numbers were taken.
  made_at    timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX test_reports_project_idx ON test_reports (project_id, created_at DESC);
CREATE INDEX test_reports_owner_idx ON test_reports (owner_id);
