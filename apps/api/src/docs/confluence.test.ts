import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ConfluenceClient, mediaHostAllowed, nextPath } from './confluence-api.js';
import { confluenceContentId, layout, mediaMarkdown } from './confluence.service.js';
import { adfToMarkdown } from './docs.js';

const SITE = 'https://acme.atlassian.net';

test('Confluence page and blog post addresses on the site give their id; other sites give none', () => {
  assert.equal(confluenceContentId(`${SITE}/wiki/spaces/ACME/pages/123/Title`, SITE), '123');
  assert.equal(confluenceContentId(`${SITE}/wiki/spaces/ACME/pages/edit-v2/123`, SITE), '123');
  assert.equal(confluenceContentId(`${SITE}/wiki/spaces/ACME/blog/2026/12/01/456/Release`, SITE), '456');
  assert.equal(confluenceContentId(`${SITE}/wiki/pages/viewpage.action?pageId=789`, SITE), '789');
  assert.equal(confluenceContentId('https://other.atlassian.net/wiki/spaces/X/pages/123', SITE), null);
  assert.equal(confluenceContentId('not a url', SITE), null);
});

test('the tree follows Confluence: home at the top, pages under parents, folders kept, posts under a blog page', () => {
  const e = (id: string, kind: 'page' | 'blogpost' | 'folder', parentId: string | null, position: number | null, title = id, createdAt: string | null = null) =>
    ({ id, kind, parentId, position, title, createdAt });
  const places = layout([
    e('home', 'page', null, 0),
    e('b', 'page', 'home', 2), e('a', 'page', 'home', 1), e('orphan', 'page', 'gone', null),
    e('folder', 'folder', 'a', 5), e('inFolder', 'page', 'folder', 1),
    e('post1', 'blogpost', null, null, 'Old', '2026-01-01'), e('post2', 'blogpost', null, null, 'New', '2026-06-01'),
    e('blog', 'folder', null, 99),
  ], 'home', 'blog');
  assert.deepEqual(places.get('home'), { parent: null, position: 1 });
  assert.deepEqual(places.get('a'), { parent: 'home', position: 1 });
  assert.deepEqual(places.get('b'), { parent: 'home', position: 2 });
  assert.equal(places.get('orphan')!.parent, 'home');
  assert.equal(places.get('inFolder')!.parent, 'folder');
  assert.equal(places.get('folder')!.parent, 'a');
  assert.equal(places.get('blog')!.parent, 'home');
  assert.deepEqual([places.get('post2'), places.get('post1')], [{ parent: 'blog', position: 1 }, { parent: 'blog', position: 2 }]);
});

test('a parent chain that loops is cut at the top level', () => {
  const places = layout([
    { id: 'x', kind: 'page', parentId: 'y', position: 1, title: 'x', createdAt: null },
    { id: 'y', kind: 'page', parentId: 'x', position: 1, title: 'y', createdAt: null },
  ], null, 'blog');
  assert.ok([places.get('x')!.parent, places.get('y')!.parent].includes(null));
});

test('pictures show inline, other files are links, and missing files are named', () => {
  const files = [
    { id: 'u1', name: 'flow.png', mime: 'image/png', fileId: 'f1' },
    { id: 'u2', name: 'spec.pdf', mime: 'application/pdf', fileId: 'f2' },
  ];
  assert.equal(mediaMarkdown({ id: 'f1', alt: 'Payment flow' }, files), '![Payment flow](attachment:u1)');
  assert.equal(mediaMarkdown({ id: 'f2' }, files), '[📎 spec.pdf](attachment:u2)');
  assert.equal(mediaMarkdown({ id: 'zz', __fileName: 'spec.pdf' }, files), '[📎 spec.pdf](attachment:u2)');
  assert.equal(mediaMarkdown({ id: 'zz', alt: 'gone.png' }, files), '*(file not copied: gone.png)*');
});

