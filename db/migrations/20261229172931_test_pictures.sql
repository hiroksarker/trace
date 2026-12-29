-- What a page should look like: the picture a person approved for a test, and the newest one that differs from it.
CREATE TABLE test_pictures (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id    uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  test_case_id  uuid NOT NULL REFERENCES test_cases(id) ON DELETE CASCADE,
  -- The name in the step: Page looks like "Checkout".
  name          text NOT NULL,
  -- new: nobody has approved one yet. same: the last run matched. changed: waits for a person. bug: a person said no.
  status        text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'same', 'changed', 'bug')),
  approved      bytea,
  approved_hash text,
  approved_from text,
  approved_by   text,
  approved_at   timestamptz,
  -- Kept only while it differs from the approved one.
  latest        bytea,
  latest_hash   text,
  latest_from   text,
  -- The share of the picture that changed (0 to 1), and where: [{"x": 0, "y": 16, "width": 320, "height": 48}]
  changed       real NOT NULL DEFAULT 0,
  areas         jsonb NOT NULL DEFAULT '[]',
  run_id        uuid REFERENCES test_runs(id) ON DELETE SET NULL,
  step          integer NOT NULL,
  seen_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (test_case_id, name)
);
CREATE INDEX test_pictures_project_idx ON test_pictures (project_id, status);
