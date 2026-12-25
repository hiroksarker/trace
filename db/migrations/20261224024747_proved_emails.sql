-- An account is made by whoever types its email first, so it may not belong to the person with that inbox. This says
-- when they showed that it does: by single sign-on, or by a link that only their inbox got. NULL: not yet.
ALTER TABLE accounts ADD COLUMN email_proved_at timestamptz;
UPDATE accounts a SET email_proved_at = now() WHERE EXISTS (SELECT 1 FROM sso_identities s WHERE s.account_id = a.id);

-- True for a link that went to the account's inbox and was shown to nobody else.
ALTER TABLE tokens ADD COLUMN proves_email boolean NOT NULL DEFAULT false;

-- The browser that started a sign-in (a hash of its cookie). Only that browser can finish it.
ALTER TABLE sso_requests ADD COLUMN browser_hash text;
