-- Login, workspace roles and tokens.
-- An account is a person who can sign in. A row in `users` is that account's
-- membership of one workspace, with a role; assignees and notifications keep
-- pointing at `users`.

CREATE TABLE accounts (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL UNIQUE CHECK (email = lower(email)),
  name          text NOT NULL,
  password_hash text,               -- null until an invited person sets a password
  created_at    timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE users
  ADD COLUMN account_id uuid REFERENCES accounts(id) ON DELETE CASCADE,
  ADD COLUMN role text NOT NULL DEFAULT 'member'
    CHECK (role IN ('owner', 'admin', 'member', 'viewer'));

-- Members created before accounts existed get an account each.
INSERT INTO accounts (email, name)
SELECT DISTINCT ON (lower(email)) lower(email), name FROM users
ON CONFLICT (email) DO NOTHING;
UPDATE users u SET account_id = a.id FROM accounts a WHERE a.email = lower(u.email);

ALTER TABLE users ALTER COLUMN account_id SET NOT NULL;
ALTER TABLE users ADD CONSTRAINT users_workspace_account_key UNIQUE (workspace_id, account_id);

-- Bearer tokens. Only a SHA-256 of the secret is stored.
--   session:  from signing in; acts as the person in any of their workspaces
--   personal: made by a person for scripts and CI; same reach as a session
--   agent:    for an AI agent or bot; tied to one workspace, acts as "agent:<name>"
--   invite:   one-time link to set a password
CREATE TABLE tokens (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id   uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  workspace_id uuid REFERENCES workspaces(id) ON DELETE CASCADE,
  kind         text NOT NULL CHECK (kind IN ('session', 'personal', 'agent', 'invite')),
  name         text NOT NULL,
  token_hash   text NOT NULL UNIQUE,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  expires_at   timestamptz,
  revoked_at   timestamptz,
  CHECK (kind <> 'agent' OR workspace_id IS NOT NULL)
);
CREATE INDEX tokens_account_idx ON tokens (account_id);
