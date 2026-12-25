-- Failure triage: the latest grouping of a run's failures by likely cause.
-- One report per run; triaging again replaces it.
CREATE TABLE run_triage (
  run_id     uuid PRIMARY KEY REFERENCES test_runs(id) ON DELETE CASCADE,
  report     jsonb NOT NULL,
  model      text,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
