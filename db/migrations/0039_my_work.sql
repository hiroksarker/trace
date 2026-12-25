-- "My work": the people on a work item besides its assignee, as in Jira. The reporter is who
-- raised it (the creator, unless changed) and the QA assignee is who tests it.
ALTER TABLE work_items
  ADD COLUMN IF NOT EXISTS reporter_id uuid REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS qa_assignee_id uuid REFERENCES users(id) ON DELETE SET NULL;

-- Items made before this read their reporter from who created them, where that was a member.
UPDATE work_items w SET reporter_id = u.id
FROM history h, projects p, users u
WHERE h.entity_type = 'work_item' AND h.entity_id = w.id AND h.action = 'created'
  AND p.id = w.project_id AND u.workspace_id = p.workspace_id AND u.email = h.actor
  AND w.reporter_id IS NULL;

-- My work reads each person's items by role.
CREATE INDEX IF NOT EXISTS work_items_reporter_idx ON work_items (reporter_id) WHERE reporter_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS work_items_qa_assignee_idx ON work_items (qa_assignee_id) WHERE qa_assignee_id IS NOT NULL;
