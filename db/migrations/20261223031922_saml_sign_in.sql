-- SAML sign-in, next to Google and Microsoft. The check on the provider only gets wider.
ALTER TABLE sso_identities DROP CONSTRAINT sso_identities_provider_check;
ALTER TABLE sso_identities ADD CONSTRAINT sso_identities_provider_check CHECK (provider IN ('google', 'microsoft', 'saml'));

-- Whether someone who signed in this way may open a workspace that can require single sign-on.
-- NULL is a token from before sign-in methods were kept, and counts as a password.
CREATE FUNCTION sso_ok(ws uuid, method text) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT NOT w.sso_required OR COALESCE(method, 'password') <> 'password' FROM workspaces w WHERE w.id = ws
$$;
