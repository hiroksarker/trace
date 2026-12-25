-- The "For you" home page, as in Jira: the work items each person viewed, starred and worked on,
-- and the page they land on after signing in (For you, or one of their dashboards).

-- The last time each person opened each item. One row per person and item, so it stays small.
CREATE TABLE item_views (
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  work_item_id uuid NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
  viewed_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, work_item_id)
);
CREATE INDEX item_views_recent_idx ON item_views (user_id, viewed_at DESC);

-- Items a person starred to keep close at hand.
CREATE TABLE item_stars (
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  work_item_id uuid NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, work_item_id)
);

-- "Worked on" reads a person's own changes, newest first.
CREATE INDEX IF NOT EXISTS history_actor_idx ON history (actor, at DESC) WHERE entity_type = 'work_item';
-- "Assigned to me" reads open items by assignee.
CREATE INDEX IF NOT EXISTS work_items_assignee_idx ON work_items (assignee_id, updated_at DESC) WHERE assignee_id IS NOT NULL;

-- Where a person lands after signing in: null for For you, or one of the dashboards they can see.
ALTER TABLE users ADD COLUMN home_dashboard_id uuid REFERENCES dashboards(id) ON DELETE SET NULL;
