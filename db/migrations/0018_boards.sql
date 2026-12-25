-- Boards, as in Jira: a project can have several, each with its own filter (a TQL query
-- inside the project) and its own columns, each column holding one or more statuses.
-- `columns` NULL means one column per status, in workflow order, which follows workflow
-- changes. A status in no column is "unmapped" and its items stay off that board.
CREATE TABLE boards (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name       text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  query      text NOT NULL DEFAULT '' CHECK (length(query) <= 2000),
  -- [{"name": "QA", "states": [state ids]}]
  columns    jsonb CHECK (columns IS NULL OR jsonb_typeof(columns) = 'array'),
  position   int NOT NULL DEFAULT 0,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX boards_name_idx ON boards (project_id, lower(btrim(name)));
CREATE INDEX boards_project_idx ON boards (project_id, position);

-- Every project starts with one board showing all its work, named like Jira's ("PE board").
CREATE FUNCTION seed_board() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO boards (project_id, name) VALUES (NEW.id, NEW.key || ' board') ON CONFLICT DO NOTHING;
  RETURN NEW;
END $$;
CREATE TRIGGER projects_seed_board AFTER INSERT ON projects FOR EACH ROW EXECUTE FUNCTION seed_board();

INSERT INTO boards (project_id, name) SELECT id, key || ' board' FROM projects ON CONFLICT DO NOTHING;
