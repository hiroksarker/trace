import 'reflect-metadata';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, test } from 'node:test';
import type { ExecutionContext } from '@nestjs/common';
import { loadFeatures } from '../core/engine.js';
import { FeatureGuard } from '../core/feature.guard.js';
import { openUntil, readLicence } from '../core/licence.js';
import type { DbService } from '../db/db.service.js';

const WS = '11111111-2222-4333-8444-555555555555';
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const publicText = publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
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
  const at = (time: string) => () => readLicence(key, WS, new Date(time), publicText);
  assert.deepEqual(at('2030-01-31T20:00:00Z')(), { workspace: WS, holder: 'Acme Ltd', until: '2030-01-31T23:59:59.999Z' });
  assert.throws(at('2030-02-01T00:00:00Z'), /ended on 2030-01-31/);
  // Mail programs break long lines.
  assert.equal(readLicence(`${key.slice(0, 40)}\n ${key.slice(40)}`, WS, new Date('2029-01-01'), publicText).holder, 'Acme Ltd');
  assert.throws(() => readLicence(key, WS.replace('1', '2'), new Date('2029-01-01'), publicText), /another workspace/);
});

test('a key that was changed, or signed by someone else, opens nothing', () => {
  const [kind, body, signature] = issue('2030-01-31').split('.');
  const longer = Buffer.from(Buffer.from(body!, 'base64url').toString().replace('2030', '2090')).toString('base64url');
  const now = new Date('2029-01-01');
  assert.throws(() => readLicence(`${kind}.${longer}.${signature}`, WS, now, publicText), /was changed/);
  assert.throws(() => readLicence(`${kind}.${body}.${signature}`, WS, now, generateKeyPairSync('ed25519').publicKey), /was changed/);
  for (const text of ['', 'hello', `${kind}.${body}`, `other.${body}.${signature}`]) assert.throws(() => readLicence(text, WS, now, publicText), /not a Trace licence key/);
});

test('paid features last as long as the later of the free month and the licence', () => {
  const [early, late] = [new Date(1), new Date(2)];
  assert.equal(openUntil(early, null), early);
  assert.equal(openUntil(late, early), late);
  assert.equal(openUntil(early, late), late);
  assert.equal(openUntil(null, null), null);
});

/** Calls the guard for a feature's route, in a workspace with these dates. Says how it refuses, or true. */
async function open(id: string, trial: Date | null, licence: Date | null) {
  const feature = (await loadFeatures()).find((f) => f.id === id)!;
  const row = { trial_ends_at: trial, licence_until: licence };
  const db = {
    query: async (sql: string) => {
      if (sql.includes('workspace_features')) return { rows: [] };
      if (sql.startsWith('UPDATE')) row.trial_ends_at ??= new Date(Date.now() + 30 * DAY);
      return { rows: [{ ...row }] };
    },
  } as unknown as DbService;
  const context = {
    getClass: () => feature.controllers![0],
    switchToHttp: () => ({ getRequest: () => ({ auth: { membership: { workspaceId: WS } } }) }),
  } as unknown as ExecutionContext;
  return new FeatureGuard(db).canActivate(context).catch((e: Error) => e.message);
}
const past = () => new Date(Date.now() - DAY);
const future = () => new Date(Date.now() + DAY);

test('on a hosted Trace a paid feature refuses once the month and the licence have ended', async () => {
  process.env.TRACE_LICENCE_PUBLIC_KEY = publicText;
  for (const id of ['test-automation', 'ai-quality', 'plan', 'sprint-reports']) {
    assert.equal(await open(id, null, null), true, `${id}: the month starts when it is first asked for`);
    assert.equal(await open(id, future(), null), true, id);
    assert.equal(await open(id, past(), future()), true, id);
    assert.match(String(await open(id, past(), null)), /paid feature and this workspace's free month has ended/, id);
    assert.match(String(await open(id, past(), past())), /paid feature/, id);
  }
  for (const id of ['projects', 'work-items', 'testing', 'docs', 'boards']) assert.equal(await open(id, past(), null), true, `${id} is free`);
});

test('a Trace someone hosts themselves locks nothing, whatever dates it has', async () => {
  for (const id of ['test-automation', 'ai-quality', 'plan', 'sprint-reports']) assert.equal(await open(id, past(), past()), true, id);
});
