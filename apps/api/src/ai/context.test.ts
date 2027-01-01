import assert from 'node:assert/strict';
import { test } from 'node:test';
import { codeSource, flowSource, inTurn, testsNear, testSource, topics } from './context.js';

const story = topics('As a shopper I want to pay for my orders with a saved card at checkout');

test('topics leave out common words and plurals', () => {
  assert.deepEqual([...topics('The users have orders and an address')], ['order', 'address']);
});

test('code gives the pages about the story, as facts', () => {
  const page = (route: string, name: string) => ({ route, name, file: `src/${name}.tsx`, headings: [], links: [], reads: [], fields: [{ name: 'Card number', type: 'text', required: true, rules: [{ value: 'abc', says: 'Digits only', at: 'src/rules.ts:4' }] }], acts: [{ name: 'Pay', sends: 'POST /api/pay', says: ['Paid'], fails: ['Declined'] }] });
  const [found, ...rest] = codeSource({ app: 'Shop', pages: [{ ...page('/blog', 'Blog'), fields: [], acts: [] }, page('/checkout', 'Checkout')] }, 'shop-web', story);
  assert.equal(rest.length, 0);
  assert.equal(found.label, '/checkout in shop-web');
  assert.match(found.text, /Field "Card number", text, required; refuses "abc" and says "Digits only" \(src\/rules.ts:4\)/);
  assert.match(found.text, /Button "Pay"; sends POST \/api\/pay; then says "Paid"; on failure says "Declined"/);
  assert.deepEqual(codeSource(null, 'shop-web', story), []);
});

test('the flow says how the pages about the story are reached', () => {
  const pages = [
    { path: '/cart', title: 'Cart', headings: ['Your order'], links: [{ text: 'Checkout', path: '/checkout' }], buttons: [], forms: [] },
    { path: '/checkout', title: 'Checkout', headings: [], links: [], buttons: ['Pay'], forms: [], from: '/cart', by: 'Checkout' },
    { path: '/about', title: 'About us', headings: [], links: [], buttons: [], forms: [] },
  ];
  const { sources, pages: n } = flowSource(pages, 'shop.test', story);
  assert.equal(n, 2);
  assert.match(sources[0].text, /Page \/checkout \(Checkout\), reached from \/cart by "Checkout"/);
  assert.match(sources[0].text, /"Checkout" leads to \/checkout/);
});

test("the story's own tests come first, then the ones about the same things", () => {
  const t = (ref: string, title: string, own = false) => ({ ref, title, feature: '', steps: [{ action: 'Pay', expected: 'Paid' }], own, status: null, criteria: [] });
  const near = testsNear(story, [t('S-TC-1', 'Change the language'), t('S-TC-2', 'Saved card at checkout'), t('S-TC-3', 'Anything', true), t('S-TC-4', 'Checkout opens')]);
  assert.deepEqual(near.map((x) => x.ref), ['S-TC-3', 'S-TC-2']);
  assert.match(testSource(near)[0].text, /S-TC-2 Saved card at checkout \(not linked to this ticket\)\n {2}- Pay => Paid/);
});

test('every repository gets its turn', () => {
  assert.deepEqual(inTurn([['a1', 'a2', 'a3', 'a4'], ['b1'], ['c1', 'c2']], 5), ['a1', 'b1', 'c1', 'a2', 'c2']);
  assert.deepEqual(inTurn([], 5), []);
});
