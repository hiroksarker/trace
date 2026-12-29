import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renameTarget } from './heals.js';

test('a healed step says the new name, and nothing else in it changes', () => {
  assert.equal(renameTarget('Click "Sign in"', 'Sign in', 'Log in'), 'Click "Log in"');
  assert.equal(renameTarget('Type "Email" into "Email", then click "Email"', 'Email', 'E-mail'), 'Type "Email" into "E-mail", then click "E-mail"');
  assert.equal(renameTarget("Click 'Pay'; see \"Pay\"", 'Pay', 'Pay "now"'), "Click 'Pay \"now\"'; see \"Pay\"");
  assert.equal(renameTarget('Cleanup: click “Delete”', 'Delete', 'Delete it'), 'Cleanup: click "Delete it"');
});

test('a step that names it another way is left for a person', () => {
  assert.equal(renameTarget('Click "{button}"', 'Sign in', 'Log in'), null);
  assert.equal(renameTarget('See "Sign in"', 'Sign in', 'Log in'), null);
  assert.equal(renameTarget('Sign in as Ann', 'Sign in', 'Log in'), null);
});
