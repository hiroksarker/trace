import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pageUrls, parseAtlassianUrl, tinyLink, tinyLinkId } from './links.js';

const SITE = 'https://acme.atlassian.net';

test('Confluence page addresses on the connected site are read by id, with the title when there is one', () => {
  assert.deepEqual(parseAtlassianUrl(`${SITE}/wiki/spaces/ACME/pages/123456/Payments+Rollout+%26+Plan`, SITE),
    { kind: 'page', id: '123456', title: 'Payments Rollout & Plan', space: 'ACME' });
  assert.deepEqual(parseAtlassianUrl(`${SITE}/wiki/spaces/ACME/pages/edit-v2/77`, SITE), { kind: 'page', id: '77', title: null, space: 'ACME' });
  assert.deepEqual(parseAtlassianUrl(`${SITE}/wiki/spaces/ACME/blog/2026/12/01/456/Release`, SITE), { kind: 'page', id: '456', title: 'Release', space: 'ACME' });
  assert.deepEqual(parseAtlassianUrl(`${SITE}/wiki/pages/viewpage.action?pageId=789`, SITE), { kind: 'page', id: '789', title: null, space: null });
  assert.deepEqual(parseAtlassianUrl('/wiki/spaces/ACME/pages/42/Home#Section-1', SITE), { kind: 'page', id: '42', title: 'Home', space: 'ACME' });
  assert.deepEqual(parseAtlassianUrl(`${SITE}/wiki/display/ACME/Release+Notes`, SITE), { kind: 'page', id: null, title: 'Release Notes', space: 'ACME' });
});

test('another Atlassian site is matched by title only, since its page ids are its own', () => {
  assert.deepEqual(parseAtlassianUrl('https://globex.atlassian.net/wiki/spaces/PE/pages/999/Menu+Sync', SITE),
    { kind: 'page', id: null, title: 'Menu Sync', space: 'PE' });
  assert.equal(parseAtlassianUrl('https://globex.atlassian.net/wiki/pages/viewpage.action?pageId=999', SITE), null);
});

test('Jira issue links on any Atlassian site name their issue', () => {
  assert.deepEqual(parseAtlassianUrl('https://globex.atlassian.net/browse/ENG-4210', SITE), { kind: 'issue', key: 'ENG-4210' });
  assert.deepEqual(parseAtlassianUrl(`${SITE}/browse/pe-12/`, SITE), { kind: 'issue', key: 'PE-12' });
  assert.deepEqual(parseAtlassianUrl(`${SITE}/jira/software/projects/PE/boards/1?selectedIssue=PE-5`, SITE), { kind: 'issue', key: 'PE-5' });
  assert.equal(parseAtlassianUrl(`${SITE}/issues/?filter=10042`, SITE), null);
  assert.equal(parseAtlassianUrl(`${SITE}/secure/Dashboard.jspa`, SITE), null);
});

test('files, tiny links and other hosts', () => {
  assert.deepEqual(parseAtlassianUrl(`${SITE}/wiki/download/attachments/123/flow%20chart.png?version=1&api=v2`, SITE), { kind: 'file', pageId: '123', name: 'flow chart.png' });
  for (const id of ['1', '255', '65536', '123456789', '4294967296', '98765432101']) assert.equal(tinyLinkId(tinyLink(id)), id);
  assert.deepEqual(parseAtlassianUrl(`${SITE}/wiki/x/${tinyLink('123456789')}`, SITE), { kind: 'page', id: '123456789', title: null, space: null });
  assert.equal(parseAtlassianUrl('https://example.com/wiki/spaces/X/pages/1', SITE), null);
  assert.equal(parseAtlassianUrl('not a url', null), null);
});

test('a page’s links are found in its Markdown and in its document', () => {
  const urls = pageUrls(
    'See [the plan](https://acme.atlassian.net/wiki/spaces/A/pages/1/Plan) and https://globex.atlassian.net/browse/PE-2.\n[rel](/wiki/spaces/A/pages/3)',
    { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x', marks: [{ type: 'link', attrs: { href: 'https://acme.atlassian.net/browse/PE-4' } }] }] }] },
  );
  assert.deepEqual(urls.sort(), [
    '/wiki/spaces/A/pages/3',
    'https://acme.atlassian.net/browse/PE-4',
    'https://acme.atlassian.net/wiki/spaces/A/pages/1/Plan',
    'https://globex.atlassian.net/browse/PE-2',
  ]);
});

test('a link with brackets in its #section is still found and keyed without the section', async () => {
  const { linkKey } = await import('./links.js');
  const body = 'See [v4.60](https://acme.atlassian.net/wiki/spaces/POS/pages/42/Releases#Release-238---(V-4.60.19)) now.';
  const keys = new Set(pageUrls(body, null).map(linkKey));
  assert.deepEqual([...keys], ['https://acme.atlassian.net/wiki/spaces/POS/pages/42/Releases']);
  assert.equal(linkKey('https://x.atlassian.net/browse/PE-1#comment-3'), 'https://x.atlassian.net/browse/PE-1');
});
