-- Steps that many test cases share ("Sign in as a shopper"), written once, and test data: a table on a case
-- whose steps repeat for every row. A case keeps a copy of its shared steps, marked with the set they came
-- from, so everything that reads a case's steps (runs, exports, AI, the browser runner) works as before.
CREATE TABLE shared_steps (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title      text NOT NULL,
  steps      jsonb NOT NULL DEFAULT '[]',
  created_by text NOT NULL,
  updated_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX shared_steps_title_idx ON shared_steps (project_id, lower(title));

-- {"columns": ["card", "result"], "rows": [["Visa", "Paid"], ["Expired", "Refused"]]}; null for none.
ALTER TABLE test_cases ADD COLUMN data_table jsonb;

-- One test in a run, once per row of its data as it was when the test joined the run.
CREATE TABLE test_result_rows (
  result_id   uuid NOT NULL REFERENCES test_results(id) ON DELETE CASCADE,
  position    int  NOT NULL,
  -- [["card", "Visa"], ["result", "Paid"]], in the table's order.
  cells       jsonb NOT NULL,
  status      text NOT NULL DEFAULT 'untested'
              CHECK (status IN ('untested', 'passed', 'failed', 'blocked', 'retest', 'skipped')),
  message     text,
  recorded_by text,
  recorded_at timestamptz,
  PRIMARY KEY (result_id, position)
);
