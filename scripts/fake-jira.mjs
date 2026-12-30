// A stand-in for Jira Cloud's REST API, for the smoke test, CI and screenshots.
// Serves 240 made-up issues in project FJ with a custom workflow, sprints, epics,
// rich-text descriptions and acceptance criteria. Sign in with
// qa@example.com and the token fake-jira-token.
//   PORT=4030 node scripts/fake-jira.mjs
// To test keeping copies up to date: PUT /rest/api/3/issue/FJ-1010 {"fields":{"summary":"..."}}
// changes an issue (here `status: {name}` works too, unlike real Jira, which uses transitions),
// POST /rest/api/3/issue {"fields":{"summary","issuetype":{"name"}}} adds one, and POST /__reset undoes both.
import { createServer } from 'node:http';

const PORT = Number(process.env.PORT ?? 4030);
const EMAIL = 'qa@example.com';
const TOKEN = 'fake-jira-token';
// DELAY_MS slows each search page, to watch a sync's progress in screenshots.
const DELAY_MS = Number(process.env.DELAY_MS ?? 0);

const doc = (...paragraphs) => ({
  type: 'doc', version: 1,
  content: paragraphs.map((p) => (Array.isArray(p)
    ? { type: 'bulletList', content: p.map((t) => ({ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] })) }
    : { type: 'paragraph', content: [{ type: 'text', text: p }] })),
});

const STATUSES = [
  ['BACKLOG', 'To Do'], ['To Do', 'To Do'], ['SPEC REVIEW', 'To Do'], ['In Progress', 'In Progress'], ['On Hold', 'In Progress'],
  ['Ready for QA', 'In Progress'], ['Ready for UAT', 'To Do'], ['IN PROD', 'Done'], ['IN PROD', 'Done'], ['OBSOLETE', 'Done'],
];
const AREAS = ['Checkout', 'Menu', 'Payments', 'Kiosk', 'Reports', 'Loyalty', 'Mobile ordering', 'Notifications'];
const THINGS = ['shows the wrong total', 'times out on slow networks', 'needs a retry button', 'loses the cart on refresh',
  'should support gift cards', 'export to CSV', 'add an audit trail', 'translate error messages', 'speed up first load'];
const PEOPLE = [null, { displayName: 'Ann Lee', emailAddress: 'ann@example.com' }, { displayName: 'Raj Patel' }, { displayName: 'Mia Chen' }];

// Project FJ's versions, oldest first as Jira lists them, with drivers by account id.
const VERSIONS = [
  { id: '20001', name: 'Release 7.04', released: true, archived: true, startDate: '2026-06-01', releaseDate: '2026-06-30', description: 'Spring clean-up' },
  { id: '20002', name: 'Release 7.05', released: true, archived: false, startDate: '2026-07-01', releaseDate: '2026-08-14', description: 'Loyalty points', driver: 'acc-ann' },
  { id: '20003', name: 'Release 6.0.9', released: false, archived: false, startDate: '2026-09-29', description: 'Unit test coverage for core services', driver: 'acc-raj' },
  { id: '20004', name: 'Release 7.07', released: false, archived: false, startDate: '2026-10-15', releaseDate: '2026-12-10', description: 'Card processor integration', driver: 'acc-mia' },
  { id: '20005', name: 'Release 7.08', released: false, archived: false, description: 'Design system and kiosk polish', driver: 'acc-mia' },
  { id: '20006', name: 'Release 6.1.9', released: false, archived: false, startDate: '2026-12-22', releaseDate: '2027-01-15', driver: 'acc-ann' },
];
const ACCOUNTS = { 'acc-ann': { displayName: 'Ann Lee', emailAddress: 'ann@example.com' }, 'acc-raj': { displayName: 'Raj Patel' }, 'acc-mia': { displayName: 'Mia Chen' } };

