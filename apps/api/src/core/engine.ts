import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Type } from '@nestjs/common';
import type { Feature } from './define.js';

/** What is wrong with a set of features, or nothing. `folder` is where each was found. */
export function problemsIn(found: { folder: string; feature: Feature | undefined }[]): string[] {
  const problems: string[] = [];
  const owner = new Map<unknown, string>();
  for (const { folder, feature } of found) {
    if (!feature) {
      problems.push(`${folder}/feature.ts has no default export; export default defineFeature({ ... })`);
      continue;
    }
    if (feature.id !== folder) problems.push(`${folder}/feature.ts has the id "${feature.id}"; it must be "${folder}"`);
    for (const part of [...(feature.controllers ?? []), ...(feature.providers ?? [])]) {
      const name = typeof part === 'function' ? part.name : String((part as { provide: unknown }).provide);
      if (owner.has(part)) problems.push(`${name} is in both ${owner.get(part)} and ${folder}`);
      owner.set(part, folder);
    }
  }
  return problems;
}

let loaded: readonly Feature[] = [];
let byController = new Map<Type, Feature>();

/**
 * Finds every folder beside this one that has a `feature.ts`, so adding a feature edits no shared list. The
 * app module calls it once, before anything else. It is a function, not a top-level await, because features
 * import this file: waiting for them while it loads would never end.
 */
export async function loadFeatures(): Promise<readonly Feature[]> {
  if (loaded.length) return loaded;
  const src = join(dirname(fileURLToPath(import.meta.url)), '..');
  const folders = (await readdir(src, { withFileTypes: true }))
    .filter((d) => d.isDirectory() && existsSync(join(src, d.name, 'feature.js')))
    .map((d) => d.name)
    .sort();
  const found: { folder: string; feature: Feature | undefined }[] = [];
  for (const folder of folders) {
    found.push({ folder, feature: (await import(pathToFileURL(join(src, folder, 'feature.js')).href)).default });
  }
  const problems = problemsIn(found);
  if (problems.length) throw new Error(`Trace can't start:\n- ${problems.join('\n- ')}`);
  loaded = found.map((f) => f.feature!);
  byController = new Map(loaded.flatMap((f) => (f.controllers ?? []).map((c) => [c, f] as const)));
  return loaded;
}

/** The features this build of Trace has. */
export const allFeatures = (): readonly Feature[] => loaded;
/** The feature a route's controller belongs to. */
export const featureOf = (controller: Type): Feature | undefined => byController.get(controller);
