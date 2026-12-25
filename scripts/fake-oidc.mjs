// A stand-in for Google and Microsoft sign-in (OpenID Connect), for smoke.sh,
// CI and screenshots. It checks what a real provider checks (client secret,
// redirect URI, PKCE) and signs ID tokens with a key it makes at start.
//
//   PORT=4020 node scripts/fake-oidc.mjs
//   SSO_GOOGLE_ISSUER=http://localhost:4020/google
//   SSO_MICROSOFT_ISSUER=http://localhost:4020/microsoft/organizations/v2.0
//   client ids: fake-google, fake-microsoft; secret for both: fake-oidc-secret
//
// The sign-in page asks for an email. Adding auto=1 to the authorize URL skips the
// page and signs in as login_hint, for scripts. edov=0 makes Microsoft leave out
// its "verified domain" claim, to test refusing unconfirmed emails.
import { createHash, createSign, generateKeyPairSync, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';

const port = Number(process.env.PORT ?? 4020);
const base = process.env.FAKE_OIDC_URL ?? `http://localhost:${port}`;
const SECRET = process.env.FAKE_OIDC_SECRET ?? 'fake-oidc-secret';
const CLIENTS = { google: 'fake-google', microsoft: 'fake-microsoft' };
const TENANT = '9188040d-6c67-4c5b-b112-36a304b66dad';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const kid = randomBytes(8).toString('hex');
const jwk = { ...publicKey.export({ format: 'jwk' }), kid, use: 'sig', alg: 'RS256' };
const pending = new Map(); // code -> sign-in

const b64 = (v) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');
function sign(claims) {
  const head = `${b64({ alg: 'RS256', typ: 'JWT', kid })}.${b64(claims)}`;
  return `${head}.${createSign('RSA-SHA256').update(head).sign(privateKey).toString('base64url')}`;
}
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Which provider and issuer a path belongs to: /google/... or /microsoft/<tenant>/v2.0/... */
function route(path) {
  let m = /^\/google(\/.*)$/.exec(path);
  if (m) return { provider: 'google', issuer: `${base}/google`, meta: `${base}/google`, rest: m[1] };
  m = /^\/microsoft\/([^/]+)\/v2\.0(\/.*)$/.exec(path);
  if (m) return { provider: 'microsoft', issuer: `${base}/microsoft/{tenantid}/v2.0`, meta: `${base}/microsoft/${m[1]}/v2.0`, rest: m[2] };
  return null;
}

function page(provider, q) {
  const brand = provider === 'google' ? { name: 'Google', color: '#1a73e8' } : { name: 'Microsoft', color: '#0067b8' };
  const hint = q.get('login_hint') ?? '';
  const hidden = [...q].map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`).join('');
  return `<!doctype html><meta charset="utf-8"><title>Sign in with ${brand.name} (test)</title>
<body style="font:15px system-ui;background:#f1f3f4;display:grid;place-items:center;min-height:100vh;margin:0">
<form method="get" action="approve" style="background:#fff;border-radius:12px;padding:32px 36px;width:360px;box-shadow:0 1px 3px rgba(0,0,0,.15)">
<div style="font-weight:600;color:${brand.color};margin-bottom:4px">${brand.name} <span style="color:#5f6368;font-weight:400">(test provider)</span></div>
<h2 style="margin:0 0 4px;font-weight:500">Sign in</h2><p style="margin:0 0 18px;color:#5f6368">to continue to Trace</p>
${hidden}<label style="display:block;color:#5f6368;font-size:13px">Email<input name="email" value="${esc(hint)}" required
 style="display:block;width:100%;box-sizing:border-box;margin:6px 0 12px;padding:10px;border:1px solid #dadce0;border-radius:6px;font-size:15px"></label>
<label style="display:block;color:#5f6368;font-size:13px">Name<input name="name" value="${esc(hint.split('@')[0] ?? '')}"
 style="display:block;width:100%;box-sizing:border-box;margin:6px 0 18px;padding:10px;border:1px solid #dadce0;border-radius:6px;font-size:15px"></label>
<button style="background:${brand.color};color:#fff;border:0;border-radius:6px;padding:10px 22px;font-size:15px;float:right">Continue</button>
<div style="clear:both"></div></form></body>`;
}

function approve(provider, q, res) {
  const redirect = q.get('redirect_uri');
  if (q.get('client_id') !== CLIENTS[provider] || !redirect) return send(res, 400, { error: 'invalid_client' });
  const email = (q.get('email') ?? q.get('login_hint') ?? '').trim();
  const code = randomBytes(16).toString('hex');
  pending.set(code, {
    provider, email, name: q.get('name') || email.split('@')[0], nonce: q.get('nonce'), redirect,
    challenge: q.get('code_challenge'), edov: q.get('edov') !== '0',
  });
  const to = new URL(redirect);
  to.searchParams.set('code', code);
  to.searchParams.set('state', q.get('state') ?? '');
  res.writeHead(302, { location: to.toString() }).end();
}

function token(provider, form, res) {
  const p = pending.get(form.get('code'));
  pending.delete(form.get('code'));
  if (!p || p.provider !== provider) return send(res, 400, { error: 'invalid_grant', error_description: 'unknown code' });
  if (form.get('client_id') !== CLIENTS[provider] || form.get('client_secret') !== SECRET) {
    return send(res, 401, { error: 'invalid_client', error_description: 'wrong client secret' });
  }
  if (form.get('redirect_uri') !== p.redirect) return send(res, 400, { error: 'invalid_grant', error_description: 'redirect_uri differs' });
  const verifier = form.get('code_verifier') ?? '';
  if (createHash('sha256').update(verifier).digest('base64url') !== p.challenge) {
    return send(res, 400, { error: 'invalid_grant', error_description: 'PKCE verifier does not match' });
  }
  const now = Math.floor(Date.now() / 1000);
  const sub = createHash('sha256').update(`${provider}:${p.email}`).digest('hex').slice(0, 21);
  const claims = provider === 'google'
    ? { iss: `${base}/google`, sub, email: p.email, email_verified: true, name: p.name }
    : { iss: `${base}/microsoft/${TENANT}/v2.0`, sub, tid: TENANT, preferred_username: p.email, name: p.name, ...(p.edov ? { xms_edov: true } : {}) };
  send(res, 200, {
    access_token: randomBytes(16).toString('hex'), token_type: 'Bearer', expires_in: 3600,
    id_token: sign({ ...claims, aud: CLIENTS[provider], nonce: p.nonce, iat: now, exp: now + 600 }),
  });
}

function send(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
}

createServer((req, res) => {
  const url = new URL(req.url, base);
  const r = route(url.pathname);
  if (!r) return send(res, 404, { error: 'not found' });
  if (r.rest === '/.well-known/openid-configuration') {
    return send(res, 200, {
      issuer: r.issuer, authorization_endpoint: `${r.meta}/authorize`, token_endpoint: `${r.meta}/token`,
      jwks_uri: `${r.meta}/keys`, response_types_supported: ['code'], id_token_signing_alg_values_supported: ['RS256'],
    });
  }
  if (r.rest === '/keys') return send(res, 200, { keys: [jwk] });
  if (r.rest === '/authorize') {
    if (url.searchParams.get('auto') === '1') return approve(r.provider, url.searchParams, res);
    return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(page(r.provider, url.searchParams));
  }
  if (r.rest === '/approve') return approve(r.provider, url.searchParams, res);
  if (r.rest === '/token' && req.method === 'POST') {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => token(r.provider, new URLSearchParams(body), res));
    return;
  }
  send(res, 404, { error: 'not found' });
}).listen(port, () => console.log(`fake OpenID Connect provider on :${port}`));
