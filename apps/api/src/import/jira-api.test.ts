import assert from 'node:assert/strict';
import { test } from 'node:test';
import { adfToText, issueRecord, JiraClient, JiraError, jiraProjectKeys, jiraSite } from './jira-api.js';
import { jiraDate, planJiraRecords } from './mapping.js';
import { batchJql, withoutOrder } from './jira.service.js';

test('only Jira Cloud sites, unless the server allows another host', () => {
  assert.equal(jiraSite('acme.atlassian.net', ''), 'https://acme.atlassian.net');
  assert.equal(jiraSite('https://acme.atlassian.net/jira/software/projects/PE/boards/1', ''), 'https://acme.atlassian.net');
  for (const bad of ['http://acme.atlassian.net', 'https://169.254.169.254', 'https://atlassian.net.evil.com', 'https://acme.atlassian.net:8443', 'https://u:p@acme.atlassian.net']) {
    assert.throws(() => jiraSite(bad, ''), JiraError, bad);
  }
  assert.equal(jiraSite('http://localhost:4030', 'localhost:4030'), 'http://localhost:4030');
});

test('Atlassian document format becomes plain text with lists', () => {
  const doc = {
    type: 'doc',
    content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'Shoppers pay ' }, { type: 'text', text: 'by card.' }] },
      { type: 'bulletList', content: [
        { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'A valid card is charged' }] }] },
        { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'A declined card shows an error' }] }] },
      ] },
    ],
  };
  assert.equal(adfToText(doc), 'Shoppers pay by card.\n* A valid card is charged\n* A declined card shows an error');
  assert.equal(adfToText(null), '');
});

test('API issues map like CSV rows, with sprint, criteria and dates', () => {
  const issue = {
    key: 'PE-12',
    fields: {
      summary: 'Pay by card', issuetype: { name: 'Review Task', subtask: true }, priority: { name: 'Highest' },
      status: { name: 'IN PROD', statusCategory: { name: 'Done' } }, parent: { key: 'PE-1' },
      fixVersions: [{ name: '2.0' }], labels: ['payments'], components: [{ name: 'Checkout' }, { name: 'checkout ' }, { name: 'Payment  processors' }],
      assignee: { displayName: 'Ann Lee' },
      created: '2026-11-02T09:15:00.000+0530', updated: '2026-12-18T20:57:44.786-0800',
      customfield_10020: [{ name: 'Sprint 6', state: 'closed' }, { name: 'Sprint 7', state: 'active', startDate: '2026-12-08T09:00:00.000Z', endDate: '2026-12-22T09:00:00.000Z' }, { name: 'Sprint 8', state: 'future' }],
      customfield_10100: { type: 'doc', content: [{ type: 'orderedList', content: [
        { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Card is charged' }] }] },
      ] }] },
    },
  };
  const plan = planJiraRecords([issueRecord(issue, { sprint: 'customfield_10020', criteria: 'customfield_10100' })]);
  const item = plan.items[0];
  assert.equal(item.status, 'done');
  assert.equal(item.priority, 'urgent');
  assert.equal(item.sprint, 'Sprint 7', 'the active sprint wins');
  assert.deepEqual(item.sprintInfo, { state: 'active', start: '2026-12-08', end: '2026-12-22' }, "the sprint's state and dates come along");
  assert.deepEqual(item.criteria, ['Card is charged']);
  assert.equal(item.release, '2.0');
  assert.equal(item.assignee, 'Ann Lee');
  assert.equal(item.created, '2026-11-02T03:45:00.000Z');
  assert.equal(item.updated, '2026-12-19T04:57:44.786Z');
  assert.deepEqual(item.labels, ['payments']);
  assert.deepEqual(item.components, ['Checkout', 'Payment processors'], 'components keep their names, once each');
  assert.equal(item.state, 'IN PROD');
  assert.deepEqual(item.issueType, { name: 'Review Task', subtask: true }, "Jira's subtask flag wins over the name");
});

test('Jira CSV dates are read, other text is ignored', () => {
  assert.equal(jiraDate('19/Dec/26 10:52 AM'), '2026-12-19T10:52:00.000Z');
  assert.equal(jiraDate('01/Jan/26 12:05 AM'), '2026-01-01T00:05:00.000Z');
  assert.equal(jiraDate('01/Jan/26 12:05 PM'), '2026-01-01T12:05:00.000Z');
  assert.equal(jiraDate('yesterday'), null);
  assert.equal(jiraDate(''), null);
});

test('search follows nextPageToken and stops at the limit', async () => {
  const calls: URL[] = [];
  const page = (n: number, next?: string) => ({
    issues: Array.from({ length: n }, (_, i) => ({ key: `PE-${calls.length * 100 + i}`, fields: {} })),
    ...(next ? { nextPageToken: next } : { isLast: true }),
  });
  const fake = (async (url: URL, init: RequestInit) => {
    calls.push(url);
    assert.match(String((init.headers as Record<string, string>).authorization), /^Basic /);
    assert.equal(init.redirect, 'error');
    const t = url.searchParams.get('nextPageToken');
    return new Response(JSON.stringify(t === 'b' ? page(50) : page(100, t ? 'b' : 'a')));
  }) as unknown as typeof fetch;
  const all = await new JiraClient('https://acme.atlassian.net', 'a@b.c', 'tok', fake).search('project = PE', 1000, {});
  assert.equal(all.issues.length, 250);
  assert.equal(all.more, false);
  assert.equal(calls[1].searchParams.get('nextPageToken'), 'a');
  calls.length = 0;
  const capped = await new JiraClient('https://acme.atlassian.net', 'a@b.c', 'tok', fake).search('project = PE', 150, {});
  assert.deepEqual([capped.issues.length, capped.more], [150, true]);
  assert.equal(calls[1].searchParams.get('maxResults'), '50');
});

test('people, comments and links come from the API, and a restricted comment stays in Jira', () => {
  const text = (t: string, marks?: object[]) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: t, marks }] }] });
  const ann = { accountId: '5b:1', displayName: 'Ann Lee', emailAddress: 'Ann@example.com' };
  const c = (id: string, more: object = {}) => ({ id, author: ann, body: text('spec', [{ type: 'link', attrs: { href: 'https://example.com' } }]), created: '2026-12-01T10:00:00.000+0530', updated: '2026-12-01T10:00:00.000+0530', ...more });
  const read = (fields: object) => planJiraRecords([issueRecord({ key: 'PE-2', fields: { summary: 'x', ...fields } }, {})]).items[0].extras!;
  const e = read({
    assignee: { accountId: '5b:2', displayName: 'Raj' },
    comment: { total: 3, comments: [c('1'), c('2', { parentId: 1 }), c('3', { visibility: { type: 'role' } })] },
    issuelinks: [
      { id: '9', type: { name: 'Blocks' }, inwardIssue: { key: 'PE-1' } }, { id: '10', type: { name: 'Cloners' }, outwardIssue: { key: 'PE-3' } },
      { id: '11', type: { name: 'Tested by' }, outwardIssue: { key: 'PE-4' } },
    ],
  });
  assert.deepEqual(e.assignee, { accountId: '5b:2', name: 'Raj', email: null });
  assert.deepEqual(e.comments!.map((x) => [x.id, x.parentId, x.body, x.author!.email]), [['1', null, '[spec](https://example.com)', 'ann@example.com'], ['2', '1', '[spec](https://example.com)', 'ann@example.com']]);
  assert.equal(e.comments![0].created, '2026-12-01T04:30:00.000Z');
  assert.equal(e.restricted, 1);
  assert.deepEqual(e.links!.map((l) => [l.sourceKey, l.type, l.targetKey]), [['PE-1', 'blocks', 'PE-2'], ['PE-2', 'clones', 'PE-3'], ['PE-2', 'relates', 'PE-4']]);
  assert.equal(read({ comment: { total: 30, comments: [c('1')] } }).comments, undefined, 'a list that is cut short changes nothing');
});

