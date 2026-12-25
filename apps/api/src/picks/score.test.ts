import assert from 'node:assert/strict';
import { test } from 'node:test';
import { filesFromPush } from '../github/github.js';
import { rankTests, sameFile, testFile, words, type Candidate, type Evidence } from './score.js';

const none = (): Evidence => ({ coChanged: new Map(), failedAfter: new Map(), recentlyFailing: new Set() });

const cases: Candidate[] = [
  { id: 'c1', ref: 'WEB-TC-1', title: 'Pay with a valid card', automationKey: 'checkout.spec.ts > pays by card', stories: [{ ref: 'WEB-1', title: 'Pay by card' }] },
  { id: 'c2', ref: 'WEB-TC-2', title: 'Expired card is rejected', automationKey: 'checkout.spec.ts > rejects expired card', stories: [{ ref: 'WEB-1', title: 'Pay by card' }] },
  { id: 'c3', ref: 'WEB-TC-3', title: 'Confirmation email is sent', automationKey: 'email.spec.ts > sends confirmation', stories: [] },
  { id: 'c4', ref: 'WEB-TC-4', title: 'Discount code applies', automationKey: null, stories: [{ ref: 'WEB-4', title: 'Discount codes' }] },
];

test('words splits paths and titles and drops noise', () => {
  assert.deepEqual([...words('apps/web/src/checkout/CardForm.tsx')], ['checkout', 'card', 'form']);
  assert.deepEqual([...words('Payments are sent')], ['payment', 'are', 'sent']);
  assert.equal(testFile('checkout.spec.ts > pays by card'), 'checkout.spec.ts');
  assert.equal(testFile('pays by card'), null);
  assert.ok(sameFile('e2e/checkout.spec.ts', 'checkout.spec.ts'));
  assert.ok(!sameFile('e2e/mycheckout.spec.ts', 'checkout.spec.ts'));
});

test('a changed test file picks its tests first', () => {
  const { picks, unmatchedFiles } = rankTests(['e2e/checkout.spec.ts', 'README.md'], cases, none(), 50);
  assert.deepEqual(picks.map((p) => p.ref), ['WEB-TC-1', 'WEB-TC-2']);
  assert.match(picks[0].reasons[0], /test file e2e\/checkout\.spec\.ts changed/);
  assert.deepEqual(unmatchedFiles, ['README.md']);
});

test('shared words pick a test with a reason', () => {
  const { picks } = rankTests(['src/discount/codes.ts'], cases, none(), 50);
  assert.equal(picks[0].ref, 'WEB-TC-4');
  assert.match(picks[0].reasons[0], /"discount"/);
});

test('history outranks name matches, and is capped', () => {
  const ev = none();
  ev.coChanged.set('c3', [{ file: 'src/mailer.ts', story: 'WEB-9', commits: 10 }]);
  ev.failedAfter.set('c2', [{ file: 'src/mailer.ts', failures: 1 }]);
  ev.recentlyFailing.add('c2');
  const { picks } = rankTests(['src/mailer.ts', 'src/card.ts'], cases, ev, 50);
  const byRef = Object.fromEntries(picks.map((p) => [p.ref, p]));
  assert.equal(byRef['WEB-TC-3'].score, 75, 'co-change is capped at 75');
  assert.match(byRef['WEB-TC-3'].reasons[0], /src\/mailer\.ts changed with WEB-9 in 10 past commits/);
  assert.equal(byRef['WEB-TC-2'].score, 30 + 12 + 8);
  assert.ok(byRef['WEB-TC-2'].reasons.includes('failed in one of the last 3 runs'));
  assert.equal(picks[0].ref, 'WEB-TC-3');
});

test('recent failures alone do not pick a test', () => {
  const ev = none();
  ev.recentlyFailing.add('c3');
  assert.equal(rankTests(['docs/intro.md'], cases, ev, 50).picks.length, 0);
});

test('push payloads give each commit its files', () => {
  const out = filesFromPush({
    commits: [
      { id: 'abc', added: ['a.ts'], modified: ['b.ts'], removed: ['c.ts'] },
      { id: 'def', added: [], modified: [], removed: [] },
    ],
  });
  assert.deepEqual(out, [{ sha: 'abc', files: ['a.ts', 'b.ts', 'c.ts'] }]);
  assert.deepEqual(filesFromPush({}), []);
});