test('Confluence-only blocks become Markdown, and links to copied pages become refs', () => {
  const md = adfToMarkdown({
    type: 'doc',
    content: [
      { type: 'paragraph', content: [{ type: 'status', attrs: { text: 'Done' } }, { type: 'text', text: ' on ' }, { type: 'date', attrs: { timestamp: String(Date.UTC(2026, 11, 1)) } }] },
      { type: 'paragraph', content: [
        { type: 'inlineCard', attrs: { url: `${SITE}/wiki/spaces/X/pages/5/Spec` } },
        { type: 'text', text: ' and ' },
        { type: 'text', text: 'the runbook', marks: [{ type: 'link', attrs: { href: `${SITE}/wiki/spaces/X/pages/6` } }] },
        { type: 'text', text: ' and ' },
        { type: 'inlineExtension', attrs: { extensionKey: 'jira', parameters: { macroParams: { key: { value: 'PE-12' } } } } },
      ] },
      { type: 'expand', attrs: { title: 'More' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hidden' }] }] },
      { type: 'mediaSingle', content: [{ type: 'media', attrs: { id: 'f1' } }] },
      { type: 'extension', attrs: { extensionKey: 'toc' } },
      { type: 'extension', attrs: { extensionKey: 'gliffy' } },
      { type: 'decisionList', content: [{ type: 'decisionItem', content: [{ type: 'text', text: 'Ship it' }] }] },
    ],
  }, {
    media: (a) => `![](attachment:${a.id})`,
    link: (url) => (url.includes('/pages/5') ? 'CT-DOC-1' : url.includes('/pages/6') ? 'CT-DOC-2' : null),
  });
  assert.match(md, /\*\*\[DONE\]\*\* on 2026-12-01/);
  assert.match(md, /CT-DOC-1 and \[the runbook\]\(CT-DOC-2\) and PE-12/);
  assert.match(md, /\*\*More\*\*\n\nHidden/);
  assert.match(md, /!\[\]\(attachment:f1\)/);
  assert.match(md, /\*\(Confluence gliffy macro, not copied\)\*/);
  assert.doesNotMatch(md, /toc/);
  assert.match(md, /- ✅ Ship it/);
});

test('next links stay on the site, under /wiki', () => {
  assert.equal(nextPath('/wiki/api/v2/spaces?cursor=x'), '/wiki/api/v2/spaces?cursor=x');
  assert.equal(nextPath('/rest/api/content/search?cursor=y'), '/wiki/rest/api/content/search?cursor=y');
  assert.equal(nextPath('https://evil.example/x'), null);
  assert.equal(nextPath(undefined), null);
});

test('downloads follow Confluence on to the media service only, and without the token', async () => {
  assert.ok(mediaHostAllowed('api.media.atlassian.com', SITE));
  assert.ok(mediaHostAllowed('acme.atlassian.net', SITE));
  assert.ok(!mediaHostAllowed('evil.example', SITE));
  assert.ok(!mediaHostAllowed('atlassian.com.evil.example', SITE));

  const seen: { url: string; auth: string | null }[] = [];
  const fetcher = (async (url: URL, init: RequestInit) => {
    seen.push({ url: String(url), auth: (init.headers as Record<string, string>).authorization ?? null });
    if (String(url).startsWith(SITE)) return new Response(null, { status: 302, headers: { location: 'https://api.media.atlassian.com/file/abc?token=t' } });
    return new Response(Buffer.from('hello'), { status: 200, headers: { 'content-length': '5' } });
  }) as unknown as typeof fetch;
  const client = new ConfluenceClient(SITE, 'a@b.c', 'tok', fetcher, async () => {});
  assert.equal(String(await client.download('123', 'att1', 100)), 'hello');
  assert.ok(seen[0].auth?.startsWith('Basic '));
  assert.equal(seen[1].auth, null);
  assert.equal(await client.download('123', 'att1', 3), null, 'too large: not kept');

  const evil = new ConfluenceClient(SITE, 'a@b.c', 'tok', (async () =>
    new Response(null, { status: 302, headers: { location: 'https://evil.example/steal' } })) as unknown as typeof fetch, async () => {});
  await assert.rejects(evil.download('123', 'att1', 100), /does not follow/);
});

test('lists follow next links, and a rate limit waits and tries again', async () => {
  let calls = 0;
  const fetcher = (async (url: URL) => {
    calls++;
    if (calls === 1) return new Response('{}', { status: 429, headers: { 'retry-after': '1' } });
    const cursor = url.searchParams.get('cursor');
    const body = cursor
      ? { results: [{ id: '2', key: 'B', name: 'Beta', type: 'global' }], _links: {} }
      : { results: [{ id: '1', key: 'A', name: 'Alpha', type: 'personal' }], _links: { next: '/wiki/api/v2/spaces?cursor=2' } };
    return new Response(JSON.stringify(body), { status: 200 });
  }) as unknown as typeof fetch;
  const spaces = await new ConfluenceClient(SITE, 'a@b.c', 'tok', fetcher, async () => {}).spaces();
  assert.deepEqual(spaces.map((s) => s.key), ['B', 'A'], 'global spaces first');
  assert.equal(calls, 3);
});

test('pool runs at most n at a time, covers every item, and stops taking new ones on stop', async () => {
  const { pool } = await import('./confluence.service.js');
  let live = 0;
  let peak = 0;
  const seen: number[] = [];
  await pool([1, 2, 3, 4, 5, 6, 7], 3, async (n) => {
    live++;
    peak = Math.max(peak, live);
    await new Promise((r) => setTimeout(r, 5));
    seen.push(n);
    live--;
  });
  assert.equal(peak, 3);
  assert.deepEqual(seen.sort(), [1, 2, 3, 4, 5, 6, 7]);
  const done: number[] = [];
  await pool([1, 2, 3, 4, 5], 1, async (n) => void done.push(n), () => done.length >= 2);
  assert.deepEqual(done, [1, 2]);
});
