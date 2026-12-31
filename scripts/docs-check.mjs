#!/usr/bin/env node
/**
 * Checks the documentation: every link and picture leads somewhere, every heading a link names exists, every guide page is
 * in the index, and no picture is left unused. Prints what is wrong and fails.
 *
 * Usage: node scripts/docs-check.mjs
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { headings, withoutCode } from './docs-text.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pages = [
  ...readdirSync(root).filter((f) => f.endsWith('.md')),
  ...readdirSync(join(root, 'docs'), { recursive: true }).filter((f) => f.endsWith('.md')).map((f) => join('docs', f)),
];
const text = new Map(pages.map((p) => [p, readFileSync(join(root, p), 'utf8')]));
const anchors = new Map([...text].map(([p, t]) => [p, new Set(headings(t).map((h) => h.id))]));
const wrong = [];
const used = new Set();
let links = 0;

for (const [page, body] of text) {
  const plain = withoutCode(body);
  const targets = [
    ...[...plain.matchAll(/\]\(([^()\s]+)(?:\s+"[^"]*")?\)/g)].map((m) => m[1]),
    ...[...plain.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]),
  ];
  for (const target of targets) {
    if (/^(https?|mailto):/.test(target)) continue;
    links++;
    const [path, hash] = target.split('#');
    const file = path ? relative(root, resolve(root, dirname(page), decodeURIComponent(path))) : page;
    if (!existsSync(join(root, file))) wrong.push(`${page}: ${target} is not there`);
    else if (hash && anchors.has(file) && !anchors.get(file).has(hash)) wrong.push(`${page}: ${target} names a heading that is not there`);
    else if (/\.(webp|png|jpe?g|svg|gif)$/.test(file)) used.add(file);
  }
}

const index = text.get('docs/guide/README.md');
for (const page of pages) {
  if (/^docs\/guide\/(?!README)/.test(page) && !index.includes(`(${page.slice('docs/guide/'.length)})`)) wrong.push(`${page} is not in docs/guide/README.md`);
}
for (const f of readdirSync(join(root, 'docs/images'), { recursive: true })) {
  const file = join('docs/images', f);
  if (statSync(join(root, file)).isFile() && !used.has(file)) wrong.push(`${file} is not used on any page`);
}

// Browsers keep the website's style and script for hours, so their address has to change when they do.
const site = readFileSync(join(root, 'website/public/index.html'), 'utf8');
for (const file of ['site.css', 'site.js']) {
  const version = createHash('sha256').update(readFileSync(join(root, 'website/public', file))).digest('hex').slice(0, 8);
  if (!site.includes(`"${file}?v=${version}"`)) wrong.push(`website/public/index.html has to load ${file}?v=${version}`);
}

if (wrong.length) {
  console.error(`${wrong.join('\n')}\n\n${wrong.length} to fix`);
  process.exit(1);
}
console.log(`${pages.length} pages, ${links} links and ${used.size} pictures are fine`);
