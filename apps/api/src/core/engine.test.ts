import 'reflect-metadata';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { test } from 'node:test';
import type { Type } from '@nestjs/common';
import { defineFeature } from './define.js';
import { featureOf, loadFeatures, problemsIn } from './engine.js';
import { isOn } from './feature.guard.js';

const features = await loadFeatures();
const src = join(process.cwd(), 'src');
const files = (readdirSync(src, { recursive: true }) as string[]).map((f) => f.replaceAll('\\', '/')).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));

test('mistakes in a feature are named when Trace starts', () => {
  class Shared {}
  const found = [
    { folder: 'a', feature: defineFeature({ id: 'a', providers: [Shared] }) },
    { folder: 'b', feature: defineFeature({ id: 'bee', providers: [Shared] }) },
    { folder: 'c', feature: undefined },
  ];
  const problems = problemsIn(found);
  assert.equal(problems.length, 3);
  assert.match(problems.join('\n'), /b\/feature\.ts has the id "bee"/);
  assert.match(problems.join('\n'), /Shared is in both a and b/);
  assert.match(problems.join('\n'), /c\/feature\.ts has no default export/);
});

test('a feature follows its own default until an admin chooses', () => {
  const optional = { name: 'A', about: '' };
  assert.equal(isOn(defineFeature({ id: 'a' }), false), true);
  assert.equal(isOn(defineFeature({ id: 'a', optional }), undefined), true);
  assert.equal(isOn(defineFeature({ id: 'a', optional }), false), false);
  assert.equal(isOn(defineFeature({ id: 'a', optional: { ...optional, startsOff: true } }), undefined), false);
  assert.equal(isOn(defineFeature({ id: 'a', optional: { ...optional, startsOff: true } }), true), true);
});

/** A controller left out of its feature.ts would have no routes, and nothing else would say so. */
test('every controller belongs to a feature', async () => {
  const lost: string[] = [];
  for (const file of files.filter((f) => f.endsWith('.controller.ts'))) {
    const exported = Object.values(await import(join(process.cwd(), 'dist', file.replace(/\.ts$/, '.js')))) as unknown[];
    for (const c of exported) {
      if (typeof c === 'function' && Reflect.getMetadata('__controller__', c) && !featureOf(c as Type)) lost.push(`${file}: ${c.name}`);
    }
  }
  assert.deepEqual(lost, []);
});

/** Express takes the first route that fits, so docs/:number before docs/home would hide docs/home. */
test('no route is hidden by one that comes before it', () => {
  const routes: { method: number; path: string[]; name: string }[] = [];
  for (const c of features.flatMap((f) => f.controllers ?? [])) {
    for (const name of Object.getOwnPropertyNames(c.prototype).filter((n) => n !== 'constructor')) {
      const fn = c.prototype[name];
      const path = typeof fn === 'function' ? Reflect.getMetadata('path', fn) : undefined;
      if (path === undefined) continue;
      routes.push({ method: Reflect.getMetadata('method', fn), path: `${Reflect.getMetadata('path', c)}/${path}`.split('/').filter(Boolean), name: `${c.name}.${name}` });
    }
  }
  assert.ok(routes.length > 300);
  const hides = (a: string[], b: string[]) => a.length === b.length && a.every((s, i) => s.startsWith(':') || s === b[i]);
  const hidden = routes.flatMap((r, i) => {
    const by = routes.findIndex((o) => o.method === r.method && hides(o.path, r.path));
    return by < i ? [`${r.name} (/${r.path.join('/')}) by ${routes[by]!.name}`] : [];
  });
  assert.deepEqual(hidden, []);
});

/**
 * What keeps a change small: who may lean on whom. The foundation knows no feature, and nothing leans on a
 * feature that can be switched off. The exceptions are the ones that were there when the rule came; take
 * them away when you can, and think twice before adding one.
 */
test('features lean on the foundation, not the other way round', () => {
  const foundation = new Set(['core', 'common', 'db', 'events', 'audit', 'auth', 'access']);
  const optional = new Set(features.filter((f) => f.optional).map((f) => f.id));
  const allowed = new Set(['access -> projects', 'auth -> github', 'projects -> sprint-reports', 'import -> sprint-reports']);
  const seen = new Set<string>();
  for (const file of files) {
    const from = file.split('/')[0]!;
    if (!file.includes('/')) continue;
    for (const [, target] of readFileSync(join(src, file), 'utf8').matchAll(/(?:from|import\()\s*'(\.[^']+)'/g)) {
      const to = posix.join(dirname(file), target!).split('/')[0]!;
      if (to === from) continue;
      if ((foundation.has(from) && !foundation.has(to)) || optional.has(to)) seen.add(`${from} -> ${to}`);
    }
  }
  assert.deepEqual([...seen].filter((s) => !allowed.has(s)), [], 'these folders may not import each other; see docs/ENGINE.md');
  assert.deepEqual([...allowed].filter((s) => !seen.has(s)), [], 'no longer needed: take these off the allowed list');
});
