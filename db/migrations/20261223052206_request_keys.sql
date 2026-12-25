-- A phone or laptop that lost its connection sends its waiting changes again when it is back, and may not know that
-- the server already has one. Each change carries a key; the answer to it is kept here, so a repeat makes nothing twice.
CREATE TABLE request_keys (
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  key uuid NOT NULL,
  -- False while the change is being made.
  done boolean NOT NULL DEFAULT false,
  answer jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, key)
);
CREATE INDEX request_keys_created ON request_keys (created_at);
