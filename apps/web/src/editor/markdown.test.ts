import { getSchema } from '@tiptap/core';
import { describe, expect, it } from 'vitest';
import { TEMPLATES } from '../../../api/src/docs/docs';
import { pageExtensions } from './extensions';
import { docToMarkdown, markdownToDoc } from './markdown';

const schema = getSchema(pageExtensions());
/** The document must also be one the editor accepts: an invalid one crashes it on opening. */
const roundTrip = (md: string) => {
  const doc = markdownToDoc(md);
  schema.nodeFromJSON(doc).check();
  return docToMarkdown(doc);
};

/** Pages are stored as Markdown, so anything the visual editor opens must come back unchanged. */
describe('the visual editor keeps Trace Markdown', () => {
  it.each([
    ['headings and marks', '## Goals\n\nSome **bold**, *italic*, ~~gone~~, ==marked== and `code` with a [link](https://example.com).'],
    ['work item refs', 'Blocked by SHOP-12 and covered by SHOP-TC-4.'],
    ['checklists, nested', '- [ ] Ship it\n- [x] Agree the provider\n  - [ ] Sign the contract'],
    ['an empty task', '- [ ]\n- [x] done'],
    ['numbered lists', '1. one\n2. two\n3. three'],
    ['tables', '| Story | Why |\n| --- | --- |\n| SHOP-2 | The core of checkout |\n| a \\| b | c |'],
    ['panels', '> [!WARNING]\n> Card data never touches our servers.\n>\n> - one\n> - two'],
    ['plain quotes', '> Just a quote'],
    ['live blocks', '```tql\nproject = SHOP AND status != done\n```\n\n```release\n2.0\n```'],
    ['code keeps its spaces', '```ts\nconst a = 1;   \n\n\n  return a;\n```'],
    ['page links', 'See [[Card payments spec]] and [[Checkout test plan|the plan]].'],
    ['files', '![Flow](attachment:0b8d2c1e-1111-2222-3333-444455556666)\n\n[spec.pdf](attachment:0b8d2c1e-1111-2222-3333-444455556667)'],
    ['pictures on their own', '![One](attachment:0b8d2c1e-1111-2222-3333-444455556666)\n\n- ![Two](attachment:0b8d2c1e-1111-2222-3333-444455556667)\n\n> [!INFO]\n> ![Three](https://example.com/a.png)'],
    ['line breaks in a paragraph', '**Status:** Draft\n**Owner:** Payments'],
    ['line breaks in a list item', '- first line\n  second line\n- next'],
    ['people', 'Thanks @[Ann Lee](user:0b8d2c1e-1111-4222-8333-444455556666), please check SHOP-12.'],
    ['dividers', 'Above\n\n---\n\nBelow'],
  ])('%s', (_name, md) => {
    expect(roundTrip(md)).toBe(md);
  });

  it('reads panels, page links and refs as their own blocks', () => {
    const doc = markdownToDoc('> [!TIP]\n> Use [[Runbook]] for SHOP-3');
    expect(doc.content?.[0]).toMatchObject({ type: 'callout', attrs: { kind: 'tip' } });
    const para = doc.content?.[0].content?.[0];
    expect(para?.content?.map((n) => n.type)).toEqual(['text', 'pageLink', 'text']);
    expect(para?.content?.[2].text).toBe(' for SHOP-3');
  });

  it.each(TEMPLATES.map((t) => [t.id, t.body]))('the %s template is stable after one save', (_id, body) => {
    const once = roundTrip(body);
    expect(roundTrip(once)).toBe(once);
    // Same tasks on the same lines, so ticking and "Create work items" still line up.
    const tasks = (s: string) => s.split('\n').filter((l) => /^\s*- \[[ x]\]/.test(l));
    expect(tasks(once)).toEqual(tasks(body.trim()));
  });
});
