import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compile, TqlError } from './tql.js';

const opts = { userId: 'user-1', now: new Date('2026-12-19T12:00:00Z') };

test('empty query matches everything in key order', () => {
  const q = compile('', opts);
  assert.equal(q.where, 'TRUE');
  assert.deepEqual(q.params, []);
  assert.equal(q.orderBy, 'p.key ASC, w.number ASC');
});

test('AND binds tighter than OR, and values become parameters', () => {
  const q = compile('type = bug AND severity = critical OR status = "In Progress"', opts);
  assert.equal(q.where, "((w.type = $1 AND w.severity = $2) OR w.status = $3)");
  assert.deepEqual(q.params, ['bug', 'critical', 'in_progress']);
});

test('IN, NOT IN, IS EMPTY and parentheses', () => {
  const q = compile('severity in (major, critical) and (assignee is empty or assignee = me) and release not in ("1.0")', opts);
  assert.match(q.where, /\(w\.severity = \$1 OR w\.severity = \$2\)/);
  assert.match(q.where, /\(w\.assignee_id IS NULL OR w\.assignee_id = \$3\)/);
  assert.match(q.where, /NOT COALESCE\(\(lower\(r\.name\) = lower\(\$4\)\), FALSE\)/);
  assert.deepEqual(q.params, ['major', 'critical', 'user-1', '1.0']);
});

test('reporter and qa are people, like assignee', () => {
  const q = compile('reporter = me OR qa = me OR qa is empty OR reporter = "ana@example.com"', opts);
  assert.match(q.where, /w\.reporter_id = \$1/);
  assert.match(q.where, /w\.qa_assignee_id = \$2/);
  assert.match(q.where, /w\.qa_assignee_id IS NULL/);
  assert.match(q.where, /lower\(\(SELECT x\.email FROM users x WHERE x\.id = w\.reporter_id\)\) = lower\(\$3\)/);
  assert.deepEqual(q.params, ['user-1', 'user-1', 'ana@example.com']);
});

test('text search escapes LIKE wildcards', () => {
  const q = compile('text ~ "50% off_now"', opts);
  assert.equal(q.where, '(w.title ILIKE $1 OR w.description ILIKE $1)');
  assert.deepEqual(q.params, ['%50\\% off\\_now%']);
});

test('relative and absolute dates', () => {
  const q = compile('updated >= -7d AND created < 2026-12-01', opts);
  assert.deepEqual(q.params, ['2026-12-12T12:00:00.000Z', '2026-12-01T00:00:00.000Z']);
});

test('ORDER BY uses rank for priority and appends the key', () => {
  const q = compile('type = story ORDER BY priority DESC, updated', opts);
  assert.match(q.orderBy, /^CASE w\.priority .* END DESC NULLS LAST, w\.updated_at ASC NULLS LAST, p\.key ASC, w\.number ASC$/);
  assert.equal(compile('ORDER BY key', opts).where, 'TRUE');
});

test('parameter numbering starts after the caller offset', () => {
  assert.equal(compile('type = bug', { ...opts, paramOffset: 1 }).where, 'w.type = $2');
});

test('helpful errors with positions', () => {
  const cases: [string, RegExp][] = [
    ['typo = bug', /unknown field "typo"/],
    ['status = shipped', /status is one of backlog, todo/],
    ['type > bug', /does not support >|cannot be compared/],
    ['title ~ "open', /unclosed quote/],
    ['type = bug AND', /expected a field name/],
    ['type = bug extra', /unexpected "extra"/],
    ['updated > yesterday', /dates look like/],
    ['ORDER BY description', /cannot sort by "description"/],
    ['coverage ~ full', /does not support ~/],
  ];
  for (const [query, message] of cases) {
    assert.throws(() => compile(query, opts), (err: unknown) => err instanceof TqlError && message.test(err.message), query);
  }
  assert.throws(() => compile('('.repeat(40) + 'type = bug' + ')'.repeat(40), opts), /nested too deeply/);
});

test('field values are never spliced into SQL', () => {
  const q = compile(`title = "x'); DROP TABLE work_items; --"`, opts);
  assert.ok(!q.where.includes('DROP'));
  assert.equal(q.params[0], "x'); DROP TABLE work_items; --");
});

test('labels match any label on the item, ignoring case', () => {
  const q = compile('labels = Payments AND label not in (legacy) AND labels is not empty', opts);
  assert.match(q.where, /EXISTS \(SELECT 1 FROM unnest\(w\.labels\) l WHERE lower\(l\) = lower\(\$1\)\)/);
  assert.match(q.where, /NOT COALESCE\(EXISTS .*\$2.*FALSE\)/);
  assert.match(q.where, /cardinality\(w\.labels\) > 0/);
  assert.deepEqual(q.params, ['Payments', 'legacy']);
  assert.throws(() => compile('labels ~ pay', opts), TqlError);
});

