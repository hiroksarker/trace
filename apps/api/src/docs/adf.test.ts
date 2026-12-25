import assert from 'node:assert/strict';
import { test } from 'node:test';
import { adfToDoc, linkTasksInDoc, mediaFile, type PmNode } from './adf.js';
import { CONFLUENCE_FILES, CONFLUENCE_PAGE } from './adf.fixture.js';
import { openTasks } from './docs.js';

const doc = adfToDoc(CONFLUENCE_PAGE, {
  media: (a) => mediaFile(a, CONFLUENCE_FILES),
  link: (url) => (url.includes('/pages/42/') ? 'PAY-DOC-3' : null),
});
const top = (type: string) => doc.content!.filter((n) => n.type === type);
const all = (n: PmNode, type: string): PmNode[] => [...(n.type === type ? [n] : []), ...(n.content ?? []).flatMap((c) => all(c, type))];

test('a Confluence page keeps its panels, with mentions, dates and status lozenges inside', () => {
  const [info, custom] = top('callout');
  assert.deepEqual(info.attrs, { kind: 'info' });
  const p = info.content![0].content!;
  assert.deepEqual(p.find((n) => n.type === 'mention')?.attrs, { id: 'a1', label: '@Priya Shah' });
  assert.deepEqual(p.find((n) => n.type === 'date')?.attrs, { date: '2026-01-01' });
  assert.deepEqual(p.find((n) => n.type === 'status')?.attrs, { text: 'In progress', color: 'blue' });
  assert.deepEqual(custom.attrs, { kind: 'note', color: '#eae6ff', icon: '🧪' });
});

test('text keeps colour, underline, subscript, alignment, and links to copied pages become refs', () => {
  const p = doc.content!.find((n) => n.type === 'paragraph' && n.attrs?.textAlign === 'center')!;
  const marks = (t: string) => p.content!.find((n) => n.text === t)?.marks;
  assert.deepEqual(marks('Red'), [{ type: 'textStyle', attrs: { color: '#bf2600' } }]);
  assert.deepEqual(marks('underlined'), [{ type: 'underline' }]);
  assert.deepEqual(marks('2'), [{ type: 'subscript' }]);
  assert.ok(p.content!.some((n) => n.text === 'O, see PAY-DOC-3 and '), 'link to a copied page is its ref');
  assert.ok(p.content!.some((n) => n.text === 'https://example.com/runbook' && n.marks?.[0].type === 'link'));
  assert.ok(p.content!.some((n) => n.text === ' 🚀'));
});

test('column layouts, expands and merged, coloured table cells come across as they are', () => {
  const [cols] = top('columns');
  assert.equal(cols.content!.length, 2);
  assert.deepEqual(cols.content!.map((c) => c.attrs?.width), [50, 50]);
  assert.equal(cols.content![1].content![0].type, 'bulletList');

  const [details] = top('details');
  assert.equal(details.content![0].type, 'detailsSummary');
  assert.equal(details.content![0].content![0].text, 'Rollback plan');
  assert.equal(details.content![1].type, 'detailsContent');

  const [table] = top('table');
  assert.deepEqual(table.content![0].content![0].attrs, { colspan: 2, background: '#deebff' });
  assert.deepEqual(table.content![1].content![0].attrs, { rowspan: 2, colwidth: [120] });
});

test('checklists nest the way the editor does, and decisions are kept', () => {
  const [tasks] = top('taskList');
  assert.equal(tasks.content!.length, 2);
  assert.equal(tasks.content![0].content![1].type, 'taskList', 'the nested list sits in the item before it');
  assert.equal(tasks.content![0].content![1].content![0].attrs?.checked, true);
  const [decisions] = top('decisionList');
  assert.equal(decisions.content![0].content![0].content![0].text, 'Ship to EU first');
});

test('macros: Jira issues become refs, others are kept as a named placeholder', () => {
  const [toc] = top('macro');
  assert.deepEqual(toc.attrs, { name: 'toc', params: { maxLevel: '2' } });
  assert.ok(doc.content!.some((n) => n.type === 'paragraph' && n.content?.[0]?.text === 'PAY-7'));
});

test('pictures and files point at the copies Trace keeps', () => {
  const [img] = all(doc, 'image');
  assert.deepEqual(img.attrs, { src: `attachment:${CONFLUENCE_FILES[0].id}`, alt: 'Flow', width: 60 });
  const file = all(doc, 'text').find((t) => t.text === '📎 plan.pdf');
  assert.deepEqual(file?.marks, [{ type: 'link', attrs: { href: `attachment:${CONFLUENCE_FILES[1].id}` } }]);
});

test('an empty or broken body still gives a document the editor can open', () => {
  assert.deepEqual(adfToDoc(null), { type: 'doc', content: [{ type: 'paragraph' }] });
  assert.deepEqual(adfToDoc({ type: 'doc', content: [{ type: 'mystery', content: [{ type: 'text', text: 'kept' }] }] }).content, [
    { type: 'paragraph', content: [{ type: 'text', text: 'kept' }] },
  ]);
});

test('"Create work items" writes each new ref into the matching task of a structured page', () => {
  const body = '- [ ] Tell support\n  - [x] Write the FAQ\n- [ ] Turn it on';
  const open = openTasks(body);
  const [tasks] = top('taskList');
  const linked = linkTasksInDoc({ type: 'doc', content: [tasks] }, [{ index: 1, ref: 'PAY-9' }], open.length)!;
  const items = linked.content![0].content!;
  assert.equal(items[1].content![0].content![0].text, 'PAY-9 ');
  assert.equal(items[0].content![0].content![0].text, 'Tell support');
  assert.equal(linkTasksInDoc({ type: 'doc', content: [tasks] }, [{ index: 0, ref: 'PAY-9' }], 5), null, 'counts that disagree fall back');
});
