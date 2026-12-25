-- Labels on work items, as in Jira. Imports used to keep them only in history.
ALTER TABLE work_items ADD COLUMN labels text[] NOT NULL DEFAULT '{}';
CREATE INDEX work_items_labels ON work_items USING gin (labels);

-- Bring back the labels earlier Jira imports recorded in history.
UPDATE work_items w SET labels = ARRAY(SELECT jsonb_array_elements_text(h.changes->'labels'))
FROM history h
WHERE h.entity_type = 'work_item' AND h.entity_id = w.id AND h.action = 'imported'
  AND jsonb_typeof(h.changes->'labels') = 'array' AND w.labels = '{}';
