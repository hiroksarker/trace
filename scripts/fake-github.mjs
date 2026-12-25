// A stand-in for GitHub's webhook API, for the smoke test, CI and screenshots.
// Organization acme exists, with repositories acme/shop, acme/api and acme/core; ann is a
// personal account with ann/notes. Token fake-github-token is an admin and organization owner;
// fake-github-readonly can read but not manage webhooks (403), except on acme/api, where it is an admin;
// any other token is refused (401). Organization secure uses SSO: its webhooks answer 403 with an X-GitHub-SSO link.
// Like GitHub, it pings a new webhook and records each delivery's response code.
//   PORT=4070 node scripts/fake-github.mjs     then run the API with TRACE_GITHUB_API_URL=http://localhost:4070
// POST /__deliver {"repo","event","payload"} sends a signed delivery to the repository's webhooks,
// as a push or pull request would. POST /__reset forgets every webhook.
// It also stands in for cloudflared's metrics server (run the API with TRACE_TUNNEL_METRICS=http://localhost:4070):
// GET /quicktunnel answers {"hostname"}, and POST /__tunnel {"hostname"} changes it, as a tunnel restart would.
import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';

const PORT = Number(process.env.PORT ?? 4070);
let tunnelHost = 'trace-first.trycloudflare.com';
const ADMIN = 'fake-github-token';
const READONLY = 'fake-github-readonly';
const REPOS = {
  'acme/shop': { id: 1001, full_name: 'acme/shop', html_url: 'https://github.com/acme/shop', default_branch: 'main' },
  'acme/core': { id: 1002, full_name: 'acme/core', html_url: 'https://github.com/acme/core', default_branch: 'develop' },
  'acme/api': { id: 1003, full_name: 'acme/api', html_url: 'https://github.com/acme/api', default_branch: 'main' },
  'ann/notes': { id: 1004, full_name: 'ann/notes', html_url: 'https://github.com/ann/notes', default_branch: 'main' },
};
const ORGS = {
  acme: { login: 'acme', id: 501, html_url: 'https://github.com/acme' },
  // Uses SAML single sign-on, and no token here is authorized for it.
  secure: { login: 'secure', id: 503, html_url: 'https://github.com/secure' },
};
const USERS = { ann: { login: 'ann', type: 'User' }, acme: { login: 'acme', type: 'Organization' } };
const recently = () => new Date(Date.now() - 3 * 86_400_000).toISOString();
const HISTORY = {
  'acme/shop': {
    pulls: [{
      number: 7, title: 'SHOP-1 checkout page', state: 'closed', merged_at: recently(), updated_at: recently(), draft: false,
      html_url: 'https://github.com/acme/shop/pull/7', user: { login: 'ann' }, body: '', head: { ref: 'feature/checkout', repo: { full_name: 'acme/shop' } },
    }],
    branches: [{ name: 'main' }, { name: 'feature/SHOP-2-cards' }],
    commits: [
      { sha: 'b4cf111', html_url: 'https://github.com/acme/shop/commit/b4cf111', commit: { message: 'SHOP-2 retry declined cards', author: { name: 'Ann' } }, author: { login: 'ann' } },
      { sha: 'b4cf112', html_url: 'https://github.com/acme/shop/commit/b4cf112', commit: { message: 'Tidy styles', author: { name: 'Ann' } }, author: { login: 'ann' } },
    ],
  },
};
const reposOf = (owner) => Object.values(REPOS).filter((r) => r.full_name.split('/')[0] === owner);
let hooks = []; // { id, repo, active, events, config, last_response }; an organization's hooks have repo 'org:<login>'
let nextId = 9001;

const send = (res, code, body) => {
  res.writeHead(code, { 'content-type': 'application/json' });
  res.end(body === undefined ? '' : JSON.stringify(body));
};
const view = (h) => ({ id: h.id, type: 'Repository', name: 'web', active: h.active, events: h.events, config: { ...h.config, secret: h.config.secret ? '********' : undefined }, last_response: h.last_response });

async function deliver(hook, event, payload) {
  const body = JSON.stringify(payload);
  const sig = `sha256=${createHmac('sha256', hook.config.secret ?? '').update(body).digest('hex')}`;
  try {
    const r = await fetch(hook.config.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-github-event': event, 'x-hub-signature-256': sig, 'x-github-hook-id': String(hook.id) },
      body,
      signal: AbortSignal.timeout(5000),
    });
    hook.last_response = { code: r.status, status: 'active', message: r.ok ? 'OK' : `Invalid HTTP Response: ${r.status}` };
  } catch (e) {
    hook.last_response = { code: null, status: 'failed', message: 'failed to connect to host' };
  }
}

const ping = (h) => deliver(h, 'ping', h.repo.startsWith('org:')
  ? { zen: 'Keep it logically awesome.', hook_id: h.id, organization: ORGS[h.repo.slice(4)] }
  : { zen: 'Keep it logically awesome.', hook_id: h.id, repository: REPOS[h.repo] });
const repoView = (r, token) => ({ ...r, private: false, archived: false, pushed_at: '2026-12-20T10:00:00Z', permissions: { admin: token === ADMIN || r.full_name === 'acme/api', push: true, pull: true } });