test('state is the project\'s own status, matched by name in any case and ordered by the workflow', () => {
  const q = compile('state = "ready for QA" ORDER BY state', opts);
  assert.equal(q.where, '(lower((SELECT ws.name FROM workflow_states ws WHERE ws.id = w.state_id)) = lower($1))');
  assert.deepEqual(q.params, ['ready for QA']);
  assert.match(q.orderBy, /^\(SELECT ws\.position FROM workflow_states ws WHERE ws\.id = w\.state_id\) ASC/);
});

test('component matches any of the item\'s components, in any case, and can be empty', () => {
  const q = compile('component in (Payments, "Menu 2.0") AND components is not empty', opts);
  assert.match(q.where, /EXISTS \(SELECT 1 FROM unnest\(ARRAY\(SELECT c\.name FROM work_item_components wc JOIN components c/);
  assert.match(q.where, /lower\(l\) = lower\(\$1\)/);
  assert.match(q.where, /cardinality\(ARRAY\(SELECT c\.name/);
  assert.deepEqual(q.params, ['Payments', 'Menu 2.0']);
  assert.throws(() => compile('component ~ pay', opts), /component does not support ~/);
});

test('issuetype is the project\'s own type by name; subtask is true or false', () => {
  const q = compile('issuetype = "qa subtask" AND subtask = true ORDER BY issuetype', opts);
  assert.equal(
    q.where,
    '((lower((SELECT it.name FROM item_types it WHERE it.id = w.item_type_id)) = lower($1)) AND COALESCE((SELECT it.subtask FROM item_types it WHERE it.id = w.item_type_id), FALSE) = TRUE)',
  );
  assert.deepEqual(q.params, ['qa subtask']);
  assert.match(q.orderBy, /^\(SELECT it\.position FROM item_types it WHERE it\.id = w\.item_type_id\) ASC/);
  assert.throws(() => compile('subtask = maybe', opts), /subtask is true or false/);
});

test('hierarchy and link fields compile', () => {
  const q = compile('epic = SHOP-1 AND parent = SHOP-2 AND linked = SHOP-4 AND openbugs = true', { userId: 'u' });
  assert.match(q.where, /work_item_links/);
  assert.match(q.where, /e\.type = 'epic'/);
  assert.equal(q.params.length, 3);
});

test('openbugs gathers bug ids by index rather than comparing every bug with every item', () => {
  const q = compile('openbugs = true', { userId: 'u' });
  assert.match(q.where, /b\.id = ANY\(ARRAY\(/);
  assert.doesNotMatch(q.where, /b\.parent_id = w\.id/);
});

test('resolution, open subtask types and quoted custom fields', () => {
  const q = compile(`resolution = "Won't Fix" AND opensubtasks != "Dev Subtask" AND "QA Task Type" = Smoke`, opts);
  assert.match(q.where, /lower\(w\.resolution\) = lower\(\$1\)/);
  assert.match(q.where, /NOT EXISTS \(SELECT 1 FROM unnest\(ARRAY\(SELECT ct\.name FROM work_items c/);
  assert.match(q.where, /w\.fields ->> cf\.id::text END FROM custom_fields cf WHERE cf\.project_id = w\.project_id AND lower\(cf\.name\) = lower\(btrim\(\$3\)\)/);
  assert.deepEqual(q.params, ["Won't Fix", 'Dev Subtask', 'QA Task Type', 'Smoke']);
  assert.match(q.where, /jsonb_typeof\(w\.fields -> cf\.id::text\) = 'array'\) @> to_jsonb\(lower\(\$4\)\)/);
  assert.match(compile('"Root cause" is empty', opts).where, /IS NULL$/);
  assert.throws(() => compile('rootcause = x', opts), /or a custom field in quotes/);
});

test('a prototype member name like constructor or __proto__ is not a field (no 500)', () => {
  // Before the fix, FIELDS['constructor'] returned Object.prototype.constructor and compiled to a bad clause.
  assert.throws(() => compile('constructor = 1', opts), TqlError);
  assert.throws(() => compile('__proto__ = 1', opts), TqlError);
  assert.throws(() => compile('hasOwnProperty = 1', opts), TqlError);
  // A real field still compiles, and the same name in quotes is a custom field.
  assert.ok(compile('status = done', opts).where);
  assert.match(compile('"constructor" = x', opts).where, /custom_fields cf/);
  // ORDER BY only accepts real fields, not prototype members.
  assert.throws(() => compile('status = done ORDER BY constructor', opts), TqlError);
});
