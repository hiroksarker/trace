import { createHash, randomBytes } from 'node:crypto';

/** Google and Microsoft sign-in over OpenID Connect: configuration and pure checks. */

export type ProviderId = 'google' | 'microsoft';

export interface ProviderConfig {
  id: ProviderId;
  name: string;
  /** The issuer whose /.well-known/openid-configuration describes the endpoints. */
  issuer: string;
  clientId: string;
  clientSecret: string;
  /** Microsoft only: a tenant id or domain, or organizations / common / consumers. */
  tenant?: string;
}

const MULTI_TENANT = new Set(['common', 'organizations', 'consumers']);

/**
 * Providers turned on by environment variables:
 *   SSO_GOOGLE_CLIENT_ID, SSO_GOOGLE_CLIENT_SECRET
 *   SSO_MICROSOFT_CLIENT_ID, SSO_MICROSOFT_CLIENT_SECRET, SSO_MICROSOFT_TENANT (default organizations)
 * SSO_GOOGLE_ISSUER and SSO_MICROSOFT_ISSUER override the issuer, for tests.
 */
export function providersFromEnv(env: NodeJS.ProcessEnv = process.env): ProviderConfig[] {
  const out: ProviderConfig[] = [];
  if (env.SSO_GOOGLE_CLIENT_ID && env.SSO_GOOGLE_CLIENT_SECRET) {
    out.push({
      id: 'google', name: 'Google', issuer: env.SSO_GOOGLE_ISSUER || 'https://accounts.google.com',
      clientId: env.SSO_GOOGLE_CLIENT_ID, clientSecret: env.SSO_GOOGLE_CLIENT_SECRET,
    });
  }
  if (env.SSO_MICROSOFT_CLIENT_ID && env.SSO_MICROSOFT_CLIENT_SECRET) {
    const tenant = env.SSO_MICROSOFT_TENANT || 'organizations';
    out.push({
      id: 'microsoft', name: 'Microsoft', tenant,
      issuer: env.SSO_MICROSOFT_ISSUER || `https://login.microsoftonline.com/${tenant}/v2.0`,
      clientId: env.SSO_MICROSOFT_CLIENT_ID, clientSecret: env.SSO_MICROSOFT_CLIENT_SECRET,
    });
  }
  return out;
}

/** Every way in but a password goes through a provider that has its own rules and second step. */
export const isSso = (method: string | null | undefined) => (method ?? 'password') !== 'password';

export const randomSecret = () => randomBytes(32).toString('base64url');
export const sha256 = (s: string) => createHash('sha256').update(s).digest('base64url');

/** The browser redirect to the provider, with state, nonce and a PKCE challenge. */
export function authorizationUrl(
  endpoint: string,
  p: ProviderConfig,
  o: { redirectUri: string; state: string; nonce: string; verifier: string; loginHint?: string },
): string {
  const url = new URL(endpoint);
  const q = url.searchParams;
  q.set('response_type', 'code');
  q.set('client_id', p.clientId);
  q.set('redirect_uri', o.redirectUri);
  q.set('scope', 'openid email profile');
  q.set('state', o.state);
  q.set('nonce', o.nonce);
  q.set('code_challenge', sha256(o.verifier));
  q.set('code_challenge_method', 'S256');
  q.set('prompt', 'select_account');
  if (o.loginHint) q.set('login_hint', o.loginHint);
  return url.toString();
}

/**
 * The issuer a token must carry. Microsoft's multi-tenant metadata says
 * `https://login.microsoftonline.com/{tenantid}/v2.0`; the token's `tid` fills it in.
 */
export function expectedIssuer(discovered: string, claims: Record<string, unknown>): string {
  return discovered.includes('{tenantid}') && typeof claims.tid === 'string'
    ? discovered.replace('{tenantid}', claims.tid)
    : discovered;
}

export interface Identity {
  subject: string;
  name: string;
  email: string | null;
  /** True when the provider vouches for the email, so it may link to an existing account. */
  emailTrusted: boolean;
}

/**
 * Reads who signed in. Google vouches for an email with `email_verified`. Microsoft
 * only vouches when the app is limited to one tenant (whose admins own the emails)
 * or the token says the email's domain is verified (`xms_edov`).
 */
export function identityFromClaims(p: ProviderConfig, c: Record<string, unknown>): Identity {
  const subject = String(c.sub ?? '');
  const name = typeof c.name === 'string' && c.name.trim() ? c.name.trim() : '';
  if (p.id === 'google') {
    const email = typeof c.email === 'string' ? c.email.toLowerCase() : null;
    return { subject, name, email, emailTrusted: !!email && c.email_verified === true };
  }
  const raw = typeof c.email === 'string' ? c.email : typeof c.preferred_username === 'string' ? c.preferred_username : '';
  const email = raw.includes('@') ? raw.toLowerCase() : null;
  const singleTenant = !!p.tenant && !MULTI_TENANT.has(p.tenant.toLowerCase());
  return { subject, name, email, emailTrusted: !!email && (singleTenant || c.xms_edov === true || c.xms_edov === 'true') };
}

/** SSO_ALLOWED_DOMAINS (comma separated) limits who may sign in; empty allows everyone. */
export function domainAllowed(email: string, allowed = process.env.SSO_ALLOWED_DOMAINS ?? ''): boolean {
  const list = allowed.split(',').map((d) => d.trim().toLowerCase()).filter(Boolean);
  return !list.length || list.includes(email.split('@')[1] ?? '');
}
