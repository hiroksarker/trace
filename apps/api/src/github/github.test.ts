import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { test } from 'node:test';
import { commitsFromPush, findRefs, linksFromEvent, linksFromHistory, runFromEvent, verifySignature } from './github.js';

test('signature check accepts GitHub HMAC and rejects anything else', () => {
  const body = Buffer.from('{"zen":"Keep it logically awesome."}');
  const sig = `sha256=${createHmac('sha256', 's3cret').update(body).digest('hex')}`;
  assert.equal(verifySignature('s3cret', body, sig), true);
  assert.equal(verifySignature('other', body, sig), false);
  assert.equal(verifySignature('s3cret', Buffer.from('{}'), sig), false);
  assert.equal(verifySignature('s3cret', body, undefined), false);
  assert.equal(verifySignature('s3cret', body, 'sha1=abc'), false);
});

test('refs are found in titles, branches and messages', () => {
  assert.deepEqual(findRefs('WEB-12: fix checkout', 'feature/web-7-cards', 'Closes SHOP-003 and WEB-12'), ['WEB-12', 'WEB-7', 'SHOP-3']);
  assert.deepEqual(findRefs('no refs here', null, undefined), []);
  assert.deepEqual(findRefs('ABCDEFGHIJK-1 is too long a key'), []);
});

test('pull request and push payloads become links', () => {
  const pr = linksFromEvent('pull_request', {
    action: 'closed',
    repository: { full_name: 'acme/shop' },
    pull_request: { number: 42, title: 'WEB-12 Pay by card', html_url: 'https://github.com/acme/shop/pull/42',
      state: 'closed', merged: true, head: { ref: 'web-12-card' }, body: 'Also WEB-13', user: { login: 'ann' } },
  });
  assert.deepEqual(pr.map((l) => [l.ref, l.kind, l.state, l.externalId]), [
    ['WEB-12', 'pull_request', 'merged', 'acme/shop#42'],
    ['WEB-13', 'pull_request', 'merged', 'acme/shop#42'],
    ['WEB-12', 'branch', 'open', 'acme/shop:web-12-card'],
  ]);
  const push = linksFromEvent('push', {
    repository: { full_name: 'acme/shop' },
    commits: [{ id: 'abc123', url: 'https://github.com/acme/shop/commit/abc123', message: 'WEB-12 handle declines\n\nmore', author: { username: 'ann' } }],
  });
  assert.deepEqual(push.map((l) => [l.ref, l.kind, l.title, l.author]), [['WEB-12', 'commit', 'WEB-12 handle declines', 'ann']]);
  assert.deepEqual(linksFromEvent('issues', { issue: {} }), []);
});

test('every pushed commit is kept with its branch and files', () => {
  const commits = commitsFromPush({
    ref: 'refs/heads/feature/shop-3-codes',
    repository: { full_name: 'acme/shop' },
    commits: [
      { id: 'ABC123', message: 'fix rounding', url: 'https://github.com/acme/shop/commit/abc123', author: { name: 'Ann' }, added: ['a.ts'], modified: ['b.ts'], removed: [] },
      { message: 'no id' },
    ],
  });
  assert.deepEqual(commits, [
    { sha: 'abc123', message: 'fix rounding', url: 'https://github.com/acme/shop/commit/abc123', author: 'Ann', repo: 'acme/shop', branch: 'feature/shop-3-codes', files: ['a.ts', 'b.ts'] },
  ]);
  assert.deepEqual(commitsFromPush({ ref: 'refs/tags/v1', commits: [] }), []);
});

test('branches link from pushes, branch creation, deletion and pull request heads', () => {
  const repository = { full_name: 'acme/shop', html_url: 'https://github.com/acme/shop' };
  const push = linksFromEvent('push', { ref: 'refs/heads/feature/WEB-12-card', repository, sender: { login: 'ann' }, commits: [] });
  assert.deepEqual(push.map((l) => [l.ref, l.kind, l.state, l.externalId, l.url]), [
    ['WEB-12', 'branch', 'open', 'acme/shop:feature/WEB-12-card', 'https://github.com/acme/shop/tree/feature/WEB-12-card'],
  ]);
  const created = linksFromEvent('create', { ref: 'web-7-login', ref_type: 'branch', repository, sender: { login: 'bo' } });
  assert.deepEqual(created.map((l) => [l.ref, l.kind, l.state, l.author]), [['WEB-7', 'branch', 'open', 'bo']]);
  assert.equal(linksFromEvent('create', { ref: 'v1.0-WEB-7', ref_type: 'tag', repository }).length, 0);
  const deleted = linksFromEvent('delete', { ref: 'web-7-login', ref_type: 'branch', repository });
  assert.deepEqual(deleted.map((l) => l.state), ['deleted']);
  assert.equal(linksFromEvent('push', { ref: 'refs/heads/main', repository, commits: [] }).length, 0);

  const pr = linksFromEvent('pull_request', {
    repository,
    pull_request: { number: 3, title: 'Login page', html_url: 'u', state: 'open', head: { ref: 'web-7-login', repo: { full_name: 'acme/shop' } } },
  });
  assert.deepEqual(pr.map((l) => [l.kind, l.ref]), [['pull_request', 'WEB-7'], ['branch', 'WEB-7']]);
  const fork = linksFromEvent('pull_request', {
    repository,
    pull_request: { number: 4, title: 'x', html_url: 'u', state: 'open', head: { ref: 'web-7-login', repo: { full_name: 'bo/shop' } } },
  });
  assert.deepEqual(fork.map((l) => l.kind), ['pull_request']);
});

