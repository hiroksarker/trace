-- Automated tests as a team runs them every day: suites that run on a schedule, the environments they run
-- against, steps that find a renamed button again, and an explorer that drafts tests from the app itself.

-- Where an app under test runs, and the values its tests need. A secret value is kept encrypted (secret-box.ts).
CREATE TABLE test_environments (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name       text NOT NULL,
  base_url   text NOT NULL,
  -- [{"name": "user", "value": "ann@example.com"}, {"name": "password", "sealed": "v1...."}]
  variables  jsonb NOT NULL DEFAULT '[]',
  created_by text NOT NULL,
  updated_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX test_environments_name_idx ON test_environments (project_id, lower(name));

-- A named set of cases to run as one: those picked by hand, and every case with the tag.
CREATE TABLE test_suites (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id     uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name           text NOT NULL,
  description    text NOT NULL DEFAULT '',
  tag            text,
  environment_id uuid REFERENCES test_environments(id) ON DELETE SET NULL,
  heal           boolean NOT NULL DEFAULT true,
  created_by     text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX test_suites_name_idx ON test_suites (project_id, lower(name));

CREATE TABLE test_suite_cases (
  suite_id     uuid NOT NULL REFERENCES test_suites(id) ON DELETE CASCADE,
  test_case_id uuid NOT NULL REFERENCES test_cases(id) ON DELETE CASCADE,
  PRIMARY KEY (suite_id, test_case_id)
);
CREATE INDEX test_suite_cases_case_idx ON test_suite_cases (test_case_id);

-- When a suite runs by itself. Times are read in the schedule's own time zone.
CREATE TABLE suite_schedules (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id   uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  suite_id     uuid NOT NULL REFERENCES test_suites(id) ON DELETE CASCADE,
  every        text NOT NULL CHECK (every IN ('hour', 'day', 'week', 'month')),
  step         int NOT NULL DEFAULT 1 CHECK (step BETWEEN 1 AND 31),
  at_time      text NOT NULL DEFAULT '09:00',
  weekdays     int[] NOT NULL DEFAULT '{}',
  -- 1 to 28, or 0 for the last day of the month.
  month_day    int NOT NULL DEFAULT 1 CHECK (month_day BETWEEN 0 AND 28),
  timezone     text NOT NULL DEFAULT 'UTC',
  starts_on    date NOT NULL,
  ends_on      date,
  enabled      boolean NOT NULL DEFAULT true,
  -- Why Trace paused it, when it did.
  paused_why   text,
  -- What the last turn did when it started no run.
  last_note    text,
  -- Runs before this don't count towards pausing it.
  counted_from timestamptz NOT NULL DEFAULT now(),
  next_run_at  timestamptz,
  last_run_at  timestamptz,
  -- It runs with this member's access.
  owner_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_by   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX suite_schedules_due_idx ON suite_schedules (next_run_at) WHERE enabled;
CREATE INDEX suite_schedules_suite_idx ON suite_schedules (suite_id);
CREATE INDEX suite_schedules_project_idx ON suite_schedules (project_id);

ALTER TABLE test_runs
  ADD COLUMN environment_id uuid REFERENCES test_environments(id) ON DELETE SET NULL,
  ADD COLUMN suite_id uuid REFERENCES test_suites(id) ON DELETE SET NULL,
  ADD COLUMN schedule_id uuid REFERENCES suite_schedules(id) ON DELETE SET NULL,
  ADD COLUMN heal boolean NOT NULL DEFAULT false;
CREATE INDEX test_runs_suite_idx ON test_runs (suite_id, created_at DESC) WHERE suite_id IS NOT NULL;
CREATE INDEX test_runs_schedule_idx ON test_runs (schedule_id, created_at DESC) WHERE schedule_id IS NOT NULL;

-- The oldest runner that can follow the job's plan, so one that would skip a step never gets it.
ALTER TABLE browser_jobs ADD COLUMN needs smallint NOT NULL DEFAULT 1;

-- Which runners asked for work, and when they last did.
CREATE TABLE browser_runners (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name         text NOT NULL,
  version      smallint NOT NULL DEFAULT 1,
  seen_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, name)
);

-- A button or field a runner found under a new name. A person decides whether the test should say so.
CREATE TABLE step_heals (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id   uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  test_case_id uuid NOT NULL REFERENCES test_cases(id) ON DELETE CASCADE,
  run_id       uuid REFERENCES test_runs(id) ON DELETE SET NULL,
  step         int NOT NULL,
  was          text NOT NULL,
  found        text NOT NULL,
  times        int NOT NULL DEFAULT 1,
  status       text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'accepted', 'dismissed')),
  decided_by   text,
  decided_at   timestamptz,
  first_at     timestamptz NOT NULL DEFAULT now(),
  last_at      timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX step_heals_waiting_idx ON step_heals (test_case_id, was, found) WHERE status = 'waiting';
CREATE INDEX step_heals_project_idx ON step_heals (project_id, status, last_at DESC);

-- A walk through an app by a runner: the pages it saw, and what was wrong on them.
CREATE TABLE app_explorations (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id     uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  environment_id uuid REFERENCES test_environments(id) ON DELETE SET NULL,
  base_url       text NOT NULL,
  start_path     text NOT NULL DEFAULT '/',
  max_pages      int NOT NULL DEFAULT 15 CHECK (max_pages BETWEEN 1 AND 50),
  goal           text NOT NULL DEFAULT '',
  -- A case whose steps are followed first, such as signing in.
  first_case_id  uuid REFERENCES test_cases(id) ON DELETE SET NULL,
  first_steps    jsonb NOT NULL DEFAULT '[]',
  status         text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'done', 'failed')),
  pages          jsonb NOT NULL DEFAULT '[]',
  problems       jsonb NOT NULL DEFAULT '[]',
  error          text,
  claimed_by     text,
  claimed_at     timestamptz,
  finished_at    timestamptz,
  created_by     text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX app_explorations_project_idx ON app_explorations (project_id, created_at DESC);
CREATE INDEX app_explorations_queue_idx ON app_explorations (created_at) WHERE status IN ('queued', 'running');

-- Tests drafted from an exploration. One becomes a test case only when a person accepts it.
CREATE TABLE exploration_drafts (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  exploration_id uuid NOT NULL REFERENCES app_explorations(id) ON DELETE CASCADE,
  position       int NOT NULL,
  title          text NOT NULL,
  why            text NOT NULL DEFAULT '',
  steps          jsonb NOT NULL,
  written_by     text NOT NULL DEFAULT 'rules' CHECK (written_by IN ('rules', 'ai')),
  status         text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'accepted', 'rejected')),
  test_case_id   uuid REFERENCES test_cases(id) ON DELETE SET NULL,
  decided_by     text,
  decided_at     timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX exploration_drafts_exploration_idx ON exploration_drafts (exploration_id, position);
