-- Roadmaps: an item can be planned with a start and a due date. An epic without them
-- takes its span from its sprints and release (see apps/api/src/roadmap).
ALTER TABLE work_items
  ADD COLUMN start_date date,
  ADD COLUMN due_date date,
  ADD CONSTRAINT work_items_dates_order CHECK (start_date IS NULL OR due_date IS NULL OR start_date <= due_date);
