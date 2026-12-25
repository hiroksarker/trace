-- Custom workflows: each project names its own statuses ("Ready for QA", "UAT In Progress"),
-- in board order, and ties each to one of the five built-in stages. The stage stays in
-- work_items.status, so readiness, dashboards, TQL `status` and agents keep working; the
-- project's own status is work_items.state_id.
CREATE TABLE workflow_states (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name       text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 60),
  stage      text NOT NULL CHECK (stage IN ('backlog', 'todo', 'in_progress', 'in_review', 'done')),
  position   integer NOT NULL
);
CREATE UNIQUE INDEX workflow_states_name_idx ON workflow_states (project_id, lower(btrim(name)));
CREATE INDEX workflow_states_project_idx ON workflow_states (project_id, position);

ALTER TABLE work_items ADD COLUMN state_id uuid REFERENCES workflow_states(id) ON DELETE SET NULL;
CREATE INDEX work_items_state_idx ON work_items (state_id);

-- Every project starts with the five stages as its statuses.
CREATE FUNCTION seed_workflow(p uuid) RETURNS void LANGUAGE sql AS $$
  INSERT INTO workflow_states (project_id, name, stage, position)
  VALUES (p, 'Backlog', 'backlog', 0), (p, 'To do', 'todo', 1), (p, 'In progress', 'in_progress', 2),
         (p, 'In review', 'in_review', 3), (p, 'Done', 'done', 4)
$$;

CREATE FUNCTION projects_seed_workflow() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM seed_workflow(NEW.id);
  RETURN NEW;
END $$;
CREATE TRIGGER projects_seed_workflow AFTER INSERT ON projects FOR EACH ROW EXECUTE FUNCTION projects_seed_workflow();

-- Keeps an item's status (stage) and state in step, whichever one a writer sets:
-- a new state sets the stage; a new stage picks the first state of that stage,
-- unless the item's state already belongs to it.
CREATE FUNCTION work_items_sync_state() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s text;
BEGIN
  IF NEW.state_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.state_id IS DISTINCT FROM OLD.state_id) THEN
    SELECT stage INTO s FROM workflow_states WHERE id = NEW.state_id AND project_id = NEW.project_id;
    IF s IS NULL THEN RAISE EXCEPTION 'that status is not in this project''s workflow' USING ERRCODE = '23503'; END IF;
    NEW.status := s;
  ELSIF TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status OR NEW.state_id IS NULL THEN
    IF NEW.state_id IS NULL OR NOT EXISTS (SELECT 1 FROM workflow_states WHERE id = NEW.state_id AND stage = NEW.status) THEN
      NEW.state_id := (SELECT id FROM workflow_states WHERE project_id = NEW.project_id AND stage = NEW.status ORDER BY position LIMIT 1);
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER work_items_sync_state BEFORE INSERT OR UPDATE OF status, state_id ON work_items
  FOR EACH ROW EXECUTE FUNCTION work_items_sync_state();

-- Finds a status by name, or adds it after the last status of the same or an earlier stage.
CREATE FUNCTION workflow_state_for(p uuid, n text, st text) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE sid uuid; pos integer;
BEGIN
  SELECT id INTO sid FROM workflow_states WHERE project_id = p AND lower(btrim(name)) = lower(btrim(n));
  IF sid IS NOT NULL THEN RETURN sid; END IF;
  SELECT COALESCE(max(position) + 1, 0) INTO pos FROM workflow_states WHERE project_id = p
    AND array_position(ARRAY['backlog','todo','in_progress','in_review','done'], stage)
     <= array_position(ARRAY['backlog','todo','in_progress','in_review','done'], st);
  UPDATE workflow_states SET position = position + 1 WHERE project_id = p AND position >= pos;
  INSERT INTO workflow_states (project_id, name, stage, position) VALUES (p, btrim(n), st, pos) RETURNING id INTO sid;
  RETURN sid;
END $$;

-- Existing projects and items.
SELECT seed_workflow(id) FROM projects;
UPDATE work_items w SET state_id = s.id FROM workflow_states s
WHERE s.project_id = w.project_id AND s.stage = w.status AND s.position < 5;

-- Imported Jira statuses kept as labels before this: make them real statuses, then drop the labels.
DO $$
DECLARE r record; sid uuid;
BEGIN
  FOR r IN
    SELECT w.project_id, l AS label, mode() WITHIN GROUP (ORDER BY w.status) AS stage
    FROM work_items w, unnest(w.labels) AS l WHERE l LIKE 'jira-status:%'
    GROUP BY w.project_id, l
  LOOP
    SELECT id INTO sid FROM workflow_states
    WHERE project_id = r.project_id AND lower(regexp_replace(btrim(name), '[^a-zA-Z0-9]+', '-', 'g')) = substr(r.label, 13);
    IF sid IS NULL THEN
      sid := workflow_state_for(r.project_id, initcap(replace(substr(r.label, 13), '-', ' ')), r.stage);
    END IF;
    UPDATE work_items SET state_id = sid, labels = array_remove(labels, r.label)
    WHERE project_id = r.project_id AND r.label = ANY(labels) AND status = (SELECT stage FROM workflow_states WHERE id = sid);
  END LOOP;
END $$;
