-- Issue links between work items, as in Jira: "SHOP-4 blocks SHOP-6", "SHOP-12 was found in SHOP-2".
-- One row per link, read from both ends: the source shows the outward label, the target the inward one.
-- Links may cross projects in the same workspace.

CREATE TABLE work_item_links (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id  uuid NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
  target_id  uuid NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
  link_type  text NOT NULL CHECK (link_type IN ('blocks', 'relates', 'duplicates', 'causes', 'found_in', 'clones')),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (source_id <> target_id),
  UNIQUE (source_id, target_id, link_type)
);
CREATE INDEX work_item_links_target_idx ON work_item_links (target_id);

-- Bugs filed from a failed test sit under the story they were found in; link them too,
-- so the story's "has bug" list and the bug's "found in" are the same everywhere.
INSERT INTO work_item_links (source_id, target_id, link_type, created_by)
SELECT b.id, b.parent_id, 'found_in', 'system'
FROM work_items b JOIN work_items s ON s.id = b.parent_id
WHERE b.type = 'bug' AND b.found_in_result_id IS NOT NULL AND s.type <> 'bug'
ON CONFLICT DO NOTHING;
