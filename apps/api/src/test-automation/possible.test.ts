import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planCase } from '../browser/steps.js';
import type { SeenPage } from './drafts.js';
import { pageNames, possibleTests, repeated, routeOf, type Section, type Thing } from './possible.js';

const page = (p: Partial<SeenPage>): SeenPage => ({ path: '/', title: '', status: 200, headings: [], links: [], buttons: [], forms: [], sections: [], size: [1280, 800], ...p });
const link = (name: string, to: string, more: Partial<Thing> = {}): Thing => ({ kind: 'link', name, to, box: [10, 10, 50, 20], ...more });
const button = (name: string, more: Partial<Thing> = {}): Thing => ({ kind: 'button', name, box: [10, 40, 50, 20], ...more });
const field = (name: string, type = 'text', more: Partial<Thing> = {}): Thing => ({ kind: 'field', name, type, box: [10, 70, 50, 20], ...more });
const part = (kind: Section['kind'], name: string, ...things: Thing[]): Section => ({ kind, name, box: [0, 0, 1280, 100], things });

const TOP = (cart: number) => part('top', '', link('Menu', '/menu'), link(`Cart (${cart})`, '/cart'));
const SHOP = [
  page({ path: '/menu', headings: ['Menu'], sections: [TOP(0), { ...part('list', 'Menu', button('Add Margherita', { row: 0 }), button('Add Pepperoni', { row: 1 })), rows: 2 }] }),
  page({
    path: '/cart', headings: ['Your "big" cart'], from: '/menu', by: 'Cart (0)',
    sections: [TOP(2), part('content', 'Coupon', field('Coupon'), button('Apply')), part('form', 'Delivery', field('Phone', 'tel', { required: true }), field('Email', 'email', { required: true }), button('Place order', { submit: true }))],
  }),
  page({ path: '/login', headings: ['Sign in'], from: '/menu', by: 'Sign in', sections: [TOP(0), part('form', 'Sign in', field('Email'), field('Password', 'password'), button('Sign in', { submit: true }))] }),
];
const titles = (pages: SeenPage[], section?: number | null, path?: string) =>
  possibleTests(pages).filter((d) => (path === undefined || d.page === path) && (section === undefined || d.section === section)).map((d) => d.title);

test('each part of a page gets the tests that fit what it is', () => {
  assert.deepEqual(titles(SHOP, null, '/menu'), ['The Menu page opens', 'The Menu page works on a phone', 'The Menu page looks the way it should']);
  assert.deepEqual(titles(SHOP, 0, '/menu'), ['"Cart" on the Menu page leads to Your "big" cart']);
  assert.deepEqual(titles(SHOP, 1, '/menu'), ['Add Margherita on Menu'], 'rows that look alike need one test');
  assert.deepEqual(titles(SHOP, 1, '/cart'), ['Apply on Coupon']);
  assert.deepEqual(titles(SHOP, 2, '/cart'), [
    'Place order on Delivery with everything filled in', 'Place order on Delivery needs its required fields', 'Place order on Delivery is refused without Phone',
    'Place order on Delivery is refused without Email', 'Place order on Delivery is refused with a wrong Email',
  ]);
  assert.deepEqual(titles(SHOP, 1, '/login'), ['Sign in with the right password', 'Sign in is refused with a wrong password']);
});

test('every step can be read by a runner, and only what it never pressed waits for a person', () => {
  for (const d of possibleTests(SHOP)) {
    assert.deepEqual(planCase(d.steps).problems, [], d.title);
    assert.equal(d.steps.at(-1)!.expected === '', !d.ready, d.title);
  }
});

test('a part that is on every page is tested once, even when a count in it changes', () => {
  assert.deepEqual(repeated(SHOP).map((p) => p[0]), [null, '/menu', '/menu']);
  assert.deepEqual(titles(SHOP, 0, '/cart'), []);
});

