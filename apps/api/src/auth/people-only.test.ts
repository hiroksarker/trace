import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { loadFeatures } from '../core/engine.js';
import { peopleOnlyKey } from './auth.guard.js';
import { PeopleOnlyGuard } from './people-only.guard.js';

const VERBS = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'];

/** Every route, with whether it is marked @PeopleOnly(). */
async function routes() {
  const reflector = new Reflector();
  const found: { name: string; path: string; peopleOnly: boolean; handler: () => unknown; controller: any }[] = [];
  for (const f of await loadFeatures()) {
    for (const c of f.controllers ?? []) {
      for (const name of Object.getOwnPropertyNames(c.prototype)) {
        if (name === 'constructor') continue;
        const fn = c.prototype[name];
        const path = typeof fn === 'function' ? Reflect.getMetadata('path', fn) : undefined;
        if (path === undefined) continue;
        const at = `/${Reflect.getMetadata('path', c)}/${path}`.replace(/\/+/g, '/').replace(/(.)\/$/, '$1');
        found.push({
          name: `${c.name}.${name}`, path: `${VERBS[Reflect.getMetadata('method', fn)]} ${at}`,
          peopleOnly: !!reflector.getAllAndOverride<boolean>(peopleOnlyKey, [fn, c]), handler: fn, controller: c,
        });
      }
    }
  }
  return found;
}

/**
 * The routes an agent token may never reach: changing members, roles, groups, sign-in rules, the
 * AI key, apps or automation, or taking a decision meant for a person. Agent tokens carry the full
 * role of whoever made them, so think hard before adding a route here or taking one away.
 */
test('every people-only route, and no others, refuses an agent token', async () => {
  const marked = (await routes()).filter((r) => r.peopleOnly).map((r) => r.path);
  assert.deepEqual(marked.sort(), [
    'DELETE /ai/settings',
    'DELETE /apps/installs/:id',
    'DELETE /automation/rules/:id',
    'DELETE /groups/:id',
    'DELETE /groups/:id/members/:userId',
    'DELETE /members/:id',
    'DELETE /members/:id/mfa',
    'DELETE /projects/:key',
    'PATCH /apps/installs/:id',
    'PATCH /automation/rules/:id',
    'PATCH /groups/:id',
    'PATCH /members/:id',
    'POST /ai/drafts/:id/accept',
    'POST /apps/deliveries/:id/retry',
    'POST /apps/installs',
    'POST /apps/installs/:id/test',
    'POST /automation/rules',
    'POST /automation/rules/:id/run',
    'POST /cases/:ref/approve',
    'POST /cases/:ref/reject',
    'POST /groups',
    'POST /members',
    'POST /members/:id/link',
    'POST /projects/:key/plan/drafts/:id/accept',
    'POST /projects/:key/plan/records/:id/decision',
    'PUT /ai/settings',
    'PUT /groups/:id/members/:userId',
    'PUT /projects/:key/case-rules',
    'PUT /server/share',
    'PUT /server/webhook-tunnel',
    'PUT /workspace/mfa',
    'PUT /workspace/sso',
  ].sort());
});

test('the guard refuses an agent, lets a person through, and ignores unmarked routes', async () => {
  const guard = new PeopleOnlyGuard(new Reflector());
  const all = await routes();
  const run = (path: string, kind: 'session' | 'personal' | 'agent') => {
    const r = all.find((x) => x.path === path);
    assert.ok(r, path);
    const http = { getRequest: () => ({ auth: { principal: { kind } } }) };
    try {
      return guard.canActivate({ getHandler: () => r!.handler, getClass: () => r!.controller, switchToHttp: () => http } as never);
    } catch (err) {
      assert.ok(err instanceof ForbiddenException);
      return false;
    }
  };
  // A people-only route: only a signed-in person or their own personal token.
  assert.equal(run('POST /members', 'agent'), false);
  assert.equal(run('POST /members', 'session'), true);
  assert.equal(run('POST /members', 'personal'), true);
  assert.equal(run('POST /cases/:ref/approve', 'agent'), false);
  assert.equal(run('PUT /ai/settings', 'agent'), false);
  // The everyday work an agent is meant to do stays open.
  assert.equal(run('POST /projects/:key/items', 'agent'), true);
  assert.equal(run('POST /projects/:key/cases', 'agent'), true);
});