const issues = [];
const day = 86_400_000;
const now = Date.UTC(2026, 11, 19, 9, 0);
for (let i = 1; i <= 240; i++) {
  const epic = i <= 8;
  const bug = !epic && i % 4 === 0;
  // Subtasks belong to the story or task just before them, as in Jira.
  const sub = !epic && !bug && i % 11 === 0;
  const plain = (j) => j > 8 && j % 4 !== 0 && j % 11 !== 0;
  const owner = sub ? [i - 1, i - 2, i - 3].find(plain) : null;
  const ask = !epic && !bug && !sub && i % 13 === 0;
  const [status, category] = STATUSES[i % STATUSES.length];
  const area = AREAS[i % AREAS.length];
  const created = new Date(now - (240 - i) * day * 0.6 - 3 * 3600_000);
  issues.push({
    id: String(10000 + i),
    key: `FJ-${1000 + i}`,
    fields: {
      summary: epic ? `${area} 2.0` : `[${area}] ${THINGS[i % THINGS.length]}`,
      issuetype: sub
        ? { name: i % 22 ? 'Dev Subtask' : 'QA Subtask', subtask: true }
        : { name: epic ? 'Epic' : bug ? 'Bug' : ask ? 'Customer Ask' : i % 3 ? 'Story' : 'Task', subtask: false },
      status: { name: status, statusCategory: { name: category } },
      priority: { name: ['Medium', 'High', 'Highest', 'Low', 'Medium'][i % 5] },
      parent: epic ? undefined : { key: `FJ-${1000 + (owner ?? (i % 8) + 1)}` },
      fixVersions: i % 5 === 0 ? [{ name: 'Release 7.07' }] : i % 7 === 0 ? [{ name: VERSIONS[i % 3 ? 5 : 2].name }] : [],
      labels: [area.toLowerCase().replace(/\s+/g, '-'), ...(i % 6 === 0 ? ['triaged'] : [])],
      components: i % 7 === 0 ? [{ name: 'Core' }, { name: 'Payment processors' }] : [{ name: area }],
      assignee: PEOPLE[i % PEOPLE.length],
      description: doc(`As a guest, ${THINGS[i % THINGS.length]} in ${area.toLowerCase()}.`, ['Seen on iOS and web', 'Started after 7.06']),
      created: created.toISOString().replace('Z', '+0000'),
      // Never after `now`, so a later sync only finds issues changed through the API below.
      updated: new Date(Math.min(created.getTime() + (i % 9) * day, now)).toISOString().replace('Z', '+0000'),
      customfield_10020: i % 2 ? [
        { name: 'Sprint 90', state: 'closed', startDate: '2026-11-18T09:00:00.000Z', endDate: '2026-12-01T17:00:00.000Z' },
        { name: 'Sprint 91', state: i > 200 ? 'active' : 'closed', startDate: '2026-12-02T09:00:00.000Z', endDate: '2026-12-15T17:00:00.000Z' },
      ] : [],
      // Sized with the older points field or the newer one; every fifth isn't sized, and epics never are.
      customfield_10016: !epic && i % 5 && i % 3 ? (i % 4) + 0.5 : null,
      customfield_10026: !epic && i % 5 && !(i % 3) ? (i % 4) + 1 : null,
      // Half the epics have a due date, so they land on the roadmap.
      duedate: epic && i % 2 ? `2027-0${2 + (i % 4)}-15` : null,
      customfield_10050: bug ? { value: ['Critical', 'Major', 'Minor'][i % 3] } : null,
      customfield_10100: epic || bug ? null : doc(['The guest sees a clear message', 'Support can find it in the audit log']),
    },
  });
}

// A subtask is always in its parent's sprint.
for (const i of issues) if (i.fields.issuetype.subtask) i.fields.customfield_10020 = issues.find((p) => p.key === i.fields.parent.key).fields.customfield_10020;

// Comments and links. FJ-1009 has more comments than a search gives, and one only admins may see.
for (const i of issues) i.fields.comment = { comments: [], maxResults: 20, total: 0, startAt: 0 };
const byKey = (key) => issues.find((i) => i.key === key).fields;
const said = (id, who, text, more = {}) => ({
  id: String(id), author: { accountId: `acc-${who.displayName.split(' ')[0].toLowerCase()}`, ...who },
  body: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'See ' }, { type: 'text', text, marks: [{ type: 'link', attrs: { href: 'https://example.com/spec' } }] }] }] },
  created: `2026-12-0${1 + (id % 9)}T10:00:00.000+0000`, updated: `2026-12-0${1 + (id % 9)}T10:00:00.000+0000`, ...more,
});
byKey('FJ-1010').comment.comments = [said(30001, PEOPLE[2], 'the spec'), said(30002, PEOPLE[3], 'this answer', { parentId: 30001 }), said(30003, PEOPLE[1], 'the secret', { visibility: { type: 'role', value: 'Administrators' } })];
byKey('FJ-1009').comment.comments = Array.from({ length: 25 }, (_, n) => said(31000 + n, PEOPLE[1 + (n % 3)], `note ${n + 1}`));
for (const i of issues) i.fields.comment.total = i.fields.comment.comments.length;
const BLOCKS = { id: '1', name: 'Blocks', inward: 'is blocked by', outward: 'blocks' };
byKey('FJ-1010').issuelinks = [{ id: '40001', type: BLOCKS, outwardIssue: { key: 'FJ-1200' } }];
byKey('FJ-1200').issuelinks = [{ id: '40001', type: BLOCKS, inwardIssue: { key: 'FJ-1010' } }];

// POST /__reset puts every issue back, so the smoke test can run again.
const pristine = JSON.stringify(issues);

