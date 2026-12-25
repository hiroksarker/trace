import { getSchema } from '@tiptap/core';
import { Node } from '@tiptap/pm/model';
import { describe, expect, it } from 'vitest';
import { adfToDoc, mediaFile } from '../../../api/src/docs/adf';
import { CONFLUENCE_FILES, CONFLUENCE_PAGE } from '../../../api/src/docs/adf.fixture';
import { pageExtensions } from './extensions';
import { docToMarkdown } from './markdown';

/** What the server makes of a Confluence page must open in the editor as it is. */
describe('Confluence pages in the editor', () => {
  const doc = adfToDoc(CONFLUENCE_PAGE, { media: (a) => mediaFile(a, CONFLUENCE_FILES), link: () => null });
  const schema = getSchema(pageExtensions());

  it('fit the editor schema node for node', () => {
    const node = Node.fromJSON(schema, doc);
    expect(() => node.check()).not.toThrow();
    // Nothing was dropped or changed on the way in.
    expect(node.toJSON()).toMatchObject(doc);
  });

  it('still write a readable Markdown copy for search and history', () => {
    const md = docToMarkdown(doc);
    for (const part of ['> [!INFO]', '@Priya Shah', '2026-01-01', '**[IN PROGRESS]**', '## Rollout', 'Left column', '- Right item',
      '**Rollback plan**', 'Flip the flag back.', '- [ ] Tell support', '  - [x] Write the FAQ', '- ✅ Ship to EU first', 'PAY-7',
      '![Flow](attachment:11111111-1111-1111-1111-111111111111)', '```bash']) {
      expect(md).toContain(part);
    }
    expect(md).not.toMatch(/<u>|<sub>|undefined|\[object/);
  });
});
