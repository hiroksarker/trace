-- Some sites, often staging, make the browser ask for a user and a password before anything opens.
-- {user, sealed}: the password is encrypted, and only a runner gets it.
ALTER TABLE test_environments ADD COLUMN login jsonb;