test('waits and tries again when Jira is rate limiting', async () => {
  JiraClient.backoff = 1;
  let calls = 0;
  const fake = (async () => (++calls < 3 ? new Response('{}', { status: 429 }) : new Response('{"accountId":"a","displayName":"QA"}'))) as unknown as typeof fetch;
  assert.equal((await new JiraClient('https://acme.atlassian.net', 'a@b.c', 'tok', fake).myself()).displayName, 'QA');
  assert.equal(calls, 3);
});

test('a refused token is a clear 400', async () => {
  const fake = (async () => new Response('{}', { status: 401 })) as unknown as typeof fetch;
  await assert.rejects(new JiraClient('https://acme.atlassian.net', 'a@b.c', 'bad', fake).myself(), (e: JiraError) => e.status === 400 && /API token/.test(e.message));
});

test('a sync walks issues in key order after the last key, dropping the JQL\'s own order', () => {
  assert.equal(withoutOrder('project = PE ORDER BY created DESC'), 'project = PE');
  assert.equal(withoutOrder('project = PE and summary ~ "border"'), 'project = PE and summary ~ "border"');
  assert.equal(batchJql('project = PE', null), 'project = PE ORDER BY key ASC');
  assert.equal(batchJql('project = PE OR project = WEB', 'PE-500'), '(project = PE OR project = WEB) AND key > PE-500 ORDER BY key ASC');
});

test('the Jira projects a sync reads come from its JQL and its issues', () => {
  assert.deepEqual(jiraProjectKeys('project = PE ORDER BY created DESC'), ['PE']);
  assert.deepEqual(jiraProjectKeys('project in (PE, "POS") AND status = Done'), ['PE', 'POS']);
  assert.deepEqual(jiraProjectKeys('assignee = currentUser()', ['FJ-1', 'FJ-2', 'CORE-9']), ['FJ', 'CORE']);
});

test('story points come from whichever points field the issue uses, and past sprints from the sprint field', () => {
  const custom = { sprint: 'customfield_1', points: ['customfield_2', 'customfield_3'] };
  const issue = (key: string, fields: object) => ({ key, fields: { summary: 'x', issuetype: { name: 'Story' }, ...fields } });
  const read = (i: ReturnType<typeof issue>, c: object = custom) => planJiraRecords([issueRecord(i, c)]).items[0];
  const carried = read(issue('WEB-1', {
    customfield_1: [{ name: 'Sprint 6', state: 'closed', endDate: '2026-12-08T10:00:00.000Z' }, { name: 'Sprint 7', state: 'active' }],
    customfield_2: null, customfield_3: 2.5,
  }));
  assert.equal(carried.points, 2.5);
  assert.equal(carried.sprint, 'Sprint 7');
  assert.deepEqual(carried.pastSprints, [{ name: 'Sprint 6', info: { state: 'closed', start: null, end: '2026-12-08' } }]);
  assert.equal(read(issue('WEB-2', {})).points, null, 'not sized');
  assert.equal(read(issue('WEB-3', {}), {}).points, undefined, 'the site has no points field');
});