// ---- Confluence: two spaces, a page tree with a folder, a blog post, files and comments ----
// To test keeping a copy up to date: PUT /__confluence/pages/6002 {"title","text"} saves a new
// version, POST /__confluence/pages/6002/comments {"text"} adds a comment, DELETE
// /__confluence/pages/6005 deletes a page; POST /__reset undoes all of it.
const adf = (...blocks) => ({ type: 'doc', version: 1, content: blocks });
const para = (...content) => ({ type: 'paragraph', content: content.map((c) => (typeof c === 'string' ? { type: 'text', text: c } : c)) });
// A small diagram for the payments page.
const PNG = Buffer.from(
  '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',
  'base64',
);
function confluenceSeed() {
  const t = (d) => new Date(Date.UTC(2026, 10, d, 10)).toISOString();
  return {
    spaces: [
      { id: '7001', key: 'ACMETECH', name: 'Acme Technology', type: 'global', homepageId: '6000' },
      { id: '7002', key: 'QA', name: 'QA Handbook', type: 'global', homepageId: '6600' },
    ],
    pages: [
      { id: '6000', kind: 'page', spaceId: '7001', title: 'Acme Technology', parentId: null, parentType: null, position: 0, version: 3, created: t(1),
        body: adf({ type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Welcome' }] }, para('Engineering docs for Acme. Start with ', { type: 'text', text: 'Architecture', marks: [{ type: 'link', attrs: { href: `http://localhost:${PORT}/wiki/spaces/ACMETECH/pages/6001/Architecture` } }] }, '.')) },
      { id: '6001', kind: 'page', spaceId: '7001', title: 'Architecture', parentId: '6000', parentType: 'page', position: 1, version: 2, created: t(2),
        body: adf(para('How the platform fits together.'), { type: 'extension', attrs: { extensionKey: 'toc' } }) },
      { id: '6002', kind: 'page', spaceId: '7001', title: 'Onboarding', parentId: '6000', parentType: 'page', position: 2, version: 1, created: t(3),
        body: adf({ type: 'taskList', content: [{ type: 'taskItem', attrs: { state: 'DONE' }, content: [{ type: 'text', text: 'Get a laptop' }] }, { type: 'taskItem', attrs: { state: 'TODO' }, content: [{ type: 'text', text: 'Read the payments spec' }] }] }) },
      { id: '6003', kind: 'page', spaceId: '7001', title: 'Payments service', parentId: '6001', parentType: 'page', position: 1, version: 7, created: t(4),
        body: adf(
          para('Status: ', { type: 'status', attrs: { text: 'In review', color: 'yellow' } }, ' since ', { type: 'date', attrs: { timestamp: String(Date.UTC(2026, 11, 1)) } }),
          { type: 'mediaSingle', content: [{ type: 'media', attrs: { id: 'file-diagram', type: 'file', collection: 'contentId-6003', alt: 'Payment flow' } }] },
          para('Deploy it with ', { type: 'inlineCard', attrs: { url: `http://localhost:${PORT}/wiki/spaces/ACMETECH/pages/6004/Deploy+runbook` } }, '; tracked in ', { type: 'inlineExtension', attrs: { extensionKey: 'jira', parameters: { macroParams: { key: { value: 'FJ-1010' } } } } }, '.'),
          { type: 'expand', attrs: { title: 'Card rules' }, content: [para('Visa and Mastercard only.')] },
          { type: 'table', content: [
            { type: 'tableRow', content: [{ type: 'tableHeader', content: [para('Card')] }, { type: 'tableHeader', content: [para('3-D Secure')] }] },
            { type: 'tableRow', content: [{ type: 'tableCell', content: [para('Visa')] }, { type: 'tableCell', content: [para('Above 5000')] }] },
          ] },
          { type: 'mediaGroup', content: [{ type: 'media', attrs: { id: 'file-spec', type: 'file', collection: 'contentId-6003' } }] },
        ) },
      { id: '6004', kind: 'page', spaceId: '7001', title: 'Deploy runbook', parentId: '6100', parentType: 'folder', position: 1, version: 2, created: t(5),
        body: adf({ type: 'panel', attrs: { panelType: 'warning' }, content: [para('Never deploy on Fridays.')] }, { type: 'codeBlock', attrs: { language: 'bash' }, content: [{ type: 'text', text: 'make deploy ENV=prod' }] }) },
      { id: '6005', kind: 'page', spaceId: '7001', title: 'Old notes', parentId: '6002', parentType: 'page', position: 1, version: 1, created: t(6), body: adf(para('To be deleted.')) },
      { id: '6500', kind: 'blogpost', spaceId: '7001', title: 'Release 7.07 is out', parentId: null, parentType: null, position: null, version: 1, created: t(10),
        body: adf(para('Card processor integration shipped.')) },
      { id: '6600', kind: 'page', spaceId: '7002', title: 'QA Handbook', parentId: null, parentType: null, position: 0, version: 1, created: t(1), body: adf(para('How QA works here.')) },
    ],
    folders: [{ id: '6100', title: 'Runbooks', parentId: '6001', parentType: 'page', position: 2 }],
    attachments: [
      { id: 'att8001', pageId: '6003', title: 'payment-flow.png', mediaType: 'image/png', fileId: 'file-diagram', version: 1, data: PNG, modified: t(4) },
      { id: 'att8002', pageId: '6003', title: 'card-spec.pdf', mediaType: 'application/pdf', fileId: 'file-spec', version: 1, data: Buffer.from('%PDF-1.4 fake spec'), modified: t(4) },
    ],
    comments: [
      { id: '9001', pageId: '6003', inline: false, parentId: null, author: 'acc-ann', text: 'Do we need 3-D Secure for Amex?', modified: t(5) },
      { id: '9002', pageId: '6003', inline: false, parentId: '9001', author: 'acc-raj', text: 'Amex is out of scope for v1.', modified: t(5) },
      { id: '9003', pageId: '6003', inline: true, parentId: null, author: 'acc-mia', text: 'Which limit is this?', selection: 'Above 5000', resolved: true, modified: t(5) },
    ],
  };
}
let wiki = confluenceSeed();
const cfPage = (p) => ({
  id: p.id, status: 'current', title: p.title, spaceId: p.spaceId, parentId: p.parentId, parentType: p.parentType, position: p.position,
  authorId: 'acc-ann', createdAt: p.created, version: { number: p.version, createdAt: p.updated ?? p.created, authorId: p.editor ?? 'acc-ann' },
  _links: { webui: `/spaces/${wiki.spaces.find((s) => s.id === p.spaceId).key}/pages/${p.id}` },
});
/** A list page in Confluence's shape: `limit` results and a next link with a cursor. */
function cfList(url, all) {
  const limit = Math.min(Number(url.searchParams.get('limit') ?? 25), 250);
  const start = Number(url.searchParams.get('cursor') ?? 0);
  const results = all.slice(start, start + limit);
  const next = new URL(url);
  next.searchParams.set('cursor', String(start + limit));
  return { results, _links: start + limit < all.length ? { next: next.pathname + next.search } : {} };
}
const cfComment = (c) => ({
  id: c.id, status: 'current', pageId: c.pageId, version: { number: 1, createdAt: c.modified, authorId: c.author },
  body: { atlas_doc_format: { value: JSON.stringify(adf(para(c.text))), representation: 'atlas_doc_format' } },
  ...(c.inline ? { resolutionStatus: c.resolved ? 'resolved' : 'open', properties: { inlineOriginalSelection: c.selection } } : {}),
});

/** Confluence's REST API, the parts a sync reads. Returns true when it answered. */
function confluence(req, res, url) {
  const path = url.pathname;
  let m;
  if (path === '/wiki/api/v2/spaces') {
    const keys = url.searchParams.get('keys')?.split(',');
    return send(res, 200, cfList(url, wiki.spaces.filter((s) => !keys || keys.includes(s.key)).map((s) => ({ ...s, status: 'current' })))), true;
  }
  if ((m = /^\/wiki\/api\/v2\/spaces\/(\d+)\/(pages|blogposts)$/.exec(path))) {
    const kind = m[2] === 'pages' ? 'page' : 'blogpost';
    return send(res, 200, cfList(url, wiki.pages.filter((p) => p.spaceId === m[1] && p.kind === kind).map(cfPage))), true;
  }
  if ((m = /^\/wiki\/api\/v2\/folders\/(\d+)$/.exec(path))) {
    const f = wiki.folders.find((x) => x.id === m[1]);
    return send(res, f ? 200 : 404, f ? { ...f, type: 'folder', version: { number: 1 } } : { errors: [{ title: 'Not found' }] }), true;
  }
  if ((m = /^\/wiki\/api\/v2\/(pages|blogposts)\/(\d+)(?:\/(attachments|footer-comments|inline-comments))?$/.exec(path))) {
    const p = wiki.pages.find((x) => x.id === m[2]);
    // The requirement pages a ticket links to.
    if (!p && !m[3] && PAGES[m[2]]) {
      const old = PAGES[m[2]];
      return send(res, 200, { id: m[2], title: old.title, body: { atlas_doc_format: { value: JSON.stringify(old.body), representation: 'atlas_doc_format' } } }), true;
    }
    if (!p) return send(res, 404, { errors: [{ title: 'Not found' }] }), true;
    if (!m[3]) return send(res, 200, { ...cfPage(p), body: { atlas_doc_format: { value: JSON.stringify(p.body), representation: 'atlas_doc_format' } } }), true;
    if (m[3] === 'attachments') {
      return send(res, 200, cfList(url, wiki.attachments.filter((a) => a.pageId === p.id).map((a) => ({
        id: a.id, status: 'current', title: a.title, mediaType: a.mediaType, fileSize: a.data.length, fileId: a.fileId, version: { number: a.version },
        downloadLink: `/download/attachments/${p.id}/${a.title}?api=v2`, webuiLink: `/pages/viewpageattachments.action?pageId=${p.id}`,
      })))), true;
    }
    const inline = m[3] === 'inline-comments';
    return send(res, 200, cfList(url, wiki.comments.filter((c) => c.pageId === p.id && c.inline === inline && !c.parentId).map(cfComment))), true;
  }
  if ((m = /^\/wiki\/api\/v2\/(footer|inline)-comments\/(\d+)\/children$/.exec(path))) {
    return send(res, 200, cfList(url, wiki.comments.filter((c) => c.parentId === m[2]).map(cfComment))), true;
  }
  // Downloads go on to the media service, as Confluence Cloud's do.
  if ((m = /^\/wiki\/rest\/api\/content\/(\d+)\/child\/attachment\/([\w-]+)\/download$/.exec(path))) {
    const a = wiki.attachments.find((x) => x.pageId === m[1] && x.id === m[2]);
    if (!a) return send(res, 404, { message: 'not found' }), true;
    res.writeHead(302, { location: `/__media/${a.id}?token=signed` });
    return res.end(), true;
  }
  if (path === '/wiki/rest/api/user') {
    const who = ACCOUNTS[url.searchParams.get('accountId')];
    return send(res, who ? 200 : 404, who ? { accountId: url.searchParams.get('accountId'), publicName: who.displayName, displayName: who.displayName, email: who.emailAddress ?? '' } : { message: 'no such user' }), true;
  }
  if (path === '/wiki/rest/api/content/search') {
    const cql = url.searchParams.get('cql') ?? '';
    const space = /space\s*=\s*"([^"]+)"/.exec(cql)?.[1];
    const minutes = Number(/now\("-(\d+)m"\)/.exec(cql)?.[1] ?? 1e9);
    const since = Date.now() - minutes * 60_000;
    const inSpace = (pageId) => wiki.pages.some((p) => p.id === pageId && wiki.spaces.find((s) => s.id === p.spaceId)?.key === space);
    const found = [
      ...wiki.comments.filter((c) => inSpace(c.pageId) && Date.parse(c.modified) >= since).map((c) => ({ id: c.id, type: 'comment', container: { id: c.pageId, type: 'page' } })),
      ...wiki.attachments.filter((a) => inSpace(a.pageId) && Date.parse(a.modified) >= since).map((a) => ({ id: a.id, type: 'attachment', container: { id: a.pageId, type: 'page' } })),
    ];
    return send(res, 200, { results: found, _links: {} }), true;
  }
  // Test helpers: change Confluence as a person would.
  if ((m = /^\/__confluence\/pages\/(\d+)(\/comments)?$/.exec(path))) {
    const p = wiki.pages.find((x) => x.id === m[1]);
    if (!p) return send(res, 404, { message: 'no such page' }), true;
    if (req.method === 'DELETE') {
      wiki.pages = wiki.pages.filter((x) => x !== p);
      return res.writeHead(204).end(), true;
    }
    readBody(req).then((b) => {
      const now = new Date().toISOString();
      if (m[2]) {
        wiki.comments.push({ id: String(9100 + wiki.comments.length), pageId: p.id, inline: false, parentId: null, author: 'acc-mia', text: b.text ?? 'New comment', modified: now });
      } else {
        if (b.title) p.title = b.title;
        if (b.text) p.body = adf(para(b.text));
        if (b.parentId) p.parentId = b.parentId;
        p.version++;
        p.updated = now;
        p.editor = 'acc-raj';
      }
      res.writeHead(204).end();
    });
    return true;
  }
  return false;
}

const FIELDS = [
  { id: 'summary', name: 'Summary' },
  { id: 'customfield_10020', name: 'Sprint', schema: { custom: 'com.pyxis.greenhopper.jira:gh-sprint' } },
  { id: 'customfield_10016', name: 'Story point estimate' },
  { id: 'customfield_10026', name: 'Story Points' },
  { id: 'customfield_10050', name: 'Severity' },
  { id: 'customfield_10100', name: 'Acceptance Criteria' },
];

// Project FJ's create screens, in the shapes Jira gives: by field id, with choices and defaults.
const FT = 'com.atlassian.jira.plugin.system.customfieldtypes';
const options = (...values) => values.map((value, i) => ({ id: String(500 + i), value }));
const field = (fieldId, name, schema, more = {}) => ({ fieldId, key: fieldId, name, required: false, hasDefaultValue: false, schema, ...more });
const custom = (n, name, type, items, kind, more) => field(`customfield_${n}`, name, { type, ...(items ? { items } : {}), custom: `${FT}:${kind}`, customId: n }, more);
const need = { required: true };
const STORY_SCREEN = [
  field('assignee', 'Assignee', { type: 'user', system: 'assignee' }),
  field('attachment', 'Attachment', { type: 'array', items: 'attachment', system: 'attachment' }),
  field('components', 'Components', { type: 'array', items: 'component', system: 'components' }, need),
  field('customfield_10020', 'Sprint', { type: 'array', items: 'json', custom: 'com.pyxis.greenhopper.jira:gh-sprint' }),
  custom(10125, 'POD Name', 'option', null, 'select', { allowedValues: options('Payments', 'Regular features & bug fixes', 'Infra, DevSecOps'), hasDefaultValue: true, defaultValue: { id: '501', value: 'Regular features & bug fixes' } }),
  custom(10240, 'PM Owner', 'option', null, 'select', { allowedValues: options('Ann', 'Raj', 'Other'), hasDefaultValue: true, defaultValue: { id: '502', value: 'Other' } }),
  custom(10460, 'UAT Assignee', 'user', null, 'userpicker'),
  custom(10495, 'Planning Quarter', 'option', null, 'select', { allowedValues: options('Q1 2027', 'Q2 2027') }),
  custom(10777, 'Design Link', 'string', null, 'url'),
  custom(10971, 'Triage', 'option', null, 'select', { ...need, allowedValues: options('Not Triaged', 'Triaged - Backlog', 'Triaged - Next Sprint'), hasDefaultValue: true, defaultValue: { id: '500', value: 'Not Triaged' } }),
  custom(11048, 'Adjusted Story Points', 'number', null, 'float'),
  custom(11058, 'Prod due date for partner', 'date', null, 'datepicker'),
  custom(11076, 'Projected UAT completion time', 'date', null, 'datepicker'),
  custom(11308, 'QA Estimation', 'number', null, 'float'),
  custom(11331, 'Partner', 'array', 'option', 'multiselect', { ...need, allowedValues: [...options('All partners', 'Harbour Arena', 'City Zoo', 'Bay Cinema', 'North Stadium', 'Pier Market', 'Lake Resort', 'Hill Theatre'), { id: '599', value: 'Closed venue', disabled: true }] }),
  custom(11339, 'Feature Flag', 'array', 'option', 'multicheckboxes', { allowedValues: options('Yes', 'No') }),
  custom(11900, 'Risk matrix', 'any', null, 'some-app-field'),
  field('description', 'Description', { type: 'string', system: 'description' }),
  field('duedate', 'Due date', { type: 'date', system: 'duedate' }),
  field('fixVersions', 'Fix versions', { type: 'array', items: 'version', system: 'fixVersions' }),
  field('issuelinks', 'Linked Issues', { type: 'array', items: 'issuelinks', system: 'issuelinks' }),
  field('issuetype', 'Issue Type', { type: 'issuetype', system: 'issuetype' }, need),
  field('labels', 'Labels', { type: 'array', items: 'string', system: 'labels' }),
  field('parent', 'Parent', { type: 'issuelink', system: 'parent' }),
  field('priority', 'Priority', { type: 'priority', system: 'priority' }, { hasDefaultValue: true, defaultValue: { id: '3', name: 'Medium' } }),
  field('project', 'Project', { type: 'project', system: 'project' }, need),
  field('summary', 'Summary', { type: 'string', system: 'summary' }, need),
];
const BUG_SCREEN = [
  ...STORY_SCREEN.map((f) => (f.name === 'Feature Flag' ? { ...f, required: true } : f)),
  custom(10021, 'Flagged', 'array', 'option', 'multicheckboxes', { allowedValues: options('Impediment') }),
  custom(10083, 'Repro Rate', 'option', null, 'select', { allowedValues: options('Always', 'Sometimes', 'Once') }),
  custom(10216, 'Regression', 'array', 'option', 'multicheckboxes', { ...need, allowedValues: options('Yes', 'No') }),
  custom(10297, 'Customer Request', 'string', null, 'textarea'),
  custom(10593, 'Product Type', 'array', 'option', 'multiselect', { ...need, allowedValues: options('Kiosk', 'Web ordering', 'Reports', 'Menu') }),
  field('environment', 'Environment', { type: 'string', system: 'environment' }),
];
const CREATE_TYPES = [['1', 'Epic'], ['2', 'Story'], ['3', 'Bug'], ['4', 'Dev Subtask'], ['5', 'Release Note']];

const STATUS_CATEGORY = Object.fromEntries(STATUSES);

/** Applies an edit to an issue's fields, as Jira does, and marks it updated now. */
function edit(issue, fields) {
  for (const [k, v] of Object.entries(fields ?? {})) {
    if (k === 'status') issue.fields.status = { name: v.name, statusCategory: { name: STATUS_CATEGORY[v.name] ?? 'In Progress' } };
    else if (k === 'description' && typeof v === 'string') issue.fields.description = doc(v);
    else issue.fields[k] = v;
    // Subtasks move along, and Jira doesn't mark them as updated.
    if (k === 'customfield_10020') for (const i of issues) if (i.fields.issuetype.subtask && i.fields.parent?.key === issue.key) i.fields[k] = v;
  }
  issue.fields.updated = new Date().toISOString().replace('Z', '+0000');
}

function readBody(req) {
  return new Promise((resolve) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => resolve(JSON.parse(body || '{}')));
  });
}

