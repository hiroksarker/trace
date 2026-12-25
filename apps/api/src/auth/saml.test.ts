import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { certificates, identityFromAssertion, samlFromEnv } from './saml.js';

const dir = mkdtempSync(join(tmpdir(), 'saml-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=test', '-keyout', join(dir, 'key'), '-out', join(dir, 'cert')], { stdio: 'ignore' });
const pem = readFileSync(join(dir, 'cert'), 'utf8');
rmSync(dir, { recursive: true });
const bare = pem.replace(/-----.*-----|\s/g, '');

test('SAML turns on only with an address, an issuer and a certificate', () => {
  const env = { SSO_SAML_URL: 'https://idp.example/sso', SSO_SAML_ISSUER: 'idp', SSO_SAML_CERT: bare };
  assert.equal(samlFromEnv({}), null);
  assert.equal(samlFromEnv({ ...env, SSO_SAML_CERT: '' }), null);
  assert.equal(samlFromEnv(env)?.name, 'single sign-on');
  assert.equal(samlFromEnv({ ...env, SSO_SAML_NAME: 'Okta' })?.name, 'Okta');
  assert.throws(() => samlFromEnv({ ...env, SSO_SAML_URL: 'javascript:alert(1)' }), /SSO_SAML_URL/);
  assert.throws(() => samlFromEnv({ ...env, SSO_SAML_CERT: 'nonsense' }), /SSO_SAML_CERT/);
});

test('certificates are read as PEM, on one line, bare, and two at a time', () => {
  const [one] = certificates(pem);
  assert.equal(certificates(pem.replace(/\n/g, '\\n'))[0], one);
  assert.equal(certificates(bare)[0], one);
  assert.equal(certificates(pem + pem).length, 2);
  assert.equal(certificates(`${bare},${bare}`).length, 2);
});

test('the person is read from the names providers use', () => {
  const p = { issuer: 'https://idp.example' };
  const okta = identityFromAssertion(p, { nameID: '00u1', email: 'Ann@X.io', firstName: 'Ann', lastName: 'Lee' });
  assert.deepEqual(okta, { subject: 'https://idp.example 00u1', name: 'Ann Lee', email: 'ann@x.io', emailTrusted: true });
  const entra = identityFromAssertion(p, {
    nameID: 'Bo@Contoso.com',
    'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress': 'bo@contoso.com',
    'http://schemas.microsoft.com/identity/claims/displayname': 'Bo Lind',
  });
  assert.deepEqual([entra.subject, entra.name, entra.email], ['https://idp.example bo@contoso.com', 'Bo Lind', 'bo@contoso.com']);
});

test('a passing id is not kept, and nobody is made up', () => {
  const p = { issuer: 'idp' };
  const transient = 'urn:oasis:names:tc:SAML:2.0:nameid-format:transient';
  assert.equal(identityFromAssertion(p, { nameID: '_x9', nameIDFormat: transient, mail: ['ann@x.io'] }).subject, 'idp ann@x.io');
  assert.equal(identityFromAssertion(p, { nameID: '_x9', nameIDFormat: transient }).subject, '');
  assert.equal(identityFromAssertion(p, { nameID: '17' }).email, null);
  assert.notEqual(identityFromAssertion(p, { nameID: '17' }).subject, identityFromAssertion({ issuer: 'other' }, { nameID: '17' }).subject);
});
