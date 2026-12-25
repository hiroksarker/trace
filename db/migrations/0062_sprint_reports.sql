-- Sprint reports that write themselves, for each team: velocity, what the last sprint left over, capacity
-- and the plan. Three things were missing for that: teams, the sprints an item has been through (it only
-- knew its latest), and a report kept as it was when the sprint closed.

-- A team inside a project. Its work is the items of its people, plus whatever its filter finds.
CREATE TABLE teams (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name       text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 60),
  -- Whose work it is: the assignee's, or, for a QA team, the person who tests it.
  match_by   text NOT NULL DEFAULT 'assignee' CHECK (match_by IN ('assignee', 'qa')),
  -- TQL inside the project, such as component = Payments; '' for none.
  query      text NOT NULL DEFAULT '' CHECK (length(query) <= 2000),
  -- Points it can take in a sprint. Empty uses its velocity.
  capacity   numeric(6, 1) CHECK (capacity >= 0),
  -- Holds back the target share of capacity for production bugs and unplanned work when planning.
  set_aside  boolean NOT NULL DEFAULT false,
  position   int NOT NULL DEFAULT 0,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX teams_name_idx ON teams (project_id, lower(btrim(name)));

CREATE TABLE team_members (
  team_id uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (team_id, user_id)
);
CREATE INDEX team_members_user_idx ON team_members (user_id);

-- One team in one sprint: its capacity when that differs (holidays, someone new), and its notes.
CREATE TABLE sprint_team_plans (
  sprint_id  uuid NOT NULL REFERENCES sprints(id) ON DELETE CASCADE,
  team_id    uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  capacity   numeric(6, 1) CHECK (capacity >= 0),
  notes      text NOT NULL DEFAULT '' CHECK (length(notes) <= 4000),
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (sprint_id, team_id)
);
CREATE INDEX sprint_team_plans_team_idx ON sprint_team_plans (team_id);

-- What a project's report shows: sections and their order, ticket columns, velocity window, targets.
ALTER TABLE projects ADD COLUMN sprint_report_settings jsonb;

-- The report as it was when the sprint closed, so later edits to its items don't rewrite it.
CREATE TABLE sprint_reports (
  sprint_id  uuid PRIMARY KEY REFERENCES sprints(id) ON DELETE CASCADE,
  data       jsonb NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Every sprint an item has been in. left_at is when it was taken out; an item carried over when the
-- sprint closed has the sprint's completed_at or, from Jira, which doesn't say when, nothing.
CREATE TABLE sprint_items (
  sprint_id    uuid NOT NULL REFERENCES sprints(id) ON DELETE CASCADE,
  work_item_id uuid NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
  left_at      timestamptz,
  PRIMARY KEY (sprint_id, work_item_id)
);
CREATE INDEX sprint_items_item_idx ON sprint_items (work_item_id);

-- A trigger, because the board, the backlog, imports, automation and closing a sprint all move items.
CREATE FUNCTION track_sprint_items() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.sprint_id IS NOT DISTINCT FROM OLD.sprint_id THEN RETURN NEW; END IF;
    UPDATE sprint_items SET left_at = now() WHERE sprint_id = OLD.sprint_id AND work_item_id = NEW.id;
  END IF;
  IF NEW.sprint_id IS NOT NULL THEN
    INSERT INTO sprint_items (sprint_id, work_item_id) VALUES (NEW.sprint_id, NEW.id)
    ON CONFLICT (sprint_id, work_item_id) DO UPDATE SET left_at = NULL;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER work_items_sprint_items AFTER INSERT OR UPDATE OF sprint_id ON work_items
  FOR EACH ROW EXECUTE FUNCTION track_sprint_items();

-- What is already known: where items are now, what closed sprints reported, then sprint changes in history.
INSERT INTO sprint_items (sprint_id, work_item_id)
SELECT sprint_id, id FROM work_items WHERE sprint_id IS NOT NULL;

INSERT INTO sprint_items (sprint_id, work_item_id, left_at)
SELECT s.id, w.id, CASE WHEN x.list = 'removed' THEN s.completed_at - interval '1 second' ELSE s.completed_at END
FROM sprints s
CROSS JOIN LATERAL (
  SELECT 'carried' AS list, e ->> 'ref' AS ref FROM jsonb_array_elements(COALESCE(s.report -> 'carried', '[]')) e
  UNION ALL SELECT 'removed', e ->> 'ref' FROM jsonb_array_elements(COALESCE(s.report -> 'removed', '[]')) e
) x
JOIN work_items w ON w.project_id = s.project_id AND w.number = substring(x.ref FROM '\d+$')::int
WHERE s.report IS NOT NULL
ON CONFLICT DO NOTHING;

INSERT INTO sprint_items (sprint_id, work_item_id, left_at)
SELECT DISTINCT ON (s.id, w.id) s.id, w.id, CASE WHEN s.state = 'closed' THEN NULL ELSE h.at END
FROM history h
JOIN work_items w ON w.id = h.entity_id
JOIN sprints s ON s.project_id = w.project_id AND s.name = h.changes -> 'sprint' ->> 'from'
WHERE h.entity_type = 'work_item' AND h.changes ? 'sprint' AND jsonb_typeof(h.changes -> 'sprint') = 'object'
ORDER BY s.id, w.id, h.at DESC
ON CONFLICT DO NOTHING;

-- What a Jira sync reads. Version 2 adds story points and earlier sprints, so the first sync after
-- this reads every issue once more; the ones after it read only changes again.
ALTER TABLE import_syncs ADD COLUMN version int NOT NULL DEFAULT 1;
