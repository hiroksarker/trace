import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { type CodeMap, mapOf } from './codemap.js';

/** The demo web shop: React Router, a context for the cart, guarded pages. */
const demo = join(dirname(fileURLToPath(import.meta.url)), '../../../scripts/demo-code');
const project = (files: Record<string, string>) => {
  const root = mkdtempSync(join(tmpdir(), 'trace-map-'));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  return root;
};
const page = (map: CodeMap, route: string) => {
  const p = map.pages.find((x) => x.route === route);
  assert.ok(p, `${route} is not among ${map.pages.map((x) => x.route).join(', ')}`);
  return p;
};

test('the pages of a React app, with the file each comes from', () => {
  const map = mapOf(demo);
  assert.deepEqual(map.pages.map((p) => p.route).sort(), ['/', '/account', '/cart', '/checkout', '/contact', '/login', '/menu', '/menu/:id']);
  assert.equal(page(map, '/checkout').file, 'src/pages/Checkout.jsx');
  assert.equal(page(map, '/account').signIn, '/login');
  assert.ok(map.pages.some((p) => p.tests.some((t) => t.startsWith('tests/menu.spec.js'))), 'the test that is in the code already is named');
});

test('what a form refuses, in the words of the page, and what it says when all is well', () => {
  const p = page(mapOf(demo), '/checkout');
  assert.deepEqual(p.fields.map((f) => [f.name, f.rules[0]?.says]), [['Name', 'Tell us who the pizza is for'], ['Street and number', 'We need a full address'], ['Phone', 'That is not a phone number']]);
  for (const f of p.fields) assert.match(f.rules[0].at, /^src\/pages\/Checkout\.jsx:\d+$/);
  assert.equal(p.acts.find((a) => a.name === 'Place order')?.says[0], 'Order placed');
});

test('a page that shows more after something was done elsewhere, and a button that asks first', () => {
  const p = page(mapOf(demo), '/cart');
  assert.equal(p.before?.route, '/menu');
  assert.ok(p.shows.includes('Total $12.50'));
  const yes = p.acts.find((a) => a.name === 'Yes, empty it');
  assert.equal(yes?.after, 'Empty the cart');
  assert.deepEqual(yes?.says, ['Your cart is empty']);
});

test('Next.js folders become addresses, groups in brackets do not', () => {
  const map = mapOf(project({
    'package.json': '{"scripts":{"dev":"next dev"},"dependencies":{"next":"16.0.0","react":"19.0.0"}}',
    'app/(shop)/orders/page.tsx': 'export default function Page() { return <main><h1>Your orders</h1><a href="/orders/7">Open order 7</a></main>; }',
    'app/(shop)/orders/[id]/page.tsx': 'export default function Page() { return <h1>One order</h1>; }',
    'app/api/orders/route.ts': 'export function GET() { return Response.json([]); }',
  }));
  assert.equal(map.framework, 'Next.js');
  assert.deepEqual(map.pages.map((p) => [p.route, p.headings[0]]).sort(), [['/orders', 'Your orders'], ['/orders/:id', 'One order']]);
  assert.equal(page(map, '/orders/:id').example, '/orders/7');
});

test('a Vue page with a form', () => {
  const map = mapOf(project({
    'package.json': '{"dependencies":{"vue":"3.5.0","vue-router":"4.5.0"}}',
    'index.html': '<div id="app"></div><script type="module" src="/src/main.js"></script>',
    'src/main.js': "import { createApp } from 'vue';\nimport { createRouter, createWebHistory } from 'vue-router';\nimport News from './News.vue';\nconst router = createRouter({ history: createWebHistory(), routes: [{ path: '/news', component: News }] });\ncreateApp({}).use(router).mount('#app');",
    'src/News.vue': '<script setup>\nimport { ref } from "vue";\nconst email = ref("");\nconst done = ref(false);\nfunction join() { done.value = true; }\n</script>\n<template><h1>News by mail</h1><p v-if="done">You are on the list</p><form v-else @submit.prevent="join"><label for="e">Your email</label><input id="e" v-model="email" type="email" required><button>Join</button></form></template>',
  }));
  const p = page(map, '/news');
  assert.deepEqual(p.fields.map((f) => [f.name, f.type, f.required]), [['Your email', 'email', true]]);
  assert.equal(p.acts.find((a) => a.name === 'Join')?.says[0], 'You are on the list');
});

test('a project without a web app says so', () => {
  assert.throws(() => mapOf(project({ 'package.json': '{"name":"tool"}', 'index.js': 'console.log(1)' })), /No web app was found/);
});

test('code that cannot be read costs its own file, not the plan', () => {
  const map = mapOf(project({
    'package.json': '{"scripts":{"dev":"next dev"},"dependencies":{"next":"16.0.0"}}',
    'app/page.tsx': 'export default function Page() { return <h1>Home</h1>; }',
    'app/broken/page.tsx': 'export default function Page() { return <h1>',
  }));
  assert.equal(page(map, '/').headings[0], 'Home');
});