test('workflow runs become builds, one per workflow and branch', () => {
  const run = (status: string, conclusion: string | null) =>
    linksFromEvent('workflow_run', {
      repository: { full_name: 'acme/shop' },
      workflow_run: { name: 'CI', workflow_id: 9, run_number: 31, head_branch: 'web-12-card', head_sha: 'ABC',
        status, conclusion, html_url: 'https://github.com/acme/shop/actions/runs/1', actor: { login: 'ann' },
        head_commit: { message: 'Card form, WEB-13' } },
    });
  const passed = run('completed', 'success');
  assert.deepEqual(passed.map((l) => [l.ref, l.kind, l.state, l.externalId, l.title]), [
    ['WEB-12', 'build', 'passed', 'acme/shop:9:web-12-card', 'CI #31'],
    ['WEB-13', 'build', 'passed', 'acme/shop:9:web-12-card', 'CI #31'],
  ]);
  assert.equal(run('in_progress', null)[0].state, 'running');
  assert.equal(run('completed', 'failure')[0].state, 'failed');
  assert.equal(run('completed', 'timed_out')[0].state, 'failed');
  assert.equal(run('completed', 'cancelled')[0].state, 'cancelled');
  assert.equal(runFromEvent('workflow_run', { repository: { full_name: 'a/b' }, workflow_run: { head_sha: 'ABC' } })?.sha, 'abc');
});

test('deployment statuses become one deployment per environment', () => {
  const dep = (state: string) => runFromEvent('deployment_status', {
    repository: { full_name: 'acme/shop' },
    deployment: { sha: 'abc123', ref: 'web-12-card', environment: 'staging' },
    deployment_status: { state, environment: 'staging', environment_url: 'https://staging.acme.test' },
  });
  assert.deepEqual(
    [dep('success')?.link.kind, dep('success')?.link.state, dep('success')?.link.externalId, dep('success')?.link.url],
    ['deployment', 'deployed', 'acme/shop:staging', 'https://staging.acme.test'],
  );
  assert.equal(dep('in_progress')?.link.state, 'deploying');
  assert.equal(dep('error')?.link.state, 'failed');
  assert.equal(dep('success')?.sha, 'abc123');
  assert.deepEqual(linksFromEvent('deployment_status', {
    repository: { full_name: 'acme/shop' },
    deployment: { sha: 'abc123', ref: 'web-12-card' }, deployment_status: { state: 'success' },
  }).map((l) => [l.ref, l.title]), [['WEB-12', 'production']]);
});

test('past work read from GitHub links like the webhooks it missed', () => {
  const repository = { full_name: 'acme/shop', html_url: 'https://github.com/acme/shop' };
  const links = linksFromHistory(repository, {
    pulls: [{ number: 7, title: 'PE-4210 refunds', state: 'closed', merged_at: '2026-12-01T00:00:00Z', html_url: 'https://github.com/acme/shop/pull/7', user: { login: 'ann' }, head: { ref: 'feature/pe-4210-refunds', repo: { full_name: 'acme/shop' } } }],
    branches: [{ name: 'bugfix/PE-12-tax' }, { name: 'main' }],
    commits: [
      { sha: 'ABC123', commit: { message: 'PE-12 round tax\n\nmore' }, author: { login: 'bo' } },
      { sha: 'def456', commit: { message: 'Tidy' }, author: null },
    ],
  });
  assert.deepEqual(
    links.map((l) => `${l.kind} ${l.ref} ${l.state}`).sort(),
    ['branch PE-12 open', 'branch PE-4210 open', 'commit PE-12 pushed', 'pull_request PE-4210 merged'],
  );
  const commit = links.find((l) => l.kind === 'commit')!;
  assert.equal(commit.url, 'https://github.com/acme/shop/commit/ABC123');
  assert.equal(commit.title, 'PE-12 round tax');
  assert.equal(commit.author, 'bo');
});
