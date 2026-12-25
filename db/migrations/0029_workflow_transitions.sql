-- Workflow transitions, as in a Jira workflow: which status an item may move to from each status,
-- who may move items into a status, and what must be true first (subtasks done, no open bugs,
-- tests passed...). Off until a project turns it on, so existing boards keep moving freely.

ALTER TABLE projects ADD COLUMN transitions_enforced boolean NOT NULL DEFAULT false;

CREATE TABLE workflow_transitions (
  from_state_id uuid NOT NULL REFERENCES workflow_states(id) ON DELETE CASCADE,
  to_state_id   uuid NOT NULL REFERENCES workflow_states(id) ON DELETE CASCADE,
  PRIMARY KEY (from_state_id, to_state_id),
  CHECK (from_state_id <> to_state_id)
);
CREATE INDEX workflow_transitions_to_idx ON workflow_transitions (to_state_id);

ALTER TABLE workflow_states
  -- Project roles that may move items into this status; empty means anyone who can transition.
  ADD COLUMN enter_roles uuid[] NOT NULL DEFAULT '{}',
  -- What must be true of an item before it enters this status.
  ADD COLUMN enter_checks text[] NOT NULL DEFAULT '{}'
    CHECK (enter_checks <@ ARRAY['assignee_set', 'subtasks_done', 'no_open_bugs', 'criteria_covered', 'tests_passed']);
