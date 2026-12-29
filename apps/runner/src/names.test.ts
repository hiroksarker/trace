import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sameThing } from './names.js';

const pick = (wanted: string, names: string[]) => {
  const i = sameThing(wanted, names);
  return i === null ? null : names[i];
};

test('a renamed button or field is found again', () => {
  assert.equal(pick('Sign in', ['Menu', 'Log in', 'Help']), 'Log in');
  assert.equal(pick('Place order', ['Apply', 'Place your order']), 'Place your order');
  assert.equal(pick('Add to cart', ['Add to bag', 'Cart']), 'Add to bag');
  assert.equal(pick('Email', ['E-mail address', 'Password']), 'E-mail address');
  assert.equal(pick('Shipping adress', ['Shipping address', 'Billing address']), 'Shipping address');
});

test('a name that may mean something else is left alone', () => {
  for (const [wanted, names] of [
    ['Place order', ['Cancel order', 'Track order']],
    ['Check in', ['Check out']],
    ['Enable alerts', ['Disable alerts']],
    ['Order 1', ['Order 2']],
    ['Save', ['Submit', 'Delete']],
    ['Account', ['Delete account']],
    ['Subscribe', ['Unsubscribe']],
    ['Add Margherita', ['Add Pepperoni', 'Remove Margherita']],
    ['Sign in', ['Sign up', 'Sign out']],
    // Two that fit equally well, by name or by number.
    ['Order details', ['Order details page', 'Order details list']],
    ['Place order', ['Place your order', 'Place your order']],
  ] as [string, string[]][]) {
    assert.equal(pick(wanted, names), null, `${wanted}: ${names.join(', ')}`);
  }
});
