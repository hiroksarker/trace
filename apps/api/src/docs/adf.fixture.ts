/**
 * A Confluence page body (ADF) with most of what Confluence's editor makes, for the converter's
 * tests here and the editor's tests in apps/web.
 */
export const CONFLUENCE_PAGE = {
  type: 'doc',
  version: 1,
  content: [
    {
      type: 'panel', attrs: { panelType: 'info' },
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Owner: ', marks: [{ type: 'strong' }] }, { type: 'mention', attrs: { id: 'a1', text: '@Priya Shah' } }, { type: 'text', text: ' · due ' }, { type: 'date', attrs: { timestamp: '1767225600000' } }, { type: 'text', text: ' · ' }, { type: 'status', attrs: { text: 'In progress', color: 'blue' } }] }],
    },
    { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Rollout' }] },
    {
      type: 'paragraph', marks: [{ type: 'alignment', attrs: { align: 'center' } }],
      content: [
        { type: 'text', text: 'Red', marks: [{ type: 'textColor', attrs: { color: '#bf2600' } }] },
        { type: 'text', text: ' and ' },
        { type: 'text', text: 'underlined', marks: [{ type: 'underline' }] },
        { type: 'text', text: ' H' },
        { type: 'text', text: '2', marks: [{ type: 'subsup', attrs: { type: 'sub' } }] },
        { type: 'text', text: 'O, see ' },
        { type: 'text', text: 'the spec', marks: [{ type: 'link', attrs: { href: 'https://acme.atlassian.net/wiki/spaces/PAY/pages/42/Spec' } }] },
        { type: 'text', text: ' and ' },
        { type: 'inlineCard', attrs: { url: 'https://example.com/runbook' } },
        { type: 'text', text: ' ' },
        { type: 'emoji', attrs: { shortName: ':rocket:', text: '🚀' } },
      ],
    },
    {
      type: 'layoutSection',
      content: [
        { type: 'layoutColumn', attrs: { width: 50 }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Left column' }] }] },
        { type: 'layoutColumn', attrs: { width: 50 }, content: [{ type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Right item' }] }] }] }] },
      ],
    },
    {
      type: 'expand', attrs: { title: 'Rollback plan' },
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Flip the flag back.' }] }],
    },
    {
      type: 'table', attrs: { layout: 'default' },
      content: [
        { type: 'tableRow', content: [
          { type: 'tableHeader', attrs: { colspan: 2, background: '#deebff' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Stage' }] }] },
        ] },
        { type: 'tableRow', content: [
          { type: 'tableCell', attrs: { rowspan: 2, colwidth: [120] }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'EU' }] }] },
          { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: '10%' }] }] },
        ] },
        { type: 'tableRow', content: [
          { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: '100%' }] }] },
        ] },
      ],
    },
    {
      type: 'taskList', attrs: { localId: 't' },
      content: [
        { type: 'taskItem', attrs: { localId: '1', state: 'TODO' }, content: [{ type: 'text', text: 'Tell support' }] },
        { type: 'taskList', attrs: { localId: 't2' }, content: [{ type: 'taskItem', attrs: { localId: '2', state: 'DONE' }, content: [{ type: 'text', text: 'Write the FAQ' }] }] },
        { type: 'taskItem', attrs: { localId: '3', state: 'TODO' }, content: [{ type: 'text', text: 'Turn it on' }] },
      ],
    },
    { type: 'decisionList', content: [{ type: 'decisionItem', attrs: { state: 'DECIDED' }, content: [{ type: 'text', text: 'Ship to EU first' }] }] },
    { type: 'panel', attrs: { panelType: 'custom', panelColor: '#eae6ff', panelIconText: '🧪' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Custom panel' }] }] },
    { type: 'extension', attrs: { extensionKey: 'toc', extensionType: 'com.atlassian.confluence.macro.core', parameters: { macroParams: { maxLevel: { value: '2' } } } } },
    { type: 'extension', attrs: { extensionKey: 'jira', parameters: { macroParams: { key: { value: 'PAY-7' } } } } },
    { type: 'mediaSingle', attrs: { layout: 'center', width: 60 }, content: [{ type: 'media', attrs: { id: 'file-1', type: 'file', collection: 'c', alt: 'Flow' } }] },
    { type: 'mediaGroup', content: [{ type: 'media', attrs: { id: 'file-2', type: 'file', collection: 'c' } }] },
    { type: 'codeBlock', attrs: { language: 'bash' }, content: [{ type: 'text', text: 'flags set rollout 10' }] },
    { type: 'rule' },
  ],
};

export const CONFLUENCE_FILES = [
  { id: '11111111-1111-1111-1111-111111111111', name: 'flow.png', mime: 'image/png', fileId: 'file-1' },
  { id: '22222222-2222-2222-2222-222222222222', name: 'plan.pdf', mime: 'application/pdf', fileId: 'file-2' },
];
