-- Issue types, as in Jira: each project names its own (QA Subtask, Dev Subtask, Customer
-- Ask), and each is based on one of the four built-in types. The base stays in
-- work_items.type, so readiness, AI drafts, triage and agents keep working; the project's
-- own type is work_items.item_type_id. A subtask type's items sit under a parent item.
CREATE TABLE item_types (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name       text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 60),
  base       text NOT NULL CHECK (base IN ('epic', 'story', 'task', 'bug')),
  subtask    boolean NOT NULL DEFAULT false,
  position   integer NOT NULL,
  CHECK (NOT (subtask AND base = 'epic'))
);
CREATE UNIQUE INDEX item_types_name_idx ON item_types (project_id, lower(btrim(name)));
CREATE INDEX item_types_project_idx ON item_types (project_id, position);

ALTER TABLE work_items ADD COLUMN item_type_id uuid REFERENCES item_types(id) ON DELETE SET NULL;
CREATE INDEX work_items_item_type_idx ON work_items (item_type_id);
-- Subtask lists and counts read children by parent.
CREATE INDEX IF NOT EXISTS work_items_parent_idx ON work_items (parent_id);

-- Every project starts with the four built-in types and a plain Subtask.
CREATE FUNCTION seed_item_types(p uuid) RETURNS void LANGUAGE sql AS $$
  INSERT INTO item_types (project_id, name, base, subtask, position)
  VALUES (p, 'Epic', 'epic', false, 0), (p, 'Story', 'story', false, 1), (p, 'Task', 'task', false, 2),
         (p, 'Bug', 'bug', false, 3), (p, 'Subtask', 'task', true, 4)
$$;

CREATE FUNCTION projects_seed_item_types() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM seed_item_types(NEW.id);
  RETURN NEW;
END $$;
CREATE TRIGGER projects_seed_item_types AFTER INSERT ON projects FOR EACH ROW EXECUTE FUNCTION projects_seed_item_types();

-- Keeps the base type and the project's type in step:
--  * a new item_type_id sets type to its base (and gives a new bug a severity, or takes it away);
--  * an item without one, or whose base type changed alone, gets the first non-subtask type of its base.
CREATE FUNCTION work_items_sync_item_type() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE b text;
BEGIN
  IF NEW.item_type_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.item_type_id IS DISTINCT FROM OLD.item_type_id) THEN
    SELECT base INTO b FROM item_types WHERE id = NEW.item_type_id;
    IF b IS NOT NULL AND b <> NEW.type THEN
      NEW.type := b;
      NEW.severity := CASE WHEN b = 'bug' THEN COALESCE(NEW.severity, 'major') END;
    END IF;
  ELSIF NEW.item_type_id IS NULL
     OR (TG_OP = 'UPDATE' AND NEW.type IS DISTINCT FROM OLD.type
         AND (SELECT base FROM item_types WHERE id = NEW.item_type_id) IS DISTINCT FROM NEW.type) THEN
    SELECT id INTO NEW.item_type_id FROM item_types
    WHERE project_id = NEW.project_id AND base = NEW.type AND NOT subtask ORDER BY position LIMIT 1;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER work_items_sync_item_type BEFORE INSERT OR UPDATE OF item_type_id, type ON work_items
  FOR EACH ROW EXECUTE FUNCTION work_items_sync_item_type();

-- A project's type by name (any case), added after the last type when it's new.
CREATE FUNCTION item_type_for(p uuid, type_name text, type_base text, is_subtask boolean) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE found uuid;
BEGIN
  SELECT id INTO found FROM item_types WHERE project_id = p AND lower(btrim(name)) = lower(btrim(type_name));
  IF found IS NOT NULL THEN RETURN found; END IF;
  INSERT INTO item_types (project_id, name, base, subtask, position)
  VALUES (p, btrim(type_name), type_base, is_subtask AND type_base <> 'epic',
          (SELECT COALESCE(max(position) + 1, 0) FROM item_types WHERE project_id = p))
  RETURNING id INTO found;
  RETURN found;
END $$;

DO $$
DECLARE p uuid;
BEGIN
  FOR p IN SELECT id FROM projects LOOP
    PERFORM seed_item_types(p);
  END LOOP;
END $$;

UPDATE work_items w SET item_type_id = t.id
FROM item_types t
WHERE t.project_id = w.project_id AND t.base = w.type AND NOT t.subtask
  AND t.position = (SELECT min(position) FROM item_types x WHERE x.project_id = w.project_id AND x.base = w.type AND NOT x.subtask);
