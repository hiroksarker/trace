import 'reflect-metadata';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, test } from 'node:test';
import type { ExecutionContext } from '@nestjs/common';
import { loadFeatures } from '../core/engine.js';
import { BrowserController } from '../browser/browser.controller.js';
import { FeatureGuard } from '../core/feature.guard.js';
import { openUntil, planOf, readLicence, signingKeys } from '../core/licence.js';
import type { DbService } from '../db/db.service.js';

const WS = '11111111-2222-4333-8444-555555555555';
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const publicText = publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
const keys = [publicKey];
const script = join(process.cwd(), '..', '..', 'scripts', 'licence.mjs');
const DAY = 86_400_000;

/** A key made the way the seller makes one. */
function issue(until: string, workspace = WS) {
  const dir = mkdtempSync(join(tmpdir(), 'trace-licence-'));
  try {
    const file = join(dir, 'key.pem');
    writeFileSync(file, privateKey.export({ format: 'pem', type: 'pkcs8' }));
    return execFileSync('node', [script, 'issue', workspace, 'Acme Ltd', until], { env: { ...process.env, TRACE_LICENCE_KEY: file }, encoding: 'utf8' }).trim();
  } finally {
    rmSync(dir, { recursive: true });
  }
}

afterEach(() => delete process.env.TRACE_LICENCE_PUBLIC_KEY);

test('a key opens its own workspace until the end of its last day', () => {
  const key = issue('2030-01-31');
  const at = (time: string) => () => readLicence(key, WS, new Date(time), keys);
  assert.deepEqual(at('2030-01-31T20:00:00Z')(), { workspace: WS, holder: 'Acme Ltd', until: '2030-01-31T23:59:59.999Z' });
  assert.throws(at('2030-02-01T00:00:00Z'), /ended on 2030-01-31/);
  // Mail programs break long lines.
  assert.equal(readLicence(`${key.slice(0, 40)}\n ${key.slice(40)}`, WS, new Date('2029-01-01'), keys).holder, 'Acme Ltd');
  assert.throws(() => readLicence(key, WS.replace('1', '2'), new Date('2029-01-01'), keys), /another workspace/);
});

test('a key that was changed, or signed by someone else, opens nothing', () => {
  const [kind, body, signature] = issue('2030-01-31').split('.');
  const longer = Buffer.from(Buffer.from(body!, 'base64url').toString().replace('2030', '2090')).toString('base64url');
  const now = new Date('2029-01-01');
  assert.throws(() => readLicence(`${kind}.${longer}.${signature}`, WS, now, keys), /was changed/);
  assert.throws(() => readLicence(`${kind}.${body}.${signature}`, WS, now, [generateKeyPairSync('ed25519').publicKey]), /was changed/);
  for (const text of ['', 'hello', `${kind}.${body}`, `other.${body}.${signature}`]) assert.throws(() => readLicence(text, WS, now, keys), /not a Trace licence key/);
});

test('paid features last as long as the later of the free month and the licence', () => {
  const [early, late] = [new Date(1), new Date(2)];
  assert.equal(openUntil(early, null), early);
  assert.equal(openUntil(late, early), late);
  assert.equal(openUntil(early, late), late);
  assert.equal(openUntil(null, null), null);
});

