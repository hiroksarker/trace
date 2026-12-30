-- A test plan made from the code of a git project: what its pages hold, and the tests that follow from it.

-- Whether the runner is new enough to read pages out of code.
ALTER TABLE runner_folders ADD COLUMN plans boolean NOT NULL DEFAULT false;

CREATE TABLE code_plans (
  code_project_id uuid PRIMARY KEY REFERENCES code_projects(id) ON DELETE CASCADE,
  status          text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'reading', 'ready', 'failed')),
  error           text,
  -- Pages, files, fields, rules, buttons and messages. Never the code.
  map             jsonb,
  -- Where its tests ran last.
  base_url        text,
  environment_id  uuid REFERENCES test_environments(id) ON DELETE SET NULL,
  read_at         timestamptz,
  created_by      text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE code_plan_tests (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code_project_id uuid NOT NULL REFERENCES code_plans(code_project_id) ON DELETE CASCADE,
  -- What in the code it is about, so reading again finds it.
  key             text NOT NULL,
  position        int NOT NULL,
  use_case        text NOT NULL,
  title           text NOT NULL,
  goal            text NOT NULL,
  -- [{kind: do | check, text, at: "src/pages/Cart.jsx:42"}]
  steps           jsonb NOT NULL,
  -- The routes it goes over.
  pages           jsonb NOT NULL DEFAULT '[]',
  -- 1 is the most important.
  priority        smallint NOT NULL DEFAULT 2 CHECK (priority BETWEEN 1 AND 3),
  -- False while a person still has to say what the page should show at the end.
  ready           boolean NOT NULL DEFAULT true,
  -- Changed by a person: reading the code again leaves it as it is.
  edited          boolean NOT NULL DEFAULT false,
  left_out        boolean NOT NULL DEFAULT false,
  -- The code no longer calls for it.
  gone            boolean NOT NULL DEFAULT false,
  test_case_id    uuid REFERENCES test_cases(id) ON DELETE SET NULL,
  -- The steps as last written to that case. One that a person changed since is left alone.
  case_steps      jsonb,
  UNIQUE (code_project_id, key)
);
CREATE INDEX code_plan_tests_case_idx ON code_plan_tests (test_case_id);
