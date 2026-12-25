import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { test } from 'node:test';
import type { TraceEvent } from '../events/events.service.js';
import { checkManifest, EVENT_NAMES, loadCatalog } from './catalog.js';
import { describe as say, render, sign } from './render.js';
import { checkUrl, privateAddress, TargetError } from './target.js';

test('every manifest in marketplace/ is valid and named after its id', () => {
  const apps = loadCatalog();
  assert.ok(apps.length >= 10);
  const ids = apps.map((a) => a.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ['slack', 'teams', 'discord', 'google-chat', 'mattermost', 'webhook', 'github', 'jira', 'testrail']) assert.ok(ids.includes(id), id);
  for (const a of apps.filter((x) => x.kind === 'webhook')) assert.ok(a.defaultEvents.every((e) => EVENT_NAMES.includes(e)));
});

test('a manifest with mistakes is refused with the reason', () => {
  const base = {
    id: 'acme-chat', name: 'Acme chat', publisher: 'Acme', category: 'Chat', summary: 'Posts events to Acme chat rooms.',
    description: 'Sends events to an Acme room.', kind: 'webhook', format: 'slack',
    url: { label: 'Room URL', placeholder: 'https://hooks.acme.chat/x', hosts: ['hooks.acme.chat'] }, defaultEvents: ['defect.created'],
  };
  assert.equal(checkManifest(base).id, 'acme-chat');
  assert.throws(() => checkManifest({ ...base, defaultEvents: ['made.up'] }), /unknown events made\.up/);
  assert.throws(() => checkManifest({ ...base, format: undefined }), /needs a format/);
  assert.throws(() => checkManifest({ ...base, extra: 1 }));
  assert.throws(() => checkManifest({ ...base, kind: 'builtin' }), /needs "opens"/);
});

test('install addresses must be https on the app hosts, never internal', () => {
  const slack = ['hooks.slack.com'];
  assert.equal(checkUrl('https://hooks.slack.com/services/T/B/x', slack, '').host, 'hooks.slack.com');
  const refuse = (raw: string, hosts: string[], why: RegExp) => assert.throws(() => checkUrl(raw, hosts, ''), (e) => e instanceof TargetError && why.test(e.message));
  refuse('http://hooks.slack.com/services/x', slack, /https/);
  refuse('https://evil.example.com/hooks.slack.com', slack, /must be on hooks\.slack\.com/);
  refuse('https://user:pw@hooks.slack.com/x', slack, /user name/);
  refuse('https://10.0.0.5/hook', [], /public host name/);
  refuse('https://localhost/hook', [], /public host name/);
  refuse('https://[::1]/hook', [], /public host name/);
  refuse('https://example.com:8443/hook', [], /standard https port/);
  refuse('not a url', [], /full address/);
  // Wildcard hosts match subdomains only.
  assert.ok(checkUrl('https://prod-12.westus.logic.azure.com/workflows/x', ['*.logic.azure.com'], ''));
  refuse('https://logic.azure.com/x', ['*.logic.azure.com'], /must be on/);
  // WEBHOOK_EXTRA_HOSTS lets a named internal host through, over http too.
  assert.equal(checkUrl('http://localhost:4060/in', [], 'localhost:4060').port, '4060');
  assert.equal(checkUrl('http://chat.internal:8065/hooks/x', ['hooks.slack.com'], 'chat.internal:8065').hostname, 'chat.internal');
});

test('private, loopback and link-local addresses are spotted', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1']) {
    assert.ok(privateAddress(ip), ip);
  }
  for (const ip of ['8.8.8.8', '172.32.0.1', '1.1.1.1', '2606:4700::1111']) assert.ok(!privateAddress(ip), ip);
});

const event = (type: string, data: Record<string, unknown>, ref = 'PE-42'): TraceEvent => ({
  type, workspaceId: 'w', projectKey: 'PE', ref, entityId: 'e', actor: 'ann@example.com', at: '2026-12-19T10:00:00Z', data,
});

test('events read as plain English', () => {
  assert.deepEqual(say(event('defect.created', { title: 'Card declined', severity: 'high' })), {
    title: 'Bug PE-42 "Card declined" filed by ann@example.com', detail: 'Severity: high',
  });
  assert.equal(
    say(event('work_item.updated', { title: 'Checkout', changes: { state: { from: 'To do', to: 'Done' }, assignee_id: { from: null, to: 'u1' } } })).detail,
    'status: To do → Done; assignee changed',
  );
  assert.deepEqual(say(event('test_run.completed', { counts: { passed: 3, failed: 1, blocked: 0 }, failed: ['PE-TC-4'], total: 4 }, 'PE-RUN-7')), {
    title: 'PE-RUN-7 finished: 3 passed, 1 failed', detail: 'Failed: PE-TC-4',
  });
  assert.equal(say(event('test_result.failed', { caseRef: 'PE-TC-4', message: 'Total wrong' }, 'PE-RUN-7')).title, 'PE-TC-4 failed in PE-RUN-7 by ann@example.com');
});

test('each format gets the body its service expects', () => {
  const e = event('defect.created', { title: 'Card <declined>' });
  const slack = render('slack', e, 'https://trace.example.com') as { text: string; blocks: { text?: { text: string } }[] };
  assert.match(slack.text, /^Bug PE-42/);
  assert.match(slack.blocks[0].text!.text, /&lt;declined&gt;/);
  const teams = render('teams', e, 'https://t') as { attachments: { content: { type: string; body: { color: string }[] } }[] };
  assert.equal(teams.attachments[0].content.type, 'AdaptiveCard');
  assert.equal(teams.attachments[0].content.body[0].color, 'Attention');
  const discord = render('discord', e, 'https://t') as { embeds: { url: string; color: number }[] };
  assert.equal(discord.embeds[0].url, 'https://t');
  assert.match((render('google-chat', e, 'https://t') as { text: string }).text, /<https:\/\/t\|Open in Trace>/);
  const json = render('json', e, 'https://t') as TraceEvent & { summary: string; link: string };
  assert.equal(json.type, 'defect.created');
  assert.equal(json.link, 'https://t');
});

test('signatures are HMAC-SHA256 of the exact body', () => {
  const body = '{"a":1}';
  assert.equal(sign('whsec_x', body), `sha256=${createHmac('sha256', 'whsec_x').update(body).digest('hex')}`);
});
