-- Project access that starts from "no": a person opens a project only when something gives it to them.
-- New here: groups of people, access that ends on a date, and shutting one person out of a project.
-- Workspace admins no longer get every project. Owners do, so a workspace can't lock itself out.
--
-- The most specific rule decides, so there is one answer and one reason for it:
--   1. a workspace owner opens everything
--   2. the person's own row: a role, until its date; no role means they are shut out
--   3. the groups they are in, added together
--   4. an open project's default role
--   5. otherwise nothing
-- Workspace viewers can still only browse, whichever rule let them in.

CREATE TABLE user_groups (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name         text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 60),
  description  text NOT NULL DEFAULT '',
  created_by   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX user_groups_name_idx ON user_groups (workspace_id, lower(btrim(name)));

CREATE TABLE user_group_members (
  group_id uuid NOT NULL REFERENCES user_groups(id) ON DELETE CASCADE,
  user_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  added_by text NOT NULL,
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (group_id, user_id)
);
CREATE INDEX user_group_members_user_idx ON user_group_members (user_id);

CREATE TABLE project_groups (
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  group_id   uuid NOT NULL REFERENCES user_groups(id) ON DELETE CASCADE,
  role_id    uuid NOT NULL REFERENCES project_roles(id) ON DELETE RESTRICT,
  expires_at timestamptz,
  added_by   text NOT NULL,
  added_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, group_id)
);
CREATE INDEX project_groups_group_idx ON project_groups (group_id);

-- A row without a role shuts the person out. After its date a row gives nothing, rather than
-- falling back to a group or the default role, which could allow more than the row did.
ALTER TABLE project_members
  ALTER COLUMN role_id DROP NOT NULL,
  ADD COLUMN expires_at timestamptz;

-- Which rule decides, and what it allows. No row when the project or person isn't in the workspace.
CREATE FUNCTION project_access(p uuid, member uuid)
RETURNS TABLE (via text, role text, role_ids uuid[], permissions text[], expires_at timestamptz) LANGUAGE sql STABLE AS $$
  SELECT a.via, a.role, a.role_ids,
         CASE WHEN u.role = 'viewer' THEN ARRAY(SELECT x FROM unnest(a.permissions) x WHERE x = 'browse') ELSE a.permissions END,
         a.expires_at
  FROM users u
  JOIN projects pr ON pr.id = p AND pr.workspace_id = u.workspace_id
  LEFT JOIN project_members m ON m.project_id = pr.id AND m.user_id = u.id
  LEFT JOIN project_roles mr ON mr.id = m.role_id
  LEFT JOIN project_roles d ON d.id = pr.default_role_id AND pr.access = 'open'
  LEFT JOIN LATERAL (
    SELECT string_agg(DISTINCT r.name || ' (' || g.name || ')', ', ') AS role, array_agg(DISTINCT r.id) AS role_ids,
           array_agg(DISTINCT x.perm) AS permissions,
           -- Open-ended if any of the groups is.
           CASE WHEN bool_or(pg.expires_at IS NULL) THEN NULL ELSE max(pg.expires_at) END AS expires_at
    FROM user_group_members gm
    JOIN project_groups pg ON pg.group_id = gm.group_id AND pg.project_id = pr.id AND (pg.expires_at IS NULL OR pg.expires_at > now())
    JOIN user_groups g ON g.id = pg.group_id
    JOIN project_roles r ON r.id = pg.role_id
    CROSS JOIN LATERAL unnest(r.permissions) AS x(perm)
    WHERE gm.user_id = u.id
  ) gr ON true
  CROSS JOIN LATERAL (
    SELECT 'owner' AS via, 'Workspace owner' AS role, '{}'::uuid[] AS role_ids, all_project_permissions() AS permissions, NULL::timestamptz AS expires_at
      WHERE u.role = 'owner'
    UNION ALL SELECT 'blocked', 'None', '{}', '{}', NULL WHERE u.role <> 'owner' AND m.user_id IS NOT NULL AND m.role_id IS NULL
    UNION ALL SELECT 'ended', 'None', '{}', '{}', m.expires_at WHERE u.role <> 'owner' AND m.role_id IS NOT NULL AND m.expires_at <= now()
    UNION ALL SELECT 'person', mr.name, ARRAY[mr.id], mr.permissions, m.expires_at
      WHERE u.role <> 'owner' AND m.role_id IS NOT NULL AND (m.expires_at IS NULL OR m.expires_at > now())
    UNION ALL SELECT 'group', gr.role, gr.role_ids, gr.permissions, gr.expires_at
      WHERE u.role <> 'owner' AND m.user_id IS NULL AND gr.role IS NOT NULL
    UNION ALL SELECT 'everyone', d.name, ARRAY[d.id], d.permissions, NULL
      WHERE u.role <> 'owner' AND m.user_id IS NULL AND gr.role IS NULL AND d.id IS NOT NULL
    UNION ALL SELECT 'none', 'None', '{}', '{}', NULL
      WHERE u.role <> 'owner' AND m.user_id IS NULL AND gr.role IS NULL AND d.id IS NULL
  ) a
  WHERE u.id = member AND u.deactivated_at IS NULL
