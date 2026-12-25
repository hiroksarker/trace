import assert from 'node:assert/strict';
import { test } from 'node:test';
import { authorizationUrl, domainAllowed, expectedIssuer, identityFromClaims, providersFromEnv, sha256 } from './sso.js';

test('providers turn on only with both id and secret', () => {
  assert.deepEqual(providersFromEnv({}), []);
  assert.deepEqual(providersFromEnv({ SSO_GOOGLE_CLIENT_ID: 'a' }), []);
  const [g, m] = providersFromEnv({
    SSO_GOOGLE_CLIENT_ID: 'g', SSO_GOOGLE_CLIENT_SECRET: 's',
    SSO_MICROSOFT_CLIENT_ID: 'm', SSO_MICROSOFT_CLIENT_SECRET: 's', SSO_MICROSOFT_TENANT: 'contoso.com',
  });
  assert.equal(g.issuer, 'https://accounts.google.com');
  assert.equal(m.issuer, 'https://login.microsoftonline.com/contoso.com/v2.0');
});

test('the authorization URL carries state, nonce and an S256 challenge', () => {
  const [g] = providersFromEnv({ SSO_GOOGLE_CLIENT_ID: 'cid', SSO_GOOGLE_CLIENT_SECRET: 's' });
  const url = new URL(authorizationUrl('https://accounts.google.com/o/oauth2/v2/auth', g, {
    redirectUri: 'https://trace.example/v1/auth/sso/google/callback', state: 'st', nonce: 'no', verifier: 'ver',
  }));
  assert.equal(url.searchParams.get('client_id'), 'cid');
  assert.equal(url.searchParams.get('state'), 'st');
  assert.equal(url.searchParams.get('nonce'), 'no');
  assert.equal(url.searchParams.get('code_challenge'), sha256('ver'));
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('scope'), 'openid email profile');
});

test('Microsoft multi-tenant issuers are filled from the token tenant', () => {
  assert.equal(
    expectedIssuer('https://login.microsoftonline.com/{tenantid}/v2.0', { tid: 't-1' }),
    'https://login.microsoftonline.com/t-1/v2.0',
  );
  assert.equal(expectedIssuer('https://accounts.google.com', { tid: 'x' }), 'https://accounts.google.com');
});

test('Google emails are trusted only when verified', () => {
  const [g] = providersFromEnv({ SSO_GOOGLE_CLIENT_ID: 'g', SSO_GOOGLE_CLIENT_SECRET: 's' });
  assert.equal(identityFromClaims(g, { sub: '1', email: 'Ann@X.io', email_verified: true }).emailTrusted, true);
  assert.equal(identityFromClaims(g, { sub: '1', email: 'Ann@X.io', email_verified: true }).email, 'ann@x.io');
  assert.equal(identityFromClaims(g, { sub: '1', email: 'ann@x.io' }).emailTrusted, false);
});

test('Microsoft emails are trusted in a single tenant or with a verified domain', () => {
  const env = { SSO_MICROSOFT_CLIENT_ID: 'm', SSO_MICROSOFT_CLIENT_SECRET: 's' };
  const [multi] = providersFromEnv(env);
  const [single] = providersFromEnv({ ...env, SSO_MICROSOFT_TENANT: '9188040d-6c67-4c5b-b112-36a304b66dad' });
  const claims = { sub: 's', preferred_username: 'Bo@Contoso.com', name: 'Bo' };
  assert.equal(identityFromClaims(multi, claims).emailTrusted, false);
  assert.equal(identityFromClaims(multi, { ...claims, xms_edov: true }).emailTrusted, true);
  assert.equal(identityFromClaims(single, claims).emailTrusted, true);
  assert.equal(identityFromClaims(single, claims).email, 'bo@contoso.com');
  assert.equal(identityFromClaims(single, { sub: 's', preferred_username: 'no-at-sign' }).email, null);
});

test('allowed domains limit who may sign in', () => {
  assert.equal(domainAllowed('a@x.io', ''), true);
  assert.equal(domainAllowed('a@x.io', 'x.io, y.io'), true);
  assert.equal(domainAllowed('a@z.io', 'x.io,y.io'), false);
});