function send(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

// Confluence pages a ticket can link to, by id.
const PAGES = {
  5001: {
    title: 'Checkout payment spec',
    body: doc(
      'Payment rules for checkout.',
      ['Orders above 5000 need 3-D Secure before the charge.', 'A declined card keeps the cart as it was.', 'Only Visa and Mastercard are accepted in v1.'],
      'Product decision, 12 Dec: a failed payment never creates an order.',
    ),
  },
  5002: { title: 'Loyalty points rules', body: doc('Points are earned on paid orders only.', ['1 point per 10 spent.', 'Refunds take the points back.']) },
};

createServer((req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  // The media service: a signed address, no account needed.
  const media = /^\/__media\/([\w-]+)$/.exec(url.pathname);
  if (media && url.searchParams.get('token') === 'signed') {
    const a = wiki.attachments.find((x) => x.id === media[1]);
    if (!a) return send(res, 404, {});
    res.writeHead(200, { 'content-type': a.mediaType, 'content-length': a.data.length });
    return void res.end(a.data);
  }
  const auth = Buffer.from((req.headers.authorization ?? '').replace(/^Basic /, ''), 'base64').toString();
  if (auth !== `${EMAIL}:${TOKEN}`) return send(res, 401, { errorMessages: ['Client must be authenticated to access this resource.'] });
  if (url.pathname === '/rest/api/3/myself') return send(res, 200, { accountId: 'fake-1', displayName: 'QA Bot', emailAddress: EMAIL });
  if (url.pathname === '/rest/api/3/field') return send(res, 200, FIELDS);
  // Requirement pages: every issue links the payment spec, and the spec is a Confluence page.
  const remote = /^\/rest\/api\/3\/issue\/([\w-]+)\/remotelink$/.exec(url.pathname);
  if (remote) {
    if (!issues.some((i) => i.key === remote[1])) return send(res, 404, { errorMessages: ['Issue does not exist'] });
    return send(res, 200, [
      { id: 1, object: { url: `http://localhost:${PORT}/wiki/spaces/PAY/pages/5001/Checkout+payment+spec`, title: 'Checkout payment spec' } },
      { id: 2, object: { url: 'https://www.figma.com/file/abc/Checkout', title: 'Checkout designs' } },
    ]);
  }
  if (confluence(req, res, url)) return;
  if (url.pathname === '/rest/api/3/project/FJ/versions') return send(res, 200, VERSIONS.map((v) => ({ self: `http://localhost:${PORT}/rest/api/3/version/${v.id}`, projectId: 10000, ...v })));
  if (url.pathname === '/rest/api/3/project/FJ/statuses') {
    const keys = { 'To Do': 'new', 'In Progress': 'indeterminate', Done: 'done' };
    return send(res, 200, [{ id: '1', name: 'Story', statuses: STATUSES.map(([name, category]) => ({ name, statusCategory: { key: keys[category], name: category } })) }]);
  }
  const meta = /^\/rest\/api\/3\/issue\/createmeta\/(\w+)\/issuetypes(?:\/(\d+))?$/.exec(url.pathname);
  if (meta) {
    if (meta[1].toUpperCase() !== 'FJ') return send(res, 404, { errorMessages: [`No project could be found with key '${meta[1]}'.`] });
    // Small pages, so whoever reads this has to ask for the next one.
    const start = Number(url.searchParams.get('startAt') ?? 0);
    const max = Math.min(Number(url.searchParams.get('maxResults') ?? 50), 10);
    const all = meta[2] ? (meta[2] === '3' ? BUG_SCREEN : STORY_SCREEN) : CREATE_TYPES.map(([id, name]) => ({ id, name, subtask: /subtask/i.test(name) }));
    return send(res, 200, { startAt: start, maxResults: max, total: all.length, [meta[2] ? 'fields' : 'issueTypes']: all.slice(start, start + max) });
  }
  if (url.pathname === '/rest/api/3/user') {
    const who = ACCOUNTS[url.searchParams.get('accountId')];
    return who ? send(res, 200, { accountId: url.searchParams.get('accountId'), active: true, ...who }) : send(res, 404, { errorMessages: ['no such user'] });
  }
  if (url.pathname === '/__reset' && req.method === 'POST') {
    issues.splice(0, issues.length, ...JSON.parse(pristine));
    wiki = confluenceSeed();
    return void res.writeHead(204).end();
  }
  const talk = /^\/rest\/api\/3\/issue\/([\w-]+)\/comment$/.exec(url.pathname);
  if (talk) {
    const all = issues.find((i) => i.key === talk[1])?.fields.comment?.comments ?? [];
    const start = Number(url.searchParams.get('startAt') ?? 0);
    return send(res, 200, { comments: all.slice(start, start + 10), startAt: start, maxResults: 10, total: all.length });
  }
  const one = /^\/rest\/api\/3\/issue\/([\w-]+)$/.exec(url.pathname);
  if (one && req.method === 'PUT') {
    const issue = issues.find((i) => i.key === one[1]);
    if (!issue) return send(res, 404, { errorMessages: ['Issue does not exist or you do not have permission to see it.'] });
    return void readBody(req).then((b) => {
      edit(issue, b.fields);
      res.writeHead(204).end();
    });
  }
  if (url.pathname === '/rest/api/3/issue' && req.method === 'POST') {
    return void readBody(req).then((b) => {
      const n = Math.max(...issues.map((i) => Number(i.key.split('-')[1]))) + 1;
      const stamp = new Date().toISOString().replace('Z', '+0000');
      const issue = {
        id: String(9000 + n), key: `FJ-${n}`,
        fields: {
          summary: 'New issue', issuetype: { name: 'Task', subtask: false }, status: { name: 'To Do', statusCategory: { name: 'To Do' } },
          priority: { name: 'Medium' }, labels: [], components: [], fixVersions: [], description: null, created: stamp, updated: stamp,
        },
      };
      edit(issue, b.fields);
      issues.push(issue);
      send(res, 201, { id: issue.id, key: issue.key });
    });
  }
  if (url.pathname === '/rest/api/3/search/approximate-count' && req.method === 'POST') {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const jql = JSON.parse(body || '{}').jql ?? '';
      const found = matching(jql);
      send(res, found.error ? 400 : 200, found.error ? { errorMessages: [found.error] } : { count: found.list.length });
    });
    return;
  }
  if (url.pathname === '/rest/api/3/search/jql') {
    const jql = url.searchParams.get('jql') ?? '';
    const found = matching(jql);
    if (found.error) return send(res, 400, { errorMessages: [found.error] });
    const list = found.list;
    const max = Math.min(Number(url.searchParams.get('maxResults') ?? 50), 100);
    const start = Number(url.searchParams.get('nextPageToken') ?? 0);
    const page = list.slice(start, start + max);
    const next = start + max < list.length ? String(start + max) : undefined;
    // As Jira does, at most 20 comments each.
    const page20 = page.map((i) => (i.fields.comment ? { ...i, fields: { ...i.fields, comment: { ...i.fields.comment, comments: i.fields.comment.comments.slice(0, 20) } } } : i));
    return void setTimeout(() => send(res, 200, { issues: page20, ...(next ? { nextPageToken: next } : { isLast: true }) }), DELAY_MS);
  }
  send(res, 404, { errorMessages: ['not found'] });
}).listen(PORT, () => console.log(`fake Jira on http://localhost:${PORT}`));

