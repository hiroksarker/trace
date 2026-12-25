import assert from 'node:assert/strict';
import { test } from 'node:test';
import { arrange, formFor, jiraDefault, mapJiraField } from './create-form.js';

const bug = { id: 'b', base: 'bug' as const, subtask: false };
const FT = 'com.atlassian.jira.plugin.system.customfieldtypes:';

test('with nothing saved, a form shows what its type can have', () => {
  const form = formFor(bug, null, [{ id: 'c1', item_types: [] }, { id: 'c2', item_types: ['other'] }]);
  assert.equal(form.find((f) => f.id === 'severity')?.place, 'main');
  assert.equal(form.find((f) => f.id === 'c1')?.place, 'main');
  assert.equal(form.some((f) => f.id === 'c2'), false);
  const sub = formFor({ id: 's', base: 'task', subtask: true }, null, []);
  assert.deepEqual(sub.find((f) => f.id === 'parent'), { id: 'parent', place: 'main', required: true });
  assert.equal(sub.some((f) => f.id === 'sprint' || f.id === 'severity'), false);
});

test('a saved form keeps its order, drops fields that are gone, and folds new ones away', () => {
  const form = formFor(bug, [{ id: 'priority', place: 'main', required: true }, { id: 'gone', place: 'main', required: true }], [{ id: 'new', item_types: [] }]);
  assert.deepEqual(form[0], { id: 'priority', place: 'main', required: true });
  assert.equal(form.some((f) => f.id === 'gone'), false);
  assert.deepEqual(form.find((f) => f.id === 'new'), { id: 'new', place: 'more', required: false });
});

test("Jira's fields become built-in fields or custom fields of the right kind", () => {
  const map = (fieldId: string, name: string, schema: object, values?: object[]) => mapJiraField({ fieldId, name, schema, allowedValues: values });
  assert.deepEqual(map('fixVersions', 'Fix versions', { type: 'array', items: 'version', system: 'fixVersions' }), { to: 'built-in', id: 'release' });
  assert.deepEqual(map('customfield_1', 'QA Assignee', { type: 'array', items: 'user', custom: `${FT}multiuserpicker` }), { to: 'built-in', id: 'qa' });
  assert.deepEqual(map('customfield_2', ' Product  Type', { type: 'array', items: 'option' }, [{ value: 'Kiosk' }, { value: 'Old', disabled: true }]), {
    to: 'custom', name: 'Product Type', kind: 'multi', options: ['Kiosk'], externalId: 'customfield_2',
  });
  const kind = (schema: object, id = 'customfield_3') => {
    const m = map(id, 'X', schema, [{ value: 'a' }]);
    return m.to === 'custom' ? m.kind : m.to;
  };
  assert.equal(kind({ type: 'option' }), 'select');
  assert.equal(kind({ type: 'string', custom: `${FT}textarea` }), 'long');
  assert.equal(kind({ type: 'string', custom: `${FT}url` }), 'url');
  assert.equal(kind({ type: 'string', system: 'environment' }, 'environment'), 'long');
  assert.equal(kind({ type: 'datetime' }), 'date');
  assert.equal(kind({ type: 'any' }), 'nothing');
  assert.equal(kind({ type: 'securitylevel', system: 'security' }, 'security'), 'nothing');
  assert.deepEqual(map('summary', 'Summary', { type: 'string', system: 'summary' }), { to: 'nothing', fixed: true });
});

test("Jira's defaults become Trace's values", () => {
  assert.equal(jiraDefault('priority', { id: '1', name: 'Highest' }), 'urgent');
  assert.equal(jiraDefault('x', { id: '1', value: 'Not  Triaged' }), 'Not Triaged');
  assert.deepEqual(jiraDefault('x', [{ value: 'Yes' }]), ['Yes']);
  assert.equal(jiraDefault('x', []), undefined);
  assert.equal(jiraDefault('x', null), undefined);
});

test('a copied screen reads top to bottom as teams fill it in, with rare fields folded away', () => {
  const f = (id: string, name = id, required = false) => ({ id, name, required });
  const out = arrange([f('attachments'), f('assignee'), f('u1', 'Partner', true), f('sprint'), f('u2', 'Something else'), f('components', 'components', true), f('u3', 'Design Link'), f('due', 'due', true), f('status')]);
  assert.deepEqual(out.filter((x) => x.place === 'main').map((x) => x.id), ['status', 'components', 'u1', 'assignee', 'u2', 'due', 'attachments']);
  assert.deepEqual(out.filter((x) => x.place === 'more').map((x) => x.id), ['sprint', 'u3']);
});
