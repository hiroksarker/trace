import { randomBytes } from 'node:crypto';
import api, { route, webTrigger } from '@forge/api';
import { kvs } from '@forge/kvs';
import Resolver from '@forge/resolver';

const resolver = new Resolver();

/** Asked of Jira each time, as the person: that they can open the page isn't proof. */
async function mustBeAdmin() {
  const res = await api.asUser().requestJira(route`/rest/api/3/mypermissions?permissions=ADMINISTER`);
  if (!res.ok || !(await res.json()).permissions?.ADMINISTER?.havePermission) throw new Error('Only a Jira administrator can do this.');
}

const state = async () => ({ connected: !!(await kvs.getSecret('key')), heard: (await kvs.get('heard')) ?? null });

resolver.define('state', async () => {
  await mustBeAdmin();
  return state();
});

/** Makes a new key, which ends the one before. The code holds it and the address, and is shown this once. */
resolver.define('connect', async () => {
  await mustBeAdmin();
  const url = await webTrigger.getUrl('trace-in');
  const key = randomBytes(32).toString('base64');
  await kvs.setSecret('key', key);
  await kvs.delete('heard');
  return { ...(await state()), code: `trace1.${Buffer.from(JSON.stringify({ u: url, k: key })).toString('base64url')}` };
});

resolver.define('disconnect', async () => {
  await mustBeAdmin();
  await kvs.deleteSecret('key');
  await kvs.delete('heard');
  return state();
});

export const setup = resolver.getDefinitions();
