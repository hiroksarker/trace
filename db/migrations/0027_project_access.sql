-- Project access, like Jira's project roles and permission schemes.
-- Each project has roles (Administrator, Member, Developer, QA, Viewer, or its own) and each role
-- holds a set of permissions. People are added to a project with a role. An open project also
-- lets every workspace member in with its default role; a private one admits only its members.
-- Workspace owners and admins can always do everything; workspace viewers can only browse.

CREATE FUNCTION all_project_permissions() RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
  SELECT ARRAY['browse', 'create_items', 'edit_items', 'transition_items', 'manage_releases',
               'manage_tests', 'manage_runs', 'execute_tests', 'administer']
$$;

CREATE TABLE project_roles (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id  uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name        text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 60),
  description text NOT NULL DEFAULT '',
  permissions text[] NOT NULL DEFAULT '{browse}' CHECK (permissions <@ all_project_permissions()),
  position    integer NOT NULL
);
CREATE UNIQUE INDEX project_roles_name_idx ON project_roles (project_id, lower(btrim(name)));

CREATE TABLE project_members (
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_id    uuid NOT NULL REFERENCES project_roles(id) ON DELETE RESTRICT,
  added_by   text NOT NULL,
  added_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, user_id)
);
CREATE INDEX project_members_user_idx ON project_members (user_id);

ALTER TABLE projects
  ADD COLUMN access text NOT NULL DEFAULT 'open' CHECK (access IN ('open', 'private')),
  ADD COLUMN default_role_id uuid REFERENCES project_roles(id) ON DELETE SET NULL;

CREATE FUNCTION seed_project_roles(p uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE member uuid;
BEGIN
  INSERT INTO project_roles (project_id, name, description, permissions, position) VALUES
    (p, 'Administrator', 'Runs the project: settings, workflow, access and everything else.', all_project_permissions(), 0),
    (p, 'Developer', 'Builds the work: creates, edits and moves items. Reads tests.',
      ARRAY['browse', 'create_items', 'edit_items', 'transition_items'], 2),
    (p, 'QA', 'Tests the work: writes test cases, runs tests, files bugs and moves items.',
      ARRAY['browse', 'create_items', 'edit_items', 'transition_items', 'manage_tests', 'manage_runs', 'execute_tests'], 3),
    (p, 'Viewer', 'Reads everything, changes nothing.', ARRAY['browse'], 4);
  INSERT INTO project_roles (project_id, name, description, permissions, position)
  VALUES (p, 'Member', 'Does everything except administer the project.',
          array_remove(all_project_permissions(), 'administer'), 1)
  RETURNING id INTO member;
  UPDATE projects SET default_role_id = member WHERE id = p AND default_role_id IS NULL;
END $$;

CREATE FUNCTION projects_seed_roles() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM seed_project_roles(NEW.id);
  RETURN NEW;
END $$;
CREATE TRIGGER projects_seed_roles AFTER INSERT ON projects FOR EACH ROW EXECUTE FUNCTION projects_seed_roles();

SELECT seed_project_roles(id) FROM projects;

-- What a workspace member (a row in users) may do in a project. Empty when they can't see it.
CREATE FUNCTION project_permissions(p uuid, member uuid) RETURNS text[] LANGUAGE sql STABLE AS $$
  SELECT COALESCE((
    SELECT CASE
      WHEN u.role IN ('owner', 'admin') THEN all_project_permissions()
      WHEN u.role = 'viewer' THEN ARRAY(SELECT x FROM unnest(r.permissions) x WHERE x = 'browse')
      ELSE r.permissions
    END
    FROM users u
    JOIN projects pr ON pr.id = p AND pr.workspace_id = u.workspace_id
    LEFT JOIN project_members m ON m.project_id = pr.id AND m.user_id = u.id
    LEFT JOIN project_roles r ON r.id = COALESCE(m.role_id, CASE WHEN pr.access = 'open' THEN pr.default_role_id END)
    WHERE u.id = member
  ), '{}')
$$;
