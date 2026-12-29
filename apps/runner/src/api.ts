import type { APIRequestContext, APIResponse } from 'playwright-core';

/** Calls to the app's API, with the answer the next checks look at. */

export interface Answer {
  method: string;
  path: string;
  status: number;
  ms: number;
  text: string;
  json: unknown;
}

/** The longest answer that is read, in characters. */
const MAX_TEXT = 2_000_000;

export async function send(
  request: APIRequestContext, url: URL, method: string, headers: Record<string, string>, body: string | undefined, timeout: number,
): Promise<Answer> {
  const started = Date.now();
  let res: APIResponse;
  const typed = Object.keys(headers).some((h) => h.toLowerCase() === 'content-type');
  const type: Record<string, string> = body && !typed ? { 'content-type': 'application/json' } : {};
  try {
    res = await request.fetch(url.toString(), { method, headers: { ...type, ...headers }, ...(body ? { data: body } : {}), timeout, failOnStatusCode: false });
  } catch (e) {
    throw new Error(`${method} ${url.pathname} got no answer: ${(e as Error).message.split('\n')[0].replace(/^apiRequestContext\.fetch: /, '')}`);
  }
  const text = (await res.text()).slice(0, MAX_TEXT);
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    json = undefined;
  }
  const answer = { method, path: url.pathname, status: res.status(), ms: Date.now() - started, text, json };
  await res.dispose();
  return answer;
}

/** The value at "data.items[0].id"; undefined when there is none. */
export function at(json: unknown, path: string): unknown {
  const parts = path.replace(/^\$\.?/, '').replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean);
  let v: unknown = json;
  for (const p of parts) {
    if (v === null || typeof v !== 'object' || !Object.hasOwn(v, p)) return undefined;
    v = (v as Record<string, unknown>)[p];
  }
  return v;
}

export const asText = (v: unknown): string => (typeof v === 'string' ? v : JSON.stringify(v));

const VARIABLE = /\{\{\s*([\w.-]+)\s*\}\}/g;

/** Text with each {{variable}} replaced; `missing` is called for one that has no value. */
export const put = (text: string, vars: Record<string, string>, missing: (name: string) => never, write: (value: string) => string = (v) => v): string =>
  text.replace(VARIABLE, (_, name: string) => (Object.hasOwn(vars, name) ? write(vars[name]) : missing(name)));

/** A JSON body with its variables: escaped inside a string, and as a number, true, false, null or string outside one. */
export function putJson(body: string, vars: Record<string, string>, missing: (name: string) => never): string {
  const inside = body.replace(/"(?:[^"\\]|\\.)*"/g, (s) => put(s, vars, missing, (v) => JSON.stringify(v).slice(1, -1)).replace(/\{\{/g, '{\u0000{'));
  const all = put(inside, vars, missing, (v) => (/^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?)$/.test(v) ? v : JSON.stringify(v)));
  return all.replace(/\{\u0000\{/g, '{{');
}
