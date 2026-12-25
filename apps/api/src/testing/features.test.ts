import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanFeature, featureTree, inFeature } from './features.js';

test('folder paths are tidied', () => {
  assert.equal(cleanFeature(' Checkout>Payments /  Cards '), 'Checkout > Payments > Cards');
  assert.equal(cleanFeature(null), '');
});

test('a folder includes the folders under it, not ones that only share a prefix', () => {
  assert.ok(inFeature('Checkout > Payments', 'checkout'));
  assert.ok(inFeature('Checkout', 'Checkout'));
  assert.ok(!inFeature('Checkout extras', 'Checkout'));
});

test('the tree counts each folder and everything under it', () => {
  const tree = featureTree([
    { feature: 'Checkout > Payments', cases: 3 },
    { feature: 'Checkout', cases: 1 },
    { feature: 'Account', cases: 2 },
    { feature: '', cases: 4 },
  ]);
  assert.deepEqual(tree.map((n) => [n.name, n.total]), [['Account', 2], ['Checkout', 4], ['(No feature)', 4]]);
  assert.deepEqual(tree[1].children.map((n) => [n.path, n.own, n.total]), [['Checkout > Payments', 3, 3]]);
  assert.equal(tree[1].own, 1);
  assert.equal(tree[2].path, '');
});
