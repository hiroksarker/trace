import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ruleNeeds } from '../automation/automation.service.js';
import { explain } from './access.service.js';
import type { AccessVia } from './permissions.js';

const why = (via: AccessVia, expiresAt: string | null = null, ws = 'member') =>
  explain({ via, role: 'QA', expiresAt }, 'Priya', 'SHOP', ws);

test('every rule explains itself, and a refusal says what to do', () => {
  assert.match(why('owner'), /owners can open every project/);
  assert.equal(why('person', '2027-01-31T18:00:00Z'), 'Priya was added to SHOP as QA, until 2027-01-31.');
  assert.match(why('group'), /through a group: QA/);
  assert.match(why('everyone'), /SHOP is open/);
  assert.match(why('blocked'), /Remove the block/);
  assert.match(why('ended', '2026-12-01T00:00:00Z'), /ended on 2026-12-01\. Set a new date/);
  assert.match(why('none'), /Add them, or a group/);
  assert.match(why('person', null, 'viewer'), /they can only look/);
});

test('an automation rule needs what its actions do', () => {
  assert.deepEqual(ruleNeeds([{ do: 'notify', installId: 'x', message: 'hi' }] as never), ['browse']);
  assert.deepEqual(ruleNeeds([{ do: 'set', target: 'item', fields: { status: 'done' } }] as never), ['browse', 'transition_items']);
  assert.deepEqual(ruleNeeds([{ do: 'set', target: 'item', fields: { priority: 'high' } }, { do: 'create' }] as never), ['browse', 'edit_items', 'create_items']);
});
