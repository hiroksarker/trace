-- Managing a project the way the PMBOK Guide (8th edition) lays it out: registers for risks, changes,
-- stakeholders, suppliers, decisions, assumptions and lessons, a budget with earned value, baselines to
-- compare against, and which parts of the guide a project decided it doesn't need. Work items, Docs and
-- tests stay where they are; these tables only add what had no home and link to the rest.

-- Changing the plan is its own permission: tailoring, deciding change requests, the budget (reading it too)
-- and baselines. Only administrators start with it, because an open project's default role is everyone and a
-- budget says what people cost. Other roles get it in Project settings.
CREATE OR REPLACE FUNCTION all_project_permissions() RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
  SELECT ARRAY['browse', 'create_items', 'edit_items', 'transition_items', 'manage_releases', 'manage_plan',
               'manage_tests', 'approve_tests', 'manage_runs', 'execute_tests', 'administer']
$$;
UPDATE project_roles SET permissions = array_append(permissions, 'manage_plan')
WHERE 'administer' = ANY(permissions) AND NOT 'manage_plan' = ANY(permissions);
-- As before, with the new permission left out of Member.
CREATE OR REPLACE FUNCTION seed_project_roles(p uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE member uuid;
BEGIN
  INSERT INTO project_roles (project_id, name, description, permissions, position) VALUES
    (p, 'Administrator', 'Runs the project: settings, workflow, access and everything else.', all_project_permissions(), 0),
    (p, 'Developer', 'Builds the work: creates, edits and moves items. Reads tests.',
      ARRAY['browse', 'create_items', 'edit_items', 'transition_items'], 2),
    (p, 'QA', 'Tests the work: writes and approves test cases, runs tests, files bugs and moves items.',
      ARRAY['browse', 'create_items', 'edit_items', 'transition_items', 'manage_tests', 'approve_tests', 'manage_runs', 'execute_tests'], 3),
    (p, 'Viewer', 'Reads everything, changes nothing.', ARRAY['browse'], 4);
  INSERT INTO project_roles (project_id, name, description, permissions, position)
  VALUES (p, 'Member', 'Does everything except administer the project and manage its plan.',
          array_remove(array_remove(all_project_permissions(), 'administer'), 'manage_plan'), 1)
  RETURNING id INTO member;
  UPDATE projects SET default_role_id = member WHERE id = p AND default_role_id IS NULL;
END $$;

UPDATE project_roles SET description = 'Does everything except administer the project and manage its plan.'
WHERE name = 'Member' AND description = 'Does everything except administer the project.';

-- One row per register entry. What only one kind has (a risk's probability, a stakeholder's influence) is in
-- `details`, checked by apps/api/src/plan/records.ts.
CREATE TABLE plan_records (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id    uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind          text NOT NULL CHECK (kind IN ('risk', 'change', 'stakeholder', 'supplier', 'decision', 'assumption', 'lesson')),
  -- Counted per project and kind, and shown as R-3 or CR-2.
  number        integer NOT NULL,
  title         text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 300),
  description   text NOT NULL DEFAULT '',
  status        text NOT NULL,
  owner_id      uuid REFERENCES users(id) ON DELETE SET NULL,
  -- When to look at it again.
  review_on     date,
  details       jsonb NOT NULL DEFAULT '{}',
  created_by    text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  -- A change request's answer: who, when and why.
  decided_by    text,
  decided_at    timestamptz,
  decision_note text NOT NULL DEFAULT '',
  UNIQUE (project_id, kind, number)
);

-- The work that answers a risk, carries out a change or came from a lesson.
CREATE TABLE plan_record_items (
  record_id    uuid NOT NULL REFERENCES plan_records(id) ON DELETE CASCADE,
  work_item_id uuid NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
  PRIMARY KEY (record_id, work_item_id)
);
CREATE INDEX plan_record_items_item_idx ON plan_record_items (work_item_id);

-- The project's own settings for money and dates. One rate for everyone: nobody's pay is stored.
CREATE TABLE plan_budgets (
  project_id  uuid PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  currency    text NOT NULL DEFAULT 'USD' CHECK (currency ~ '^[A-Z]{3}$'),
  -- What an hour of logged work costs, blended across the team; 0 leaves labour out of the actual cost.
  hourly_rate numeric(12, 2) NOT NULL DEFAULT 0 CHECK (hourly_rate >= 0),
  -- Set aside for known risks, on top of the budget.
  contingency numeric(14, 2) NOT NULL DEFAULT 0 CHECK (contingency >= 0),
  starts_on   date,
  ends_on     date,
  updated_by  text NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_on IS NULL OR starts_on IS NULL OR ends_on > starts_on)
);

CREATE TABLE plan_costs (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('planned', 'actual')),
  category   text NOT NULL CHECK (category IN ('people', 'software', 'suppliers', 'equipment', 'other')),
  title      text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 200),
  amount     numeric(14, 2) NOT NULL CHECK (amount > 0),
  spent_on   date,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX plan_costs_project_idx ON plan_costs (project_id, kind, created_at);

-- What was agreed on a day: scope, dates and budget, to compare today's plan with.
CREATE TABLE plan_baselines (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  number     integer NOT NULL,
  note       text NOT NULL DEFAULT '',
  snapshot   jsonb NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, number)
);

-- Tailoring: a process the project leaves out, or does outside Trace, and why.
CREATE TABLE plan_tailoring (
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  process    text NOT NULL,
  choice     text NOT NULL CHECK (choice IN ('not_needed', 'elsewhere')),
  reason     text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 500),
  set_by     text NOT NULL,
  set_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, process)
);

-- Which Docs page is the charter, the management plan and so on.
CREATE TABLE plan_docs (
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind       text NOT NULL,
  page_id    uuid NOT NULL REFERENCES doc_pages(id) ON DELETE CASCADE,
  PRIMARY KEY (project_id, kind)
);

-- What AI drafted from the project. Nothing here is real until a person accepts it.
CREATE TABLE plan_drafts (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  area       text NOT NULL CHECK (area IN ('work', 'docs', 'tests')),
  -- record (a register entry), item (a work item), page or case.
  kind       text NOT NULL CHECK (kind IN ('record', 'item', 'page', 'case')),
  payload    jsonb NOT NULL,
  status     text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected')),
  model      text NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_by text,
  decided_at timestamptz,
  -- What accepting it made: SHOP-12, SHOP-TC-4, SHOP-DOC-3 or R-3.
  result     text
);
CREATE INDEX plan_drafts_pending_idx ON plan_drafts (project_id, created_at) WHERE status = 'pending';
