-- Scrum as the Scrum Guide (2020) describes it, on top of the Jira-style sprint loop:
-- a Product Goal the backlog works toward, a Sprint Review that says whether the Sprint Goal was met,
-- and a Sprint Retrospective whose improvements become work in the next sprint.

-- The Product Goal: the long-term objective for the team, one at a time. A goal is achieved or
-- abandoned before the next one is set, and old goals stay as the project's history.
CREATE TABLE IF NOT EXISTS product_goals (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id  uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  statement   text NOT NULL CHECK (length(statement) BETWEEN 1 AND 1000),
  -- How the team will know it is reached (a measure, a date, a user outcome).
  measure     text NOT NULL DEFAULT '',
  state       text NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'achieved', 'abandoned')),
  note        text NOT NULL DEFAULT '',
  created_by  text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  closed_at   timestamptz
);
-- One active Product Goal per project.
CREATE UNIQUE INDEX IF NOT EXISTS product_goals_one_active ON product_goals (project_id) WHERE state = 'active';
CREATE INDEX IF NOT EXISTS product_goals_project ON product_goals (project_id, created_at DESC);

-- The Product Goal a sprint was started toward.
ALTER TABLE sprints ADD COLUMN IF NOT EXISTS product_goal_id uuid REFERENCES product_goals(id) ON DELETE SET NULL;

-- Sprint Review: whether the Sprint Goal was met, and what stakeholders said about the increment.
ALTER TABLE sprints ADD COLUMN IF NOT EXISTS goal_outcome text CHECK (goal_outcome IN ('met', 'partly', 'not_met'));
ALTER TABLE sprints ADD COLUMN IF NOT EXISTS review_notes text NOT NULL DEFAULT '';

-- Sprint Retrospective: what went well, what to improve, and the improvement items it created
-- ({ wentWell, improve, actions: [ref], at, by }).
ALTER TABLE sprints ADD COLUMN IF NOT EXISTS retro jsonb;
