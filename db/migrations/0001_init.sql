-- Trace core schema: planning and testing share one database.
-- Owned by the NestJS API (it runs these files in order); Go services read
-- the same tables and write only test_runs, test_results and notifications.

CREATE TABLE workspaces (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  email        text NOT NULL,
  name         text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, email)
);

CREATE TABLE projects (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id     uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  key              text NOT NULL CHECK (key ~ '^[A-Z][A-Z0-9]{1,9}$'),
  name             text NOT NULL,
  next_item_number int  NOT NULL DEFAULT 1,
  next_case_number int  NOT NULL DEFAULT 1,
  next_run_number  int  NOT NULL DEFAULT 1,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, key)
);

CREATE TABLE sprints (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name       text NOT NULL,
  starts_on  date,
  ends_on    date
);

CREATE TABLE releases (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id  uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name        text NOT NULL,
  target_date date,
  status      text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'released')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, name)
);

CREATE TABLE work_items (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id         uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  number             int  NOT NULL,
  type               text NOT NULL CHECK (type IN ('epic', 'story', 'task', 'bug')),
  title              text NOT NULL,
  description        text NOT NULL DEFAULT '',
  status             text NOT NULL DEFAULT 'backlog'
                     CHECK (status IN ('backlog', 'todo', 'in_progress', 'in_review', 'done')),
  priority           text NOT NULL DEFAULT 'none'
                     CHECK (priority IN ('none', 'low', 'medium', 'high', 'urgent')),
  severity           text CHECK (severity IN ('minor', 'major', 'critical')),
  parent_id          uuid REFERENCES work_items(id) ON DELETE SET NULL,
  sprint_id          uuid REFERENCES sprints(id) ON DELETE SET NULL,
  release_id         uuid REFERENCES releases(id) ON DELETE SET NULL,
  assignee_id        uuid REFERENCES users(id) ON DELETE SET NULL,
  found_in_result_id uuid,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, number)
);
CREATE INDEX work_items_release_idx ON work_items (release_id);
CREATE INDEX work_items_sprint_idx ON work_items (sprint_id);

CREATE TABLE acceptance_criteria (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  work_item_id uuid NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
  text         text NOT NULL,
  position     int  NOT NULL DEFAULT 0
);

CREATE TABLE test_cases (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id     uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  number         int  NOT NULL,
  title          text NOT NULL,
  preconditions  text NOT NULL DEFAULT '',
  steps          jsonb NOT NULL DEFAULT '[]',
  automation_key text,
  tags           text[] NOT NULL DEFAULT '{}',
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, number),
  UNIQUE (project_id, automation_key)
);

CREATE TABLE criterion_coverage (
  criterion_id uuid NOT NULL REFERENCES acceptance_criteria(id) ON DELETE CASCADE,
  test_case_id uuid NOT NULL REFERENCES test_cases(id) ON DELETE CASCADE,
  PRIMARY KEY (criterion_id, test_case_id)
);

CREATE TABLE test_runs (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id   uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  number       int  NOT NULL,
  name         text NOT NULL,
  source       text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'ci')),
  release_id   uuid REFERENCES releases(id) ON DELETE SET NULL,
  sprint_id    uuid REFERENCES sprints(id) ON DELETE SET NULL,
  commit_sha   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  UNIQUE (project_id, number)
);

CREATE TABLE test_results (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id       uuid NOT NULL REFERENCES test_runs(id) ON DELETE CASCADE,
  test_case_id uuid NOT NULL REFERENCES test_cases(id) ON DELETE CASCADE,
  status       text NOT NULL DEFAULT 'untested'
               CHECK (status IN ('untested', 'passed', 'failed', 'blocked', 'skipped')),
  duration_ms  int,
  message      text,
  evidence     jsonb NOT NULL DEFAULT '[]',
  recorded_by  text NOT NULL DEFAULT 'system',
  recorded_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (run_id, test_case_id)
);

ALTER TABLE work_items
  ADD CONSTRAINT work_items_found_in_result_fk
  FOREIGN KEY (found_in_result_id) REFERENCES test_results(id) ON DELETE SET NULL;

-- Every change by a person or an agent, one row per change.
CREATE TABLE history (
  id          bigserial PRIMARY KEY,
  project_id  uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  entity_type text NOT NULL,
  entity_id   uuid NOT NULL,
  actor       text NOT NULL,
  action      text NOT NULL,
  changes     jsonb NOT NULL DEFAULT '{}',
  at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX history_entity_idx ON history (entity_type, entity_id, at);

CREATE TABLE notifications (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       text NOT NULL,
  title      text NOT NULL,
  payload    jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at    timestamptz
);
CREATE INDEX notifications_user_idx ON notifications (user_id, created_at DESC);
