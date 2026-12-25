import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Request } from 'express';
import { namesProject } from './access.guard.js';
import { itemUpdateNeeds, NEEDS, needed, PROJECT_FROM, projectKeysOf } from './permissions.js';
import { loadFeatures } from '../core/engine.js';

const req = (method: string, body: unknown = {}) => ({ method, body }) as Request;

test('project keys come from :key and from item, case and run refs', () => {
  assert.deepEqual(projectKeysOf({ key: 'web' }), ['WEB']);
  assert.deepEqual(projectKeysOf({ ref: 'WEB-12' }), ['WEB']);
  assert.deepEqual(projectKeysOf({ ref: 'WEB-RUN-2', caseRef: 'API-TC-4' }), ['WEB', 'API']);
  // A plan ref must yield its project key too, so plans/:ref gets a project-permission check.
  assert.deepEqual(projectKeysOf({ ref: 'WEB-PLAN-3' }), ['WEB']);
  assert.deepEqual(projectKeysOf({ id: 'WEB-1' }), []);
  assert.deepEqual(projectKeysOf({ ref: 'not a ref' }), []);
});

test('reads need browse and writes need edit unless a route says otherwise', () => {
  assert.deepEqual(needed(undefined, req('GET')), ['browse']);
  assert.deepEqual(needed(undefined, req('POST')), ['edit_items']);
  assert.deepEqual(needed('administer', req('PUT')), ['administer']);
  assert.deepEqual(needed(['execute_tests', 'create_items'], req('POST')), ['execute_tests', 'create_items']);
});

test('moving an item needs transition; changing its fields needs edit', () => {
  assert.deepEqual(itemUpdateNeeds(req('PATCH', { state: 'Done' })), ['transition_items']);
  assert.deepEqual(itemUpdateNeeds(req('PATCH', { status: 'done' })), ['transition_items']);
  assert.deepEqual(itemUpdateNeeds(req('PATCH', { title: 'x' })), ['edit_items']);
  assert.deepEqual(itemUpdateNeeds(req('PATCH', { state: 'Done', assigneeId: null })), ['transition_items', 'edit_items']);
  assert.deepEqual(itemUpdateNeeds(req('PATCH', {})), ['edit_items']);
});

test('a query names a project in its project condition or by a ref, and not by chance', () => {
  const hidden = [{ key: 'PAY' }, { key: 'BUG' }];
  for (const q of ['project = PAY', 'type = bug AND project IN (WEB, pay)', 'project not in ("PAY")', 'epic = PAY-12', 'ref = PAY-TC-3']) {
    assert.equal(namesProject(q, hidden), true, q);
  }
  for (const q of ['project = PAYROLL', 'type = bug', 'text ~ "pay"', 'project = WEB AND label = pay', 'epic = REPAY-1', '', null]) {
    assert.equal(namesProject(q, hidden), false, String(q));
  }
  assert.equal(namesProject('project = PAY', []), false);
});

/** Every write inside a project names the permission it needs, so none falls back by accident. */
test('every project write route names its permission', async () => {
  const controllers = (await loadFeatures()).flatMap((f) => f.controllers ?? []);
  const missing: string[] = [];
  for (const c of controllers) {
    const base: string = Reflect.getMetadata('path', c) ?? '';
    for (const name of Object.getOwnPropertyNames(c.prototype)) {
      const fn = (c.prototype as unknown as Record<string, unknown>)[name] as object;
      const path: string | undefined = Reflect.getMetadata('path', fn);
      const method: number | undefined = Reflect.getMetadata('method', fn);
      if (path === undefined || method === undefined || method === 0 /* GET */) continue;
      const full = `${base}/${path}`;
      const scoped = /:(key|ref|caseRef|itemRef)\b/.test(full) || Reflect.getMetadata(PROJECT_FROM, fn);
      // Adding to a project's claim list and starting AI work stay at the default (edit) on purpose.
      const allowedDefault = ['addCriterion', 'claim', 'release'].includes(name);
      if (scoped && !Reflect.getMetadata(NEEDS, fn) && !allowedDefault) missing.push(`${c.name}.${name} ${full}`);
    }
  }
  assert.deepEqual(missing, []);
});