test('a key signed in a Mac’s Secure Enclave opens too, and a server can trust an old and a new signing key', () => {
  const mac = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const body = Buffer.from(JSON.stringify({ workspace: WS, holder: 'Acme Ltd', until: '2030-01-31T23:59:59.999Z' })).toString('base64url');
  const key = `trace1.${body}.${sign('sha256', Buffer.from(body), { key: mac.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
  const both = signingKeys(`${publicText}, ${mac.publicKey.export({ format: 'der', type: 'spki' }).toString('base64')}`);
  const now = new Date('2029-01-01');
  assert.equal(readLicence(key, WS, now, both).holder, 'Acme Ltd');
  assert.equal(readLicence(issue('2030-01-31'), WS, now, both).holder, 'Acme Ltd');
  assert.throws(() => readLicence(key, WS, now, keys), /was changed/);
});

test('a signing key with a slip in it stops the server, not the lock', () => {
  for (const wrong of ['hello', publicText.slice(0, -8), ',', generateKeyPairSync('ec', { namedCurve: 'secp384r1' }).publicKey.export({ format: 'der', type: 'spki' }).toString('base64')]) {
    assert.throws(() => signingKeys(wrong), /TRACE_LICENCE_PUBLIC_KEY/);
  }
});

/** A workspace with these dates. `licence_until` is only a date someone wrote; `licence` is the key. */
const workspace = (trial: Date | null, licence: string | null, licence_until: Date | null = null) => {
  const row = { trial_ends_at: trial, licence, licence_until };
  return {
    query: async (sql: string) => {
      if (sql.includes('workspace_features')) return { rows: [] };
      if (sql.startsWith('UPDATE')) row.trial_ends_at ??= new Date(Date.now() + 30 * DAY);
      return { rows: [{ ...row }] };
    },
  } as unknown as DbService;
};

/** Calls the guard for a route, or for any of a feature's. Says how it refuses, or true. */
async function open(id: string, trial: Date | null, licence: string | null, handler: (...args: never[]) => unknown = () => undefined) {
  const feature = (await loadFeatures()).find((f) => f.id === id)!;
  const context = {
    getClass: () => feature.controllers![0], getHandler: () => handler,
    switchToHttp: () => ({ getRequest: () => ({ auth: { membership: { workspaceId: WS } } }) }),
  } as unknown as ExecutionContext;
  return new FeatureGuard(workspace(trial, licence)).canActivate(context).catch((e: Error) => e.message);
}
const past = () => new Date(Date.now() - DAY);
const future = () => new Date(Date.now() + DAY);

test('on a hosted Trace a paid feature refuses once the month and the licence have ended', async () => {
  process.env.TRACE_LICENCE_PUBLIC_KEY = publicText;
  const [good, ended] = [issue('2090-01-31'), issue('2020-01-31')];
  for (const id of ['test-automation', 'ai-quality', 'plan', 'sprint-reports']) {
    assert.equal(await open(id, null, null), true, `${id}: the month starts when it is first asked for`);
    assert.equal(await open(id, future(), null), true, id);
    assert.equal(await open(id, past(), good), true, id);
    assert.match(String(await open(id, past(), null)), /paid feature and this workspace's free month or licence has ended/, id);
    assert.match(String(await open(id, past(), ended)), /paid feature/, id);
  }
  for (const id of ['projects', 'work-items', 'testing', 'docs', 'boards']) assert.equal(await open(id, past(), null), true, `${id} is free`);
});

test('a Trace someone hosts themselves locks nothing, whatever dates it has', async () => {
  for (const id of ['test-automation', 'ai-quality', 'plan', 'sprint-reports']) assert.equal(await open(id, past(), null), true, id);
});

test('a date written into the database opens nothing without a signed key', async () => {
  process.env.TRACE_LICENCE_PUBLIC_KEY = publicText;
  assert.equal((await planOf(workspace(past(), null, future()), WS)).open, false);
  assert.equal((await planOf(workspace(past(), 'trace1.made.up', future()), WS)).open, false);
  // Another workspace's row, copied over.
  assert.equal((await planOf(workspace(past(), issue('2090-01-31', WS.replace('1', '2'))), WS)).open, false);
  assert.equal((await planOf(workspace(past(), issue('2090-01-31')), WS)).open, true);
});

test('routes of a free feature that only serve paid pages lock with them', async () => {
  process.env.TRACE_LICENCE_PUBLIC_KEY = publicText;
  const c = BrowserController.prototype;
  for (const route of [c.listPictures, c.picture, c.pictureFile, c.approvePicture, c.pictureIsBug, c.removePicture, c.addEnvironment, c.changeEnvironment, c.deleteEnvironment]) {
    assert.match(String(await open('browser', past(), null, route)), /Test automation is a paid feature/, route.name);
    assert.equal(await open('browser', future(), null, route), true, route.name);
  }
  // Running a test case in a browser, and the runner's own routes, belong to test runs, which are free.
  for (const route of [c.environments, c.claim]) assert.equal(await open('browser', past(), null, route), true, route.name);
});

test('when the Mac is gone, the backup key and its recovery code still make licences', () => {
  const dir = mkdtempSync(join(tmpdir(), 'trace-licence-'));
  try {
    // A stand-in for the Mac: `swift` hands out a key that is never asked to sign.
    const mac = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
    writeFileSync(join(dir, 'swift'), `#!/bin/sh\necho handle\necho ${mac}\n`, { mode: 0o755 });
    writeFileSync(join(dir, 'mac.cjs'), "Object.defineProperty(process, 'platform', { value: 'darwin' })");
    const env = { ...process.env, PATH: `${dir}:${process.env.PATH}` };
    const said = execFileSync('node', ['-r', join(dir, 'mac.cjs'), script, 'keygen'], { env: { ...env, TRACE_LICENCE_KEY: join(dir, 'licence-key') }, encoding: 'utf8' });
    const code = /(?:[A-Z0-9]{4}-){7}[A-Z0-9]{4}/.exec(said)![0];
    const trusted = signingKeys(/TRACE_LICENCE_PUBLIC_KEY=(.+)/.exec(said)![1]!);
    assert.equal(trusted.length, 2);
    const recover = (input: string) =>
      execFileSync('node', [script, 'issue', WS, 'Acme Ltd', '2030-01-31'], { env: { ...env, TRACE_LICENCE_KEY: join(dir, 'licence-backup-key') }, input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
    assert.equal(readLicence(recover(`${code.toLowerCase()}\n`), WS, new Date('2029-01-01'), trusted).holder, 'Acme Ltd');
    assert.throws(() => recover(`${code.slice(0, -1)}${code.endsWith('A') ? 'B' : 'A'}\n`), /not the recovery code/);
  } finally {
    rmSync(dir, { recursive: true });
  }
});
