import { X509Certificate } from 'node:crypto';
import type { Identity } from './sso.js';

/** SAML 2.0 sign-in: configuration and reading who signed in. The signature checks are node-saml's. */

export interface SamlConfig {
  id: 'saml';
  /** What the sign-in button says after "Continue with". */
  name: string;
  /** Where the provider takes sign-in requests. */
  url: string;
  /** The provider's own id (its entity ID). */
  issuer: string;
  /** Certificates the provider signs with; two while it changes from one to the next. */
  certs: string[];
}

/**
 * SAML is on when SSO_SAML_URL, SSO_SAML_ISSUER and SSO_SAML_CERT are set. SSO_SAML_NAME names the
 * button. Throws when a value can't be right.
 */
export function samlFromEnv(env: NodeJS.ProcessEnv = process.env): SamlConfig | null {
  const { SSO_SAML_URL: url, SSO_SAML_ISSUER: issuer, SSO_SAML_CERT: cert } = env;
  if (!url || !issuer || !cert) return null;
  if (!/^https?:$/.test(URL.canParse(url) ? new URL(url).protocol : '')) throw new Error('SSO_SAML_URL is not a web address');
  return { id: 'saml', name: env.SSO_SAML_NAME || 'single sign-on', url, issuer, certs: certificates(cert) };
}

/** Reads certificates as PEM or as bare base64 (comma separated), as environment files often need them on one line. */
export function certificates(text: string): string[] {
  const plain = text.replace(/\\n/g, '\n').replace(/-----(BEGIN|END) CERTIFICATE-----/g, ',');
  const found = plain.split(',').map((c) => c.replace(/\s+/g, '')).filter(Boolean);
  return found.map((base64) => {
    try {
      return new X509Certificate(Buffer.from(base64, 'base64')).toString();
    } catch {
      throw new Error('SSO_SAML_CERT is not a certificate; paste the X.509 signing certificate from your provider');
    }
  });
}

/** The names providers give the email and the person's name: plain ones, then Entra ID, ADFS and Shibboleth. */
const EMAIL = [
  'email', 'mail', 'emailaddress', 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress',
  'urn:oid:0.9.2342.19200300.100.1.3',
];
const NAME = [
  'displayname', 'name', 'cn', 'http://schemas.microsoft.com/identity/claims/displayname', 'urn:oid:2.16.840.1.113730.3.1.241',
];
const FIRST = ['firstname', 'givenname', 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/givenname', 'urn:oid:2.5.4.42'];
const LAST = ['lastname', 'surname', 'sn', 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/surname', 'urn:oid:2.5.4.4'];

/**
 * Reads who signed in from a verified assertion. The server's admin chose this provider, so its
 * emails are trusted. The subject carries the issuer: after a move to another provider, the same id
 * there may be someone else.
 */
export function identityFromAssertion(p: { issuer: string }, profile: Record<string, unknown>): Identity {
  const values = new Map(Object.entries(profile).map(([k, v]) => [k.toLowerCase(), v]));
  const pick = (names: string[]) => {
    for (const n of names) {
      const v = values.get(n);
      const first = Array.isArray(v) ? v[0] : v;
      if (typeof first === 'string' && first.trim()) return first.trim();
    }
    return '';
  };
  const nameId = typeof profile.nameID === 'string' ? profile.nameID.trim() : '';
  const email = [pick(EMAIL), nameId].find((e) => /^[^\s@]+@[^\s@]+$/.test(e))?.toLowerCase() ?? null;
  // A transient id is new at every sign-in, so the email has to stand for the person.
  const transient = String(profile.nameIDFormat ?? '').endsWith(':transient');
  const id = transient || !nameId ? email : nameId.includes('@') ? nameId.toLowerCase() : nameId;
  return {
    subject: id ? `${p.issuer} ${id}` : '',
    name: pick(NAME) || [pick(FIRST), pick(LAST)].filter(Boolean).join(' '),
    email,
    emailTrusted: !!email,
  };
}
