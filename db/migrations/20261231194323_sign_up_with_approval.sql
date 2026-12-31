-- On a hosted Trace (ALLOW_SIGNUP=approval) anyone may ask for an account, but works in it only after the
-- server's first account says yes. First they show that the email is theirs, with a link sent to it.
CREATE TABLE signups (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email       text NOT NULL CHECK (email = lower(email)),
  token_hash  text NOT NULL UNIQUE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz
);
CREATE INDEX signups_email_idx ON signups (email, created_at);
CREATE INDEX signups_created_idx ON signups (created_at);

-- What someone with a proved email asks for: a workspace of their own. Yes makes it.
CREATE TABLE access_requests (
  account_id     uuid PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  workspace_name text NOT NULL,
  note           text NOT NULL DEFAULT '',
  status         text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'approved', 'refused')),
  created_at     timestamptz NOT NULL DEFAULT now(),
  decided_at     timestamptz,
  decided_by     uuid REFERENCES accounts(id) ON DELETE SET NULL
);
CREATE INDEX access_requests_status_idx ON access_requests (status, created_at);