async function hookRoutes(req, res, owner, hookId, pings, body) {
  const id = hookId;
  const hook = id ? hooks.find((h) => h.id === id && h.repo === owner) : null;
  if (id && !hook) return send(res, 404, { message: 'Not Found' });

  if (!id && req.method === 'GET') return send(res, 200, hooks.filter((h) => h.repo === owner).map(view));
  if (!id && req.method === 'POST') {
    if (!body?.config?.url) return send(res, 422, { message: 'Validation Failed', errors: [{ message: 'url is missing' }] });
    if (hooks.some((h) => h.repo === owner && h.config.url === body.config.url)) {
      return send(res, 422, { message: 'Validation Failed', errors: [{ message: 'Hook already exists on this repository' }] });
    }
    const h = { id: nextId++, repo: owner, active: body.active ?? true, events: body.events ?? ['push'], config: body.config, last_response: { code: null, status: 'unused', message: null } };
    hooks.push(h);
    await ping(h);
    return send(res, 201, view(h));
  }
  if (pings && req.method === 'POST') { await ping(hook); return send(res, 204); }
  if (req.method === 'GET') return send(res, 200, view(hook));
  if (req.method === 'PATCH') {
    if (body.events) hook.events = body.events;
    if (body.active !== undefined) hook.active = body.active;
    if (body.config) hook.config = { ...hook.config, ...body.config };
    return send(res, 200, view(hook));
  }
  if (req.method === 'DELETE') { hooks = hooks.filter((h) => h !== hook); return send(res, 204); }
  return send(res, 404, { message: 'Not Found' });
}

createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString('utf8');
  const body = raw ? JSON.parse(raw) : {};
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const path = url.pathname;

  if (req.method === 'GET' && path === '/quicktunnel') return send(res, 200, { hostname: tunnelHost });
  if (req.method === 'POST' && path === '/__tunnel') { tunnelHost = String(body.hostname ?? ''); return send(res, 200, { hostname: tunnelHost }); }
  if (req.method === 'POST' && path === '/__reset') { hooks = []; return send(res, 200, { ok: true }); }
  if (req.method === 'POST' && path === '/__deliver') {
    const owner = body.repo.split('/')[0];
    const targets = hooks.filter((h) => (h.repo === body.repo || h.repo === `org:${owner}`) && h.active);
    for (const h of targets) await deliver(h, body.event, { ...body.payload, repository: REPOS[body.repo], ...(ORGS[owner] ? { organization: ORGS[owner] } : {}) });
    return send(res, 200, { delivered: targets.length, responses: targets.map((h) => h.last_response) });
  }

  const token = (req.headers.authorization ?? '').replace(/^Bearer /, '');
  if (token !== ADMIN && token !== READONLY) return send(res, 401, { message: 'Bad credentials' });
  const u = path.match(/^\/users\/([^/]+)(\/repos)?$/);
  if (u) {
    const user = USERS[u[1].toLowerCase()];
    if (!user) return send(res, 404, { message: 'Not Found' });
    return send(res, 200, u[2] ? reposOf(user.login).map((r) => repoView(r, token)) : user);
  }
  const o = path.match(/^\/orgs\/([^/]+)(\/repos|\/hooks(?:\/(\d+)(\/pings)?)?)?$/);
  if (o) {
    const org = ORGS[o[1].toLowerCase()];
    if (!org) return send(res, 404, { message: 'Not Found' });
    if (!o[2]) return send(res, 200, org);
    if (org.login === 'secure' && o[2] !== '/repos') {
      res.writeHead(403, { 'content-type': 'application/json', 'x-github-sso': `required; url=https://github.com/orgs/secure/sso?authorization_request=FAKE${token.length}` });
      return res.end(JSON.stringify({ message: 'Resource protected by organization SAML enforcement. You must grant your Personal Access token access to this organization.' }));
    }
    if (o[2] === '/repos') return send(res, 200, reposOf(org.login).map((r) => repoView(r, token)));
    // GitHub answers 404 when the token can't see an organization's webhooks.
    if (token !== ADMIN) return send(res, 404, { message: 'Not Found' });
    return hookRoutes(req, res, `org:${org.login}`, o[3] ? Number(o[3]) : null, !!o[4], body);
  }
  // Past work, for bringing it in: acme/shop has a merged pull request, a branch and commits naming Jira keys.
  const past = path.match(/^\/repos\/([^/]+\/[^/]+)\/(pulls|branches|commits)$/);
  if (past) {
    const repo = REPOS[past[1].toLowerCase()];
    if (!repo) return send(res, 404, { message: 'Not Found' });
    const page = Number(url.searchParams.get('page') ?? 1);
    return send(res, 200, page > 1 ? [] : (HISTORY[repo.full_name]?.[past[2]] ?? []));
  }
  const m = path.match(/^\/repos\/([^/]+\/[^/]+)(\/hooks(?:\/(\d+)(\/pings)?)?)?$/);
  if (!m) return send(res, 404, { message: 'Not Found' });
  const repo = REPOS[m[1].toLowerCase()];
  if (!repo) return send(res, 404, { message: 'Not Found' });
  if (!m[2]) return send(res, 200, repo);
  if (token !== ADMIN && repo.full_name !== 'acme/api') return send(res, 403, { message: 'Resource not accessible by personal access token' });

  return hookRoutes(req, res, repo.full_name, m[3] ? Number(m[3]) : null, !!m[4], body);
}).listen(PORT, () => console.log(`fake GitHub on :${PORT}`));
