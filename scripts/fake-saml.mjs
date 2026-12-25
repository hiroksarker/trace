// A stand-in for a SAML provider such as Okta or Entra ID, for smoke.sh, CI and screenshots.
//
//   openssl req -x509 -newkey rsa:2048 -nodes -days 30 -subj /CN=fake-saml -keyout saml-key.pem -out saml-cert.pem
//   PORT=4080 SAML_KEY=saml-key.pem SAML_CERT=saml-cert.pem node scripts/fake-saml.mjs
//   SSO_SAML_URL=http://localhost:4080/sso  SSO_SAML_ISSUER=fake-saml  SSO_SAML_CERT="$(cat saml-cert.pem)"
//
// /sso asks for an email. With auto=1 it answers at once for `email`, for scripts, and `bad` makes an
// answer Trace must refuse: unsigned, forged (signed with another key), audience, expired, issuer,
// changed (edited after signing), request (answers a request nobody made). `sign=response` signs the
// whole response in place of the assertion. /app is the tile in the provider's list of apps: it posts
// an answer nobody asked for.
import { createRequire } from 'node:module';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { inflateRawSync } from 'node:zlib';

const require = createRequire(new URL('../apps/api/package.json', import.meta.url));
const { SignedXml } = createRequire(require.resolve('@node-saml/node-saml'))('xml-crypto');

const port = Number(process.env.PORT ?? 4080);
const key = readFileSync(process.env.SAML_KEY ?? 'saml-key.pem', 'utf8');
const cert = readFileSync(process.env.SAML_CERT ?? 'saml-cert.pem', 'utf8');
const otherKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' });
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const id = () => `_${randomBytes(16).toString('hex')}`;

function sign(xml, element, privateKey) {
  const s = new SignedXml({ privateKey, publicCert: cert });
  s.signatureAlgorithm = 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256';
  s.canonicalizationAlgorithm = 'http://www.w3.org/2001/10/xml-exc-c14n#';
  s.addReference({
    xpath: `//*[local-name(.)='${element}']`, digestAlgorithm: 'http://www.w3.org/2001/04/xmlenc#sha256',
    transforms: ['http://www.w3.org/2000/09/xmldsig#enveloped-signature', 'http://www.w3.org/2001/10/xml-exc-c14n#'],
  });
  s.computeSignature(xml, { location: { reference: `//*[local-name(.)='${element}']/*[local-name(.)='Issuer']`, action: 'after' } });
  return s.getSignedXml();
}

/** The answer to a request, as base64. */
function answer({ request, acs, audience, email, name, bad, signed = 'assertion' }) {
  const at = (minutes) => new Date(Date.now() + minutes * 60_000).toISOString();
  const [from, until] = bad === 'expired' ? [at(-30), at(-20)] : [at(-1), at(5)];
  const to = bad === 'request' ? id() : request;
  const irt = to ? ` InResponseTo="${esc(to)}"` : '';
  const issuer = `<saml:Issuer>${bad === 'issuer' ? 'someone-else' : 'fake-saml'}</saml:Issuer>`;
  const attribute = (n, v) => `<saml:Attribute Name="${n}"><saml:AttributeValue>${esc(v)}</saml:AttributeValue></saml:Attribute>`;
  let xml = `<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="${id()}" Version="2.0" IssueInstant="${from}" Destination="${esc(acs)}"${irt}>${issuer}`
    + '<samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status>'
    + `<saml:Assertion ID="${id()}" Version="2.0" IssueInstant="${from}">${issuer}`
    + `<saml:Subject><saml:NameID Format="urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress">${esc(email)}</saml:NameID>`
    + `<saml:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer"><saml:SubjectConfirmationData NotOnOrAfter="${until}" Recipient="${esc(acs)}"${irt}/></saml:SubjectConfirmation></saml:Subject>`
    + `<saml:Conditions NotBefore="${from}" NotOnOrAfter="${until}"><saml:AudienceRestriction><saml:Audience>${bad === 'audience' ? 'another-app' : esc(audience)}</saml:Audience></saml:AudienceRestriction></saml:Conditions>`
    + `<saml:AuthnStatement AuthnInstant="${from}"><saml:AuthnContext><saml:AuthnContextClassRef>urn:oasis:names:tc:SAML:2.0:ac:classes:unspecified</saml:AuthnContextClassRef></saml:AuthnContext></saml:AuthnStatement>`
    + `<saml:AttributeStatement>${attribute('email', email)}${attribute('displayName', name)}</saml:AttributeStatement></saml:Assertion></samlp:Response>`;
  if (bad !== 'unsigned') xml = sign(xml, signed === 'response' ? 'Response' : 'Assertion', bad === 'forged' ? otherKey : key);
  if (bad === 'changed') xml = xml.replaceAll(esc(email), 'owner@example.com');
  return Buffer.from(xml).toString('base64');
}

const post = (acs, response, relay) => `<!doctype html><meta charset="utf-8"><title>Signing in</title><body onload="document.forms[0].submit()">
<form method="post" action="${esc(acs)}"><input type="hidden" name="SAMLResponse" value="${response}">${relay ? `<input type="hidden" name="RelayState" value="${esc(relay)}">` : ''}<noscript><button>Continue</button></noscript></form></body>`;

const page = (q) => `<!doctype html><meta charset="utf-8"><title>Sign in (test)</title>
<body style="font:15px system-ui;background:#f1f3f4;display:grid;place-items:center;min-height:100vh;margin:0">
<form method="get" style="background:#fff;border-radius:12px;padding:32px 36px;width:360px">
<h2 style="margin:0 0 4px;font-weight:500">Company sign-in <small>(test provider)</small></h2><p>to continue to Trace</p>
${[...q].map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`).join('')}<input type="hidden" name="auto" value="1">
<label>Email <input name="email" required></label> <label>Name <input name="name"></label> <button>Continue</button></form></body>`;

createServer((req, res) => {
  const url = new URL(req.url, `http://localhost:${port}`);
  const q = url.searchParams;
  const html = (body) => res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(body);
  const email = q.get('email') ?? '';
  const who = { email, name: q.get('name') || email.split('@')[0], bad: q.get('bad'), signed: q.get('sign') ?? undefined };
  if (url.pathname === '/app') {
    const acs = q.get('acs') ?? '';
    return html(post(acs, answer({ ...who, acs, audience: acs.replace(/callback$/, 'metadata') })));
  }
  if (url.pathname !== '/sso' || !q.get('SAMLRequest')) return res.writeHead(404).end();
  if (q.get('auto') !== '1') return html(page(q));
  const xml = inflateRawSync(Buffer.from(q.get('SAMLRequest'), 'base64')).toString();
  const attr = (n) => new RegExp(`\\b${n}="([^"]+)"`).exec(xml)?.[1] ?? '';
  const acs = attr('AssertionConsumerServiceURL');
  const audience = /<(?:\w+:)?Issuer[^>]*>([^<]+)</.exec(xml)?.[1] ?? '';
  html(post(acs, answer({ ...who, request: attr('ID'), acs, audience }), q.get('RelayState')));
}).listen(port, () => console.log(`fake SAML provider on :${port}`));
