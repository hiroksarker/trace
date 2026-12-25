-- AI quality: evaluations of an AI feature or agent over many tries (from qa_agent's qa_ai_eval.py or
-- raw tries Trace measures itself), the project's gate, and a person's decision. The gate never
-- passes an evaluation by itself: its best verdict is "awaiting approval".
CREATE TABLE ai_evals (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id    uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name          text NOT NULL,
  agent         text,
  model         text,
  source        text NOT NULL,
  release_id    uuid REFERENCES releases(id) ON DELETE SET NULL,
  k             int[] NOT NULL DEFAULT '{}',
  metrics       jsonb NOT NULL,
  failures      jsonb NOT NULL DEFAULT '{}',
  tasks         jsonb NOT NULL DEFAULT '[]',
  gate          jsonb NOT NULL,
  decision      text CHECK (decision IN ('approved', 'rejected')),
  decision_note text,
  decided_by    text,
  decided_at    timestamptz,
  created_by    text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ai_evals_project_idx ON ai_evals (project_id, created_at DESC);

-- A project's own bars; without a row the default gate applies.
CREATE TABLE ai_quality_gates (
  project_id uuid PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  checks     jsonb NOT NULL,
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
