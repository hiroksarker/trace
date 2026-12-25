-- Google and Microsoft sign-in (OpenID Connect), a per-workspace "require SSO"
-- policy, and an append-only audit log.

-- One row per linked sign-in identity. `subject` is the provider's stable user id.
CREATE TABLE sso_identities (
  provider   text NOT NULL CHECK (provider IN ('google', 'microsoft')),
  subject    text NOT NULL,
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  email      text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  PRIMARY KEY (provider, subject)
);
CREATE INDEX sso_identities_account_idx ON sso_identities (account_id);

-- A sign-in in flight (state, nonce and PKCE verifier), or a finished one
-- waiting for the web app to swap its one-time code for a session. Short-lived.
CREATE TABLE sso_requests (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind        text NOT NULL CHECK (kind IN ('state', 'code')),
  secret_hash text NOT NULL UNIQUE,
  provider    text NOT NULL,
  nonce       text,
  verifier    text,
  account_id  uuid REFERENCES accounts(id) ON DELETE CASCADE,
  expires_at  timestamptz NOT NULL
);

-- How a token's holder signed in: password, google or microsoft. Tokens made
-- from a session inherit it. NULL (tokens from before this) counts as password.
ALTER TABLE tokens ADD COLUMN auth_method text;

-- When true, only people who signed in with Google or Microsoft can use the workspace.
ALTER TABLE workspaces ADD COLUMN sso_required boolean NOT NULL DEFAULT false;

-- Who did what, when, from where. Account events (sign-ins, tokens) have no
-- workspace and show in the log of every workspace the account belongs to.
CREATE TABLE audit_events (
  id           bigserial PRIMARY KEY,
  workspace_id uuid REFERENCES workspaces(id) ON DELETE CASCADE,
  account_id   uuid REFERENCES accounts(id) ON DELETE SET NULL,
  actor        text NOT NULL,
  action       text NOT NULL,
  target       text,
  details      jsonb NOT NULL DEFAULT '{}',
  ip           text,
  user_agent   text,
  at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_events_workspace_idx ON audit_events (workspace_id, at DESC);
CREATE INDEX audit_events_account_idx ON audit_events (account_id, at DESC);

-- The log cannot be edited. Deleting a workspace or account still cascades.
CREATE FUNCTION audit_events_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (OLD.workspace_id IS DISTINCT FROM NEW.workspace_id OR OLD.account_id IS DISTINCT FROM NEW.account_id)
     AND OLD.action = NEW.action AND OLD.at = NEW.at AND OLD.details = NEW.details THEN
    RETURN NEW; -- ON DELETE SET NULL from accounts
  END IF;
  RAISE EXCEPTION 'audit events cannot be changed';
END $$;
CREATE TRIGGER audit_events_no_update BEFORE UPDATE ON audit_events
  FOR EACH ROW EXECUTE FUNCTION audit_events_immutable();
