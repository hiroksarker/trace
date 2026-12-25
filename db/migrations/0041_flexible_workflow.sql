-- A workflow that fits how a team really works, as Jira lets it be configured:
--  * statuses that only some issue types use (a Bug-subtask's "Resolved", a story's "Ready for UAT");
--  * side statuses (Blocked, On Hold) reachable from anywhere, that send the item back where it came from;
--  * moves only some items or people may take (an "Internal" ticket skips UAT; only QA verifies a fix);
--  * more entry checks: a note on the move, a link, fields filled in, checklists ticked, subtasks of some types;
--  * a resolution (Duplicate, Won't Fix), custom fields and checklists (Definition of Ready / Done);
--  * an issue type above epics (Initiative), WIP limits, kanban boards, and statuses that count as
--    sprint-complete before Done (UAT Complete).
-- Everything is off or empty by default, so existing projects work as before.

-- Statuses per issue type, and side statuses.
ALTER TABLE workflow_states
  -- The issue types that use this status; empty means every type.
  ADD COLUMN item_types uuid[] NOT NULL DEFAULT '{}',
  -- Reachable from any status, and an item in it can go back to the status it came from.
  ADD COLUMN side boolean NOT NULL DEFAULT false,
  -- Settings for the entry checks: which subtask types count, titles to skip, which link, which fields, which checklists.
  ADD COLUMN check_options jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(check_options) = 'object');

ALTER TABLE workflow_states DROP CONSTRAINT IF EXISTS workflow_states_enter_checks_check;
ALTER TABLE workflow_states ADD CONSTRAINT workflow_states_enter_checks_check CHECK (enter_checks <@ ARRAY[
  'assignee_set', 'subtasks_done', 'no_open_bugs', 'criteria_covered', 'tests_passed',
  'note_given', 'link_present', 'fields_set', 'checklist_done'
]);

-- Conditions on one move, as a Jira transition has: only items with one of these labels, of these
-- issue types, and people in these project roles may take it. Empty means no condition.
ALTER TABLE workflow_transitions
  ADD COLUMN labels text[] NOT NULL DEFAULT '{}',
  ADD COLUMN item_types uuid[] NOT NULL DEFAULT '{}',
  ADD COLUMN roles uuid[] NOT NULL DEFAULT '{}';

ALTER TABLE work_items
  -- Why a finished item finished: Done, Duplicate, Won't Fix, Obsolete... Cleared when it reopens.
  ADD COLUMN resolution text CHECK (resolution IS NULL OR length(btrim(resolution)) BETWEEN 1 AND 60),
  -- The status an item was in before it entered a side status, so it can go back.
  ADD COLUMN prev_state_id uuid REFERENCES workflow_states(id) ON DELETE SET NULL,
  -- Custom field values, by field id.
  ADD COLUMN fields jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(fields) = 'object');

ALTER TABLE projects
  ADD COLUMN resolutions text[] NOT NULL DEFAULT ARRAY['Done', 'Duplicate', 'Won''t Fix', 'Obsolete', 'Cannot Reproduce'],
  -- At most this many open items (subtasks included) per person; null means no limit. A warning, not a block.
  ADD COLUMN person_wip_limit integer CHECK (person_wip_limit IS NULL OR person_wip_limit BETWEEN 1 AND 99),
  -- Statuses that count as complete for sprint reports and points, before Done (such as "UAT Complete").
  ADD COLUMN sprint_done_states uuid[] NOT NULL DEFAULT '{}';

-- An issue type that sits above epics, such as Initiative.
ALTER TABLE item_types ADD COLUMN top boolean NOT NULL DEFAULT false;
ALTER TABLE item_types ADD CONSTRAINT item_types_top_epic CHECK (NOT top OR base = 'epic');

-- Kanban boards show work across sprints; scrum boards show the running sprint.
ALTER TABLE boards ADD COLUMN mode text NOT NULL DEFAULT 'scrum' CHECK (mode IN ('scrum', 'kanban'));

