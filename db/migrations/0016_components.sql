-- Components, as in Jira: the parts of a product a project is split into ("Payments",
-- "Menu 2.0"). Each project keeps its own list; an item can be in several. A component can
-- have a lead, who gets new items in it that nobody was assigned.
CREATE TABLE components (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id  uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name        text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  description text NOT NULL DEFAULT '',
  lead_id     uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX components_name_idx ON components (project_id, lower(btrim(name)));

CREATE TABLE work_item_components (
  work_item_id uuid NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
  component_id uuid NOT NULL REFERENCES components(id) ON DELETE CASCADE,
  PRIMARY KEY (work_item_id, component_id)
);
CREATE INDEX work_item_components_component_idx ON work_item_components (component_id);

-- Jira imports used to keep components as labels (component:menu-2-0). Turn them into
-- components ("Menu 2 0"; rename in project settings) and drop the labels.
INSERT INTO components (project_id, name)
SELECT DISTINCT ON (w.project_id, lower(n.name)) w.project_id, n.name
FROM work_items w,
  LATERAL unnest(w.labels) l,
  LATERAL (SELECT left(initcap(btrim(replace(substr(l, 11), '-', ' '))), 80) AS name) n
WHERE l ILIKE 'component:%' AND btrim(replace(substr(l, 11), '-', ' ')) <> ''
ON CONFLICT DO NOTHING;

INSERT INTO work_item_components (work_item_id, component_id)
SELECT DISTINCT w.id, c.id
FROM work_items w
CROSS JOIN LATERAL unnest(w.labels) l
JOIN components c ON c.project_id = w.project_id
  AND lower(c.name) = lower(left(initcap(btrim(replace(substr(l, 11), '-', ' '))), 80))
WHERE l ILIKE 'component:%'
ON CONFLICT DO NOTHING;

UPDATE work_items SET labels = ARRAY(SELECT l FROM unnest(labels) l WHERE l NOT ILIKE 'component:%')
WHERE EXISTS (SELECT 1 FROM unnest(labels) l WHERE l ILIKE 'component:%');
