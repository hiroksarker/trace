import assert from 'node:assert/strict';
import { test } from 'node:test';
import { choose, nameAgain, type Ran } from './rerun.js';

const ran = (n: number, status: string, more: Partial<Ran> = {}): Ran => ({ ref: `WEB-TC-${n}`, status, deleted: false, waitingIn: null, ...more });

test('only the failed tests run again unless others are named', () => {
  const all = [ran(1, 'passed'), ran(2, 'failed'), ran(3, 'blocked'), ran(4, 'failed')];
  assert.deepEqual(choose(all), { refs: ['WEB-TC-2', 'WEB-TC-4'] });
  assert.deepEqual(choose(all, ['web-tc-4', 'WEB-TC-4']), { refs: ['WEB-TC-4'] });
  assert.deepEqual(choose(all, ['WEB-TC-3']), { refs: ['WEB-TC-3'] });
});

test('a test that waits or runs again already is never started twice', () => {
  const all = [ran(1, 'failed', { waitingIn: 'WEB-RUN-9' }), ran(2, 'failed')];
  assert.deepEqual(choose(all), { refs: ['WEB-TC-2'] });
  assert.match((choose(all, ['WEB-TC-1']) as { error: string }).error, /already running again in WEB-RUN-9/);
  assert.match((choose([all[0]]) as { error: string }).error, /already running again in WEB-RUN-9/);
});

test('says why nothing can run', () => {
  const error = (r: Ran[], asked?: string[]) => (choose(r, asked) as { error: string }).error;
  assert.match(error([ran(1, 'passed')]), /no test in this run failed/);
  assert.match(error([ran(1, 'failed')], ['WEB-TC-7']), /not in this run/);
  assert.match(error([ran(1, 'untested')], ['WEB-TC-1']), /not finished/);
  assert.match(error([ran(1, 'failed', { deleted: true })], ['WEB-TC-1']), /deleted/);
});

test('the name says it once', () => {
  assert.equal(nameAgain('Smoke'), 'Smoke (rerun)');
  assert.equal(nameAgain('Smoke (rerun)'), 'Smoke (rerun)');
});
