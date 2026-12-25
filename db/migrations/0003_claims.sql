-- Agents and people can claim a work item so two never take the same one.
ALTER TABLE work_items
  ADD COLUMN claimed_by text,
  ADD COLUMN claimed_at timestamptz;
CREATE INDEX work_items_next_idx ON work_items (project_id, status) WHERE claimed_by IS NULL;
