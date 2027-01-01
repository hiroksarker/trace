import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blockedReason, installReachabilityGuard, internalHost, privateAddress, type Resolve, type RouteLike } from './reachable.js';

/** A fake Playwright context that captures its route handler, with a route double to drive it. */
function fakeContext() {
  let handler: ((route: RouteLike) => unknown) | null = null;
  return {
    installed: () => handler !== null,
    route: (_url: string, h: (route: RouteLike) => unknown) => void (handler = h),
    async hit(url: string): Promise<'abort' | 'continue'> {
      let result: 'abort' | 'continue' = 'continue';
      const route: RouteLike = {
        request: () => ({ url: () => url }),
        abort: () => void (result = 'abort'),
        continue: () => void (result = 'continue'),
      };
      await handler!(route);
      return result;
    },
  };
}

test('privateAddress knows the machine itself and private ranges', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1']) {
    assert.equal(privateAddress(ip), true, ip);
  }
  for (const ip of ['93.184.216.34', '8.8.8.8', '172.15.0.1', '172.32.0.1', '2606:2800:220:1::']) {
    assert.equal(privateAddress(ip), false, ip);
  }
});

const never: Resolve = async () => assert.fail('should not resolve a literal or local name');

test('internalHost flags localhost and private literals without a lookup', async () => {
  assert.equal(await internalHost('localhost', never), true);
  assert.equal(await internalHost('app.localhost', never), true);
  assert.equal(await internalHost('127.0.0.1', never), true);
  assert.equal(await internalHost('169.254.169.254', never), true);
  assert.equal(await internalHost('[::1]', never), true);
});

test('internalHost resolves a name and blocks it when any address is private', async () => {
  const toPrivate: Resolve = async () => ['93.184.216.34', '10.0.0.5'];
  const toPublic: Resolve = async () => ['93.184.216.34'];
  const unknown: Resolve = async () => [];
  assert.equal(await internalHost('sneaky.example', toPrivate), true);
  assert.equal(await internalHost('www.example.com', toPublic), false);
  assert.equal(await internalHost('does-not-resolve.example', unknown), false);
});

test('a run of a public site cannot reach an internal address', async () => {
  const toPublic: Resolve = async () => ['8.8.8.8'];
  const reason = await blockedReason(new URL('http://169.254.169.254/latest/meta-data/'), 'https://shop.example.com', toPublic);
  assert.match(String(reason), /private or internal/);
});

test('a run of a public site can reach another public site', async () => {
  const toPublic: Resolve = async () => ['8.8.8.8'];
  assert.equal(await blockedReason(new URL('https://pay.example.net/checkout'), 'https://shop.example.com', toPublic), null);
});

test('a run of a local site may reach internal addresses (dev testing)', async () => {
  assert.equal(await blockedReason(new URL('http://127.0.0.1:3000/admin'), 'http://localhost:8080', never), null);
  assert.equal(await blockedReason(new URL('http://169.254.169.254/'), 'http://localhost:8080', never), null);
});

test('the context guard aborts internal requests and passes public ones, for a public run', async () => {
  const toPublic: Resolve = async () => ['8.8.8.8'];
  const ctx = fakeContext();
  await installReachabilityGuard(ctx, 'https://shop.example.com', toPublic);
  assert.equal(ctx.installed(), true);
  assert.equal(await ctx.hit('http://169.254.169.254/latest/meta-data/'), 'abort');
  assert.equal(await ctx.hit('http://127.0.0.1:9000/'), 'abort');
  assert.equal(await ctx.hit('https://pay.example.net/checkout'), 'continue');
  assert.equal(await ctx.hit('data:text/html,hi'), 'continue');
});

test('the context guard installs nothing for a local or internal run', async () => {
  const ctx = fakeContext();
  await installReachabilityGuard(ctx, 'http://localhost:8080', never);
  assert.equal(ctx.installed(), false);
});
