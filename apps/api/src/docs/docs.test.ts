import assert from 'node:assert/strict';
import { test } from 'node:test';
import { adfToMarkdown, diffLines, fillTemplate, linkTasks, mentions, openTasks, positionBetween, TEMPLATES, wouldCycle } from './docs.js';

test('a page mentions items, cases, pages and [[titles]], each once, but not inside code', () => {
  const m = mentions(`Checkout spec for WEB-12 and WEB-12 again, tested by WEB-TC-4.
See WEB-DOC-3 and [[Payments overview]] and [[payments  overview|the overview]].
Runs like WEB-RUN-2 have no backlinks. Not refs: x-WEB-5, WEB-5x, \`WEB-99\`, ab-12.
\`\`\`js
const id = 'WEB-77';
\`\`\`
\`\`\`tql
key = WEB-8
\`\`\``);
  assert.deepEqual(m.items, [{ key: 'WEB', number: 12 }, { key: 'WEB', number: 8 }]);
  assert.deepEqual(m.cases, [{ key: 'WEB', number: 4 }]);
  assert.deepEqual(m.pages, [{ key: 'WEB', number: 3 }]);
  assert.deepEqual(m.titles, ['Payments overview']);
});

test('open tasks are unchecked lines that name no item yet, outside code', () => {
  const body = ['# Plan', '- [ ] Add retry to webhooks', '- [x] Done already', '- [ ] WEB-4 Has an item', '* [ ]   Spaced out  ', '```', '- [ ] in code', '```', '- [ ] '].join('\n');
  assert.deepEqual(openTasks(body), [{ line: 1, text: 'Add retry to webhooks' }, { line: 4, text: 'Spaced out' }]);
  const linked = linkTasks(body, [{ line: 1, ref: 'WEB-41' }, { line: 4, ref: 'WEB-42' }]);
  assert.equal(linked.split('\n')[1], '- [ ] WEB-41 Add retry to webhooks');
  assert.equal(linked.split('\n')[4], '* [ ] WEB-42   Spaced out  ');
  assert.deepEqual(openTasks(linked), []);
});

test('pages slot in between siblings', () => {
  assert.equal(positionBetween(null, null), 1);
  assert.equal(positionBetween(null, 4), 3);
  assert.equal(positionBetween(4, null), 5);
  assert.equal(positionBetween(1, 2), 1.5);
});

test('a page cannot move inside itself', () => {
  const parents = new Map<string, string | null>([['a', null], ['b', 'a'], ['c', 'b']]);
  assert.equal(wouldCycle('a', 'c', parents), true);
  assert.equal(wouldCycle('a', 'a', parents), true);
  assert.equal(wouldCycle('c', 'a', parents), false);
  assert.equal(wouldCycle('b', null, parents), false);
});

test('a line diff keeps what stayed and marks what changed', () => {
  assert.deepEqual(diffLines('a\nb\nc', 'a\nB\nc\nd'), [
    { op: 'same', text: 'a' }, { op: 'del', text: 'b' }, { op: 'add', text: 'B' }, { op: 'same', text: 'c' }, { op: 'add', text: 'd' },
  ]);
  assert.deepEqual(diffLines('', 'x').filter((l) => l.op !== 'same'), [{ op: 'del', text: '' }, { op: 'add', text: 'x' }]);
  assert.ok(diffLines('same', 'same').every((l) => l.op === 'same'));
});

test('a Confluence page comes across as Markdown', () => {
  const md = adfToMarkdown({
    type: 'doc',
    content: [
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Goals' }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'Pay ' }, { type: 'text', text: 'fast', marks: [{ type: 'strong' }] }, { type: 'text', text: ' docs', marks: [{ type: 'link', attrs: { href: 'https://x.dev' } }] }] },
      { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'one' }] }] }] },
      { type: 'taskList', content: [{ type: 'taskItem', attrs: { state: 'TODO' }, content: [{ type: 'text', text: 'ship it' }] }] },
      { type: 'panel', attrs: { panelType: 'warning' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Careful' }] }] },
      { type: 'table', content: [
        { type: 'tableRow', content: [{ type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'A' }] }] }, { type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'B' }] }] }] },
        { type: 'tableRow', content: [{ type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: '1' }] }] }, { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: '2|3' }] }] }] },
      ] },
      { type: 'codeBlock', attrs: { language: 'sql' }, content: [{ type: 'text', text: 'SELECT 1' }] },
    ],
  });
  assert.equal(md, `## Goals

Pay **fast**[ docs](https://x.dev)

- one

- [ ] ship it

> [!WARNING]
> Careful

| A | B |
| --- | --- |
| 1 | 2\\|3 |

\`\`\`sql
SELECT 1
\`\`\`
`);
});

test('templates fill in the project and release', () => {
  const notes = TEMPLATES.find((t) => t.id === 'release-notes')!;
  const body = fillTemplate(notes, 'SHOP', '2.0');
  assert.match(body, /project = SHOP AND release = "2.0" AND type = story/);
  assert.doesNotMatch(body, /\{key\}|\{release\}|\{today\}/);
  for (const t of TEMPLATES) assert.doesNotMatch(fillTemplate(t, 'X'), /\{key\}|\{release\}|\{today\}/);
});

test('a feed excerpt is the page as plain text, without blocks, tables or marks', async () => {
  const { excerpt } = await import('./docs.js');
  assert.equal(
    excerpt('> [!INFO]\n> **Owner:** Payments\n\n## Problem\nA *third* of [shoppers](https://x.dev) leave. See [[Spec|the spec]].\n\n| a | b |\n| --- | --- |\n\n```tql\nproject = X\n```\n- [ ] Ship it'),
    'Owner: Payments Problem A third of shoppers leave. See the spec. Ship it',
  );
  const long = excerpt('word '.repeat(100), 30);
  assert.ok(long.length <= 31 && long.endsWith('…'));
});
