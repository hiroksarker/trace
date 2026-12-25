-- Writing test cases the TestRail and Zephyr way: a template (steps, or free text), a type, a
-- priority, an estimate, an objective, test data on each step, and a review status
-- (Draft -> In review -> Approved, or Deprecated) with who wrote and who approved it.
-- Each project sets its writing rules; approval can be required before a case goes into a run.

ALTER TABLE test_cases
  ADD COLUMN template text NOT NULL DEFAULT 'steps' CHECK (template IN ('steps', 'text')),
  ADD COLUMN case_type text NOT NULL DEFAULT 'functional' CHECK (case_type IN (
    'acceptance', 'accessibility', 'automated', 'compatibility', 'destructive', 'functional', 'other',
    'performance', 'regression', 'security', 'smoke', 'usability')),
  ADD COLUMN priority text NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high', 'critical')),
  ADD COLUMN estimate_minutes int CHECK (estimate_minutes BETWEEN 1 AND 10000),
  ADD COLUMN objective text NOT NULL DEFAULT '',
  ADD COLUMN steps_text text NOT NULL DEFAULT '',
  ADD COLUMN expected_text text NOT NULL DEFAULT '',
  ADD COLUMN status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'review', 'approved', 'deprecated')),
  ADD COLUMN created_by text,
  ADD COLUMN reviewed_by text,
  ADD COLUMN reviewed_at timestamptz,
  ADD COLUMN review_note text;

-- Cases that exist today are in use already, so they start approved; automated ones are typed so.
UPDATE test_cases SET status = 'approved', case_type = CASE WHEN automation_key IS NOT NULL THEN 'automated' ELSE case_type END;

ALTER TABLE projects ADD COLUMN case_rules jsonb NOT NULL DEFAULT
  '{"enforced": true, "everyStepExpected": false, "requireReference": false, "requireReview": false, "approvedOnlyInRuns": false, "separateReviewer": true}';

-- Approving test cases is its own permission, held by QA and administrators.
CREATE OR REPLACE FUNCTION all_project_permissions() RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
  SELECT ARRAY['browse', 'create_items', 'edit_items', 'transition_items', 'manage_releases',
               'manage_tests', 'approve_tests', 'manage_runs', 'execute_tests', 'administer']
$$;
UPDATE project_roles SET permissions = array_append(permissions, 'approve_tests')
WHERE name IN ('Administrator', 'Member', 'QA') AND NOT 'approve_tests' = ANY(permissions);

-- New projects' QA role approves test cases too.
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
  VALUES (p, 'Member', 'Does everything except administer the project.',
          array_remove(all_project_permissions(), 'administer'), 1)
  RETURNING id INTO member;
  UPDATE projects SET default_role_id = member WHERE id = p AND default_role_id IS NULL;
END $$;
