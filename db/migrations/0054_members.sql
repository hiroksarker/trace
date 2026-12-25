-- Members can be taken out of a workspace and put back, and Trace can email invite and
-- password links.

-- A removed member keeps their row, so their work, comments and history stay theirs, but they
-- can't open the workspace, be picked for new work, or get its notifications.
ALTER TABLE users ADD COLUMN deactivated_at timestamptz;

-- As in 0027, with nothing for a removed member.
CREATE OR REPLACE FUNCTION project_permissions(p uuid, member uuid) RETURNS text[] LANGUAGE sql STABLE AS $$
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
    WHERE u.id = member AND u.deactivated_at IS NULL
  ), '{}')
$$;

-- Emails about someone's account, sent by the notifier when SMTP_URL is set. The body holds a
-- one-time link, so a row is deleted once it is sent, given up on, or its link has expired.
CREATE TABLE account_emails (
  id         bigserial PRIMARY KEY,
  to_email   text NOT NULL,
  subject    text NOT NULL,
  body       text NOT NULL,
  attempts   int NOT NULL DEFAULT 0,
  next_at    timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX account_emails_next_idx ON account_emails (next_at);
