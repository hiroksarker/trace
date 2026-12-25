import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { HOOK_EVENTS, healthOf, isTunnelUrl, movedToTunnel, parseRepo, parseTarget, reachableFromGithub, readTunnel, ssoUrlOf, webhookUrl } from './repos.js';

test('repository names come from whatever people paste', () => {
  for (const s of ['acme/shop', ' acme/shop ', 'https://github.com/acme/shop', 'https://github.com/acme/shop.git',
    'git@github.com:acme/shop.git', 'https://github.com/acme/shop/pull/12', 'ssh://git@github.com/acme/shop.git']) {
    assert.equal(parseRepo(s), 'acme/shop', s);
  }
  assert.equal(parseRepo('acme/my.repo-2'), 'acme/my.repo-2');
  for (const s of ['acme', '', '/shop', 'acme/..', 'acme/sh op', 'https://github.com/acme']) assert.equal(parseRepo(s), null, s);
});

test('the webhook address and whether GitHub can reach it', () => {
  assert.equal(webhookUrl('https://trace.acme.com/', 'w1'), 'https://trace.acme.com/v1/hooks/github/w1');
  assert.equal(reachableFromGithub('https://trace.acme.com/v1/hooks/github/w1'), true);
  for (const u of ['http://localhost:8080/x', 'http://127.0.0.1/x', 'http://10.0.0.4/x', 'http://192.168.1.9/x', 'http://172.20.0.1/x', 'http://box.local/x', 'nope']) {
    assert.equal(reachableFromGithub(u), false, u);
  }
});

test('health reads GitHub last delivery and what Trace received', () => {
  const events = [...HOOK_EVENTS];
  assert.equal(healthOf('missing', null).health, 'missing');
  assert.equal(healthOf('token', null).health, 'token');
  assert.equal(healthOf({ active: true, events, last_response: { code: null, status: 'unused' } }, null).health, 'waiting');
  assert.equal(healthOf({ active: true, events, last_response: { code: 200, status: 'active' } }, null).health, 'healthy');
  assert.equal(healthOf({ active: true, events, last_response: { code: null, status: 'unused' } }, new Date()).health, 'healthy');
  const bad = healthOf({ active: true, events, last_response: { code: 401, status: 'active' } }, null);
  assert.deepEqual([bad.health, /secret/.test(bad.detail ?? '')], ['failing', true]);
  const down = healthOf({ active: true, events, last_response: { code: null, status: 'failed', message: 'failed to connect to host' } }, null);
  assert.deepEqual([down.health, /failed to connect/.test(down.detail ?? '')], ['failing', true]);
  assert.equal(healthOf({ active: false, events }, new Date()).health, 'failing');
  const few = healthOf({ active: true, events: ['push'], last_response: { code: 200 } }, new Date());
  assert.deepEqual([few.health, /pull_request/.test(few.detail ?? '')], ['failing', true]);
  assert.equal(healthOf({ active: true, events: ['*'], last_response: { code: 200 } }, null).health, 'healthy');
});

test('organizations are told apart from repositories', () => {
  for (const s of ['https://github.com/orgs/Globex', 'https://github.com/orgs/Globex/repositories', 'https://github.com/Globex', 'Globex', 'https://github.com/Globex/']) {
    assert.deepEqual(parseTarget(s), { kind: 'org', name: 'Globex' }, s);
  }
  assert.deepEqual(parseTarget('Globex/core'), { kind: 'repo', name: 'Globex/core' });
  assert.equal(parseRepo('https://github.com/orgs/Globex'), null);
  assert.equal(parseTarget('https://github.com/orgs/'), null);
});

test("Trace's tunnel: its address, and moving webhooks when it changes", async () => {
  assert.deepEqual(await readTunnel(''), { state: 'off' });
  assert.deepEqual(await readTunnel('http://127.0.0.1:9'), { state: 'starting' }); // started, not listening yet
  assert.deepEqual(await readTunnel('http://no-such-tunnel.invalid:2000'), { state: 'off' });
  let hostname = '';
  let problem: string | null = null;
  const server = createServer((_req, res) => {
    if (problem !== null) return void res.writeHead(404, problem ? { 'x-trace-problem': problem } : {}).end();
    res.end(JSON.stringify({ hostname }));
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const metrics = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    assert.deepEqual(await readTunnel(metrics), { state: 'starting' }); // cloudflared has no address yet
    hostname = 'calm-fox-12.trycloudflare.com';
    assert.deepEqual(await readTunnel(metrics), { state: 'ready', url: 'https://calm-fox-12.trycloudflare.com' });
    problem = ''; // the Mac app, with the tunnel off
    assert.deepEqual(await readTunnel(metrics), { state: 'off' });
    problem = 'no internet';
    assert.deepEqual(await readTunnel(metrics), { state: 'off', problem: 'no internet' });
  } finally {
    server.close();
  }
  assert.equal(isTunnelUrl('https://calm-fox-12.trycloudflare.com/v1/hooks/github/w'), true);
  assert.equal(isTunnelUrl('https://trace.example.com/v1/hooks/github/w'), false);
  assert.equal(
    movedToTunnel('https://old-name.trycloudflare.com/v1/hooks/github/w1', 'https://new-name.trycloudflare.com/'),
    'https://new-name.trycloudflare.com/v1/hooks/github/w1',
  );
});

test("an SSO organization's authorize link is read from GitHub's header", () => {
  assert.equal(
    ssoUrlOf('required; url=https://github.com/orgs/acme/sso?authorization_request=AbC123'),
    'https://github.com/orgs/acme/sso?authorization_request=AbC123',
  );
  assert.equal(ssoUrlOf('partial-results; organizations=21955855,20582480'), null);
  assert.equal(ssoUrlOf('required; url=javascript:alert(1)'), null);
  assert.equal(ssoUrlOf(null), null);
});
