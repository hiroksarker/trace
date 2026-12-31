import { createHmac, timingSafeEqual } from 'node:crypto';
import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import { PROPERTY, readList } from './list';

/** A message older than this, by either clock, is refused, so a copied one can't be sent again later. */
const FRESH_MS = 5 * 60_000;

const header = (req, name) => Object.entries(req.headers ?? {}).find(([k]) => k.toLowerCase() === name)?.[1]?.[0] ?? '';

/** Whether the message was signed with the key made on the setup page. */
export function signed(key, time, body, signature, now = Date.now()) {
  if (!key || !/^\d{10,16}$/.test(time) || Math.abs(now - Number(time)) > FRESH_MS) return false;
  const want = Buffer.from(`sha256=${createHmac('sha256', Buffer.from(key, 'base64')).update(`${time}.${body}`).digest('hex')}`);
  const got = Buffer.from(signature);
  return want.length === got.length && timingSafeEqual(want, got);
}

/** The web address Trace sends to. It is public, so nothing happens before the signature is checked. */
export async function receive(req) {
  const body = req.body ?? '';
  const key = await kvs.getSecret('key');
  if (!signed(key, header(req, 'x-webtrigger-timestamp'), body, header(req, 'x-webtrigger-signature'))) return { outputKey: 'refused' };
  let sent;
  try {
    sent = JSON.parse(body);
  } catch {
    return { outputKey: 'bad' };
  }
  if (sent?.type === 'hello') {
    await kvs.set('heard', Date.now());
    return { outputKey: 'ok' };
  }
  const list = sent?.type === 'tests' ? readList(sent.list) : null;
  if (!list || !/^[A-Z][A-Z0-9_]{0,49}-\d{1,10}$/.test(sent.issue)) return { outputKey: 'bad' };
  // No person is there when Trace sends, so the app writes as itself: only this property, and only for the holder of the
  // key, which a Jira administrator made (see setup.js).
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/${sent.issue}/properties/${PROPERTY}`, {
    method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(list),
  });
  if (res.status === 404) return { outputKey: 'missing' };
  if (!res.ok) {
    console.error(`Jira answered ${res.status} to a list of test cases`);
    return { outputKey: 'later' };
  }
  await kvs.set('heard', Date.now());
  return { outputKey: 'ok' };
}