const num = (i) => Number(i.key.split('-')[1]);
const updatedWithin = (i, minutes) => Date.parse(i.fields.updated.replace('+0000', 'Z')) >= Date.now() - minutes * 60_000;

/**
 * The few JQL shapes Trace sends: project, status !=, key > X, updated >= -Nm, the
 * "(key > X OR updated >= -Nm)" of a later sync, and ORDER BY updated or key.
 */
function matching(jql) {
  const project = /project\s*=\s*"?(\w+)"?/i.exec(jql)?.[1]?.toUpperCase();
  if (!project) return { error: 'Unbounded JQL queries are not allowed here. Please add a search restriction.' };
  if (project !== 'FJ') return { error: `The value '${project}' does not exist for the field 'project'.` };
  let list = issues;
  if (/status\s*!=\s*"?OBSOLETE"?/i.test(jql)) list = list.filter((i) => i.fields.status.name !== 'OBSOLETE');
  // A later sync's group: new keys or recent updates.
  const group = /\((?:key\s*>\s*"?FJ-(\d+)"?\s+OR\s+)?updated\s*>=\s*-(\d+)m\)/i.exec(jql);
  if (group) {
    list = list.filter((i) => (group[1] && num(i) > Number(group[1])) || updatedWithin(i, Number(group[2])));
    jql = jql.replace(group[0], '');
  }
  const after = /key\s*>\s*"?FJ-(\d+)"?/i.exec(jql);
  if (after) list = list.filter((i) => num(i) > Number(after[1]));
  if (/updated\s*desc/i.test(jql)) list = [...list].sort((a, b) => b.fields.updated.localeCompare(a.fields.updated));
  if (/order\s+by\s+key\s+asc/i.test(jql)) list = [...list].sort((a, b) => Number(a.key.split('-')[1]) - Number(b.key.split('-')[1]));
  else if (/order\s+by\s+key/i.test(jql)) list = [...list].reverse();
  return { list };
}
