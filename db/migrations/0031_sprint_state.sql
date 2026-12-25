-- A sprint's state, as Jira keeps it: future, active or closed. The board shows the active
-- sprint's work; a sprint without a state counts as active while today is inside its dates.
ALTER TABLE sprints ADD COLUMN IF NOT EXISTS state text CHECK (state IN ('future', 'active', 'closed'));
