-- Two-step sign-in: after the password, a code from an app on the person's phone. An owner can require it.
CREATE TABLE account_mfa (
  account_id   uuid PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  secret       text NOT NULL,                 -- shared with the app; encrypted with TRACE_SECRET_KEY
  on_at        timestamptz,                   -- null until the first right code
  last_step    bigint NOT NULL DEFAULT 0,     -- the 30 seconds of the last code used, so no code works twice
  recovery     text[] NOT NULL DEFAULT '{}',  -- hashes of the recovery codes not used yet
  failures     int NOT NULL DEFAULT 0,
  locked_until timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE workspaces ADD COLUMN mfa_required boolean NOT NULL DEFAULT false;

-- Whether someone who signed in this way may open the workspace. Google and Microsoft run their own second step.
CREATE FUNCTION mfa_ok(ws uuid, account uuid, method text) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT NOT w.mfa_required OR COALESCE(method, 'password') <> 'password'
    OR EXISTS (SELECT 1 FROM account_mfa m WHERE m.account_id = account AND m.on_at IS NOT NULL)
  FROM workspaces w WHERE w.id = ws
$$;