-- Custom fields, such as "QA Task Type" (a pick list) or "Root cause" (text).
CREATE TABLE custom_fields (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name       text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 60),
  kind       text NOT NULL CHECK (kind IN ('text', 'select', 'number', 'url')),
  options    text[] NOT NULL DEFAULT '{}',
  -- The issue types that show it; empty means every type.
  item_types uuid[] NOT NULL DEFAULT '{}',
  position   integer NOT NULL
);
CREATE UNIQUE INDEX custom_fields_name_idx ON custom_fields (project_id, lower(btrim(name)));
CREATE INDEX custom_fields_project_idx ON custom_fields (project_id, position);

-- Checklists, such as a Definition of Ready or Definition of Done, ticked on each item.
CREATE TABLE checklists (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name       text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 60),
  items      text[] NOT NULL CHECK (cardinality(items) BETWEEN 1 AND 30),
  item_types uuid[] NOT NULL DEFAULT '{}',
  position   integer NOT NULL
);
CREATE UNIQUE INDEX checklists_name_idx ON checklists (project_id, lower(btrim(name)));

CREATE TABLE item_checks (
  work_item_id uuid NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
  checklist_id uuid NOT NULL REFERENCES checklists(id) ON DELETE CASCADE,
  -- The item's text when it was ticked, so a reworded line needs ticking again.
  text         text NOT NULL,
  done_by      text NOT NULL,
  done_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (work_item_id, checklist_id, text)
);

-- Status history for the flow report (time in each status, how often an item came back).
CREATE INDEX IF NOT EXISTS history_state_idx ON history (project_id, at) WHERE entity_type = 'work_item' AND changes ? 'state';

-- Keeps an item's status (stage) and state in step, as before, and now also:
--  * a bare stage picks the first status of that stage that the item's issue type uses;
--  * entering a side status remembers where the item came from, and leaving it forgets;
--  * an item that leaves the done stage loses its resolution, and one that reaches it without
--    one gets the project's first resolution (usually "Done").
CREATE OR REPLACE FUNCTION work_items_sync_state() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s text; new_side boolean; old_side boolean;
BEGIN
  IF NEW.state_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.state_id IS DISTINCT FROM OLD.state_id) THEN
    SELECT stage INTO s FROM workflow_states WHERE id = NEW.state_id AND project_id = NEW.project_id;
    IF s IS NULL THEN RAISE EXCEPTION 'that status is not in this project''s workflow' USING ERRCODE = '23503'; END IF;
    NEW.status := s;
  ELSIF TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status OR NEW.state_id IS NULL THEN
    IF NEW.state_id IS NULL OR NOT EXISTS (SELECT 1 FROM workflow_states WHERE id = NEW.state_id AND stage = NEW.status) THEN
      NEW.state_id := (SELECT id FROM workflow_states WHERE project_id = NEW.project_id AND stage = NEW.status
                       ORDER BY (cardinality(item_types) = 0 OR NEW.item_type_id = ANY(item_types)) DESC, side, position LIMIT 1);
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.state_id IS DISTINCT FROM OLD.state_id THEN
    SELECT side INTO new_side FROM workflow_states WHERE id = NEW.state_id;
    SELECT side INTO old_side FROM workflow_states WHERE id = OLD.state_id;
    IF COALESCE(new_side, false) THEN
      IF NOT COALESCE(old_side, false) THEN NEW.prev_state_id := OLD.state_id; END IF;
    ELSE
      NEW.prev_state_id := NULL;
    END IF;
  END IF;
  IF NEW.status <> 'done' THEN
    NEW.resolution := NULL;
  ELSIF NEW.resolution IS NULL THEN
    NEW.resolution := (SELECT resolutions[1] FROM projects WHERE id = NEW.project_id);
  END IF;
  RETURN NEW;
END $$;

-- The trigger also runs when only the resolution changes, so a reopened item can't keep one.
DROP TRIGGER work_items_sync_state ON work_items;
CREATE TRIGGER work_items_sync_state BEFORE INSERT OR UPDATE OF status, state_id, resolution ON work_items
  FOR EACH ROW EXECUTE FUNCTION work_items_sync_state();

-- Items already done get the first resolution, as Jira's "Done".
UPDATE work_items w SET resolution = p.resolutions[1] FROM projects p WHERE p.id = w.project_id AND w.status = 'done' AND w.resolution IS NULL;
