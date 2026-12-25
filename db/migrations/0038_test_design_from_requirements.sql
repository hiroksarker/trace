-- Test design from a ticket's requirements: what was read (the ticket, its parent, linked
-- items, wiki pages, notes), the analysis (criteria, rules, what must never happen, open
-- questions) and the gate's verdict. The cases themselves wait in ai_drafts for a person.
CREATE TABLE test_designs (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id   uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  work_item_id uuid NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
  sources      jsonb NOT NULL,
  analysis     jsonb NOT NULL,
  gate         jsonb NOT NULL,
  model        text NOT NULL,
  created_by   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX test_designs_item_idx ON test_designs (work_item_id, created_at DESC);

ALTER TABLE ai_drafts ADD COLUMN design_id uuid REFERENCES test_designs(id) ON DELETE SET NULL;
