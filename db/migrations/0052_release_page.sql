-- A release's own page, as in Jira: how far along it is, a section of its own words, work that
-- isn't a ticket (designs, notes, dashboards) and the people who approve it.

ALTER TABLE releases
  ADD COLUMN stage text NOT NULL DEFAULT 'planned' CHECK (stage IN ('planned', 'in_progress', 'testing', 'ready')),
  ADD COLUMN section_title text NOT NULL DEFAULT '',
  ADD COLUMN section_body  text NOT NULL DEFAULT '',
  -- The driver's name in Jira, shown while that person isn't a member here.
  ADD COLUMN driver_name text;

CREATE TABLE release_links (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  release_id uuid NOT NULL REFERENCES releases(id) ON DELETE CASCADE,
  title      text NOT NULL,
  url        text NOT NULL,
  category   text NOT NULL,
  status     text NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'in_progress', 'done')),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX release_links_release_idx ON release_links (release_id, created_at);

CREATE TABLE release_approvers (
  release_id   uuid NOT NULL REFERENCES releases(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'declined')),
  note         text NOT NULL DEFAULT '',
  requested_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  decided_at   timestamptz,
  PRIMARY KEY (release_id, user_id)
);

CREATE INDEX IF NOT EXISTS work_items_release_idx ON work_items (release_id) WHERE release_id IS NOT NULL;

-- A release's history also shows the tickets that joined or left it.
CREATE INDEX history_release_moves_idx ON history (project_id, at DESC)
  WHERE entity_type = 'work_item' AND changes ?| ARRAY['release_id', 'release'];

-- Jira files each status under To Do, In Progress or Done, whatever its name says. A status from
-- Jira keeps that here, so a release's progress adds up as it does there; null goes by the stage.
ALTER TABLE workflow_states ADD COLUMN category text CHECK (category IN ('todo', 'in_progress', 'done'));

-- Being asked to approve a release, and the answer, reach people as ticket changes do.
CREATE TRIGGER history_notify_release AFTER INSERT ON history
  FOR EACH ROW WHEN (NEW.entity_type = 'release' AND NEW.action IN ('approver_added', 'approved', 'declined'))
  EXECUTE FUNCTION queue_notification();
