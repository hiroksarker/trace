-- Test design from QA practice: a test plan and a QA sign-off per milestone,
-- and exploratory charters that a person runs and records.

-- One plan per milestone (release). The sign-off is one person's decision,
-- with a note on what they checked and the checklist as it stood.
CREATE TABLE IF NOT EXISTS test_plans (
  release_id       uuid PRIMARY KEY REFERENCES releases(id) ON DELETE CASCADE,
  scope            text NOT NULL DEFAULT '',
  approach         text NOT NULL DEFAULT '',
  environments     text NOT NULL DEFAULT '',
  entry_criteria   text NOT NULL DEFAULT '',
  exit_criteria    text NOT NULL DEFAULT '',
  out_of_scope     text NOT NULL DEFAULT '',
  updated_by       text,
  updated_at       timestamptz NOT NULL DEFAULT now(),
  signed_off_by    text,
  signed_off_name  text,
  signed_off_at    timestamptz,
  signoff_note     text,
  signoff_snapshot jsonb
);

-- Exploratory charters: explore <area> with <resources> to discover <information>.
-- A session is recorded by a person and never counts as test coverage.
CREATE TABLE IF NOT EXISTS test_charters (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id   uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  release_id   uuid REFERENCES releases(id) ON DELETE SET NULL,
  work_item_id uuid REFERENCES work_items(id) ON DELETE CASCADE,
  kind         text NOT NULL,
  title        text NOT NULL,
  explore      text NOT NULL,
  with_what    text NOT NULL,
  discover     text NOT NULL,
  setup        text NOT NULL DEFAULT '',
  ideas        jsonb NOT NULL DEFAULT '[]',
  time_box     int  NOT NULL DEFAULT 30,
  tester_id    uuid REFERENCES users(id) ON DELETE SET NULL,
  status       text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'in_progress', 'done')),
  notes        text NOT NULL DEFAULT '',
  started_at   timestamptz,
  ended_at     timestamptz,
  created_by   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS test_charters_project_idx ON test_charters (project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS test_charters_item_idx ON test_charters (work_item_id);