test('a flow goes the way the links go, and takes something along', () => {
  const [flow, ...rest] = possibleTests(SHOP).filter((d) => d.kind === 'flow');
  assert.equal(rest.length, 0, 'signing in is no flow of its own');
  assert.equal(flow.title, 'From Menu to Your "big" cart: Place order');
  assert.deepEqual(flow.steps.map((s) => s.action), ['Go to "/menu"', 'Click "Add Margherita"', 'Click "Cart"', 'Type "+15550100" into "Phone"', 'Type "ann@example.com" into "Email"', 'Click "Place order"']);
  assert.equal(flow.steps[2].expected, `URL contains "/cart"; see 'Your "big" cart'`);
  assert.deepEqual(routeOf(flow.steps, SHOP).map((s) => [s.path, s.marks.map((m) => `${m.do} ${m.name}`)]), [
    ['/menu', ['see Menu', 'click Add Margherita', 'click Cart (0)']], ['/cart', ['fill Phone', 'fill Email', 'click Place order']],
  ]);
});

test('a form with nothing to fill in is reached with something picked first', () => {
  const checkout = page({ path: '/checkout', headings: ['Checkout'], from: '/home', by: 'Cart', sections: [part('form', 'Checkout', button('Pay', { submit: true }))] });
  const pages = [
    page({ path: '/home', headings: ['Home'], sections: [part('top', '', link('Books', '/books'), link('Cart', '/checkout'))] }), checkout,
    page({ path: '/books', headings: ['Books'], from: '/home', by: 'Books', sections: [part('top', '', link('Books', '/books'), link('Cart', '/checkout')), part('list', 'Books', button('Add Tides', { row: 0 }))] }),
  ];
  const [flow] = possibleTests(pages).filter((d) => d.kind === 'flow');
  assert.deepEqual(flow.steps.map((s) => s.action), ['Go to "/home"', 'Click "Books"', 'Click "Add Tides"', 'Click "Cart"', 'Click "Pay"']);
});

test('a page is called by its title, without the name of the site', () => {
  const named = (...of: [string, string][]) => [...pageNames(of.map(([title, h], i) => page({ path: `/${i}`, title, headings: [h] }))).values()];
  assert.deepEqual(named(['Welcome - Slice', 'Pizza, the slow way'], ['Cart - Slice', 'Your cart']), ['Welcome', 'Cart']);
  assert.deepEqual(named(['Slice', 'Pizza, the slow way'], ['Slice', 'Your cart']), ['Pizza, the slow way', 'Your cart']);
});

test('links that differ only by a number keep it, and so does a price', () => {
  const blog = [page({ path: '/blog', headings: ['Blog'], sections: [part('list', 'Blog', link('Post 1', '/blog/1', { row: 0 }), link('Print $12.50', '/print'), link('Post 2', '/blog/2', { row: 1 }))] }), page({ path: '/blog/1', headings: ['First'], from: '/blog', by: 'Post 1' }), page({ path: '/print', headings: ['Print'] })];
  assert.deepEqual(titles(blog, 0, '/blog'), ['"Post 1" on the Blog page leads to First', '"Print $12.50" on the Blog page leads to Print']);
});

test('buttons that may remove something come last, and say so', () => {
  const [d] = possibleTests([page({ path: '/orders', headings: ['Orders'], sections: [part('content', 'Orders', button('Clear all orders'))] })]).filter((x) => x.section === 0);
  assert.equal(d.priority, 3);
  assert.match(d.why, /no harm/);
});

test('a page from a runner that does not note parts still gets its tests', () => {
  const old = page({ path: '/login', headings: ['Sign in'], buttons: ['Sign in', 'Help'], forms: [{ submit: 'Sign in', fields: [{ name: 'Email', type: 'text', required: false }, { name: 'Password', type: 'password', required: false }] }] });
  assert.deepEqual(titles([old]).slice(3), ['Sign in with the right password', 'Sign in is refused with a wrong password', 'Help on Sign in']);
});