$$;

-- What a person may do in a project. Every check in Trace asks this one function.
CREATE OR REPLACE FUNCTION project_permissions(p uuid, member uuid) RETURNS text[] LANGUAGE sql STABLE AS $$
  SELECT COALESCE((SELECT a.permissions FROM project_access(p, member) a), '{}')
$$;

-- Nobody loses a project today: each admin is listed as an administrator of the projects they could
-- already open, where they can be seen and taken off.
INSERT INTO project_roles (project_id, name, description, permissions, position)
SELECT p.id, CASE WHEN EXISTS (SELECT 1 FROM project_roles r WHERE r.project_id = p.id AND lower(btrim(r.name)) = 'administrator')
                  THEN 'Full access ' || left(gen_random_uuid()::text, 8) ELSE 'Administrator' END,
       'Runs the project: settings, workflow, access and everything else.', all_project_permissions(),
       (SELECT COALESCE(max(position) + 1, 0) FROM project_roles r WHERE r.project_id = p.id)
FROM projects p
WHERE EXISTS (SELECT 1 FROM users u WHERE u.workspace_id = p.workspace_id AND u.role = 'admin' AND u.deactivated_at IS NULL)
  AND NOT EXISTS (SELECT 1 FROM project_roles r WHERE r.project_id = p.id AND r.permissions @> all_project_permissions());

INSERT INTO project_members (project_id, user_id, role_id, added_by)
SELECT p.id, u.id, (SELECT r.id FROM project_roles r WHERE r.project_id = p.id AND r.permissions @> all_project_permissions() ORDER BY r.position LIMIT 1),
       'Trace (was a workspace admin)'
FROM projects p JOIN users u ON u.workspace_id = p.workspace_id AND u.role = 'admin' AND u.deactivated_at IS NULL
ON CONFLICT (project_id, user_id) DO UPDATE SET role_id = EXCLUDED.role_id;

-- An app sends only what the person who set it up can open, as an automation rule already runs as its owner.
ALTER TABLE app_installs ADD COLUMN owner_id uuid REFERENCES users(id) ON DELETE SET NULL;
UPDATE app_installs i SET owner_id = COALESCE(
  (SELECT u.id FROM users u WHERE u.workspace_id = i.workspace_id AND lower(u.email) = lower(i.created_by) AND u.role IN ('owner', 'admin') AND u.deactivated_at IS NULL),
  (SELECT u.id FROM users u WHERE u.workspace_id = i.workspace_id AND u.role = 'owner' AND u.deactivated_at IS NULL ORDER BY u.created_at LIMIT 1));
-- Rules whose owner has left or is no longer an admin go to a workspace owner, so they keep running.
UPDATE automation_rules r SET owner_id = COALESCE(
  (SELECT u.id FROM users u WHERE u.workspace_id = r.workspace_id AND u.role = 'owner' AND u.deactivated_at IS NULL ORDER BY u.created_at LIMIT 1), r.owner_id)
WHERE NOT EXISTS (SELECT 1 FROM users u WHERE u.id = r.owner_id AND u.role IN ('owner', 'admin') AND u.deactivated_at IS NULL);
