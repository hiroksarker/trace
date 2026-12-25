import { afterEach, describe, expect, it, vi } from 'vitest';
import { steadyFetch, WAITS } from './steady';

const answer = (status: number, type: string) => new Response('', { status, headers: { 'content-type': type } });
const away = () => answer(502, 'text/html');
const none = async () => {};
afterEach(() => vi.unstubAllGlobals());

describe('steadyFetch', () => {
  it('waits for Trace to come back when reading', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(away()).mockResolvedValueOnce(away()).mockResolvedValue(answer(200, 'application/json'));
    vi.stubGlobal('fetch', fetch);
    expect((await steadyFetch('/v1/me', {}, none)).status).toBe(200);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('gives up in the end', async () => {
    const fetch = vi.fn().mockImplementation(async () => away());
    vi.stubGlobal('fetch', fetch);
    expect((await steadyFetch('/v1/me', {}, none)).status).toBe(502);
    expect(fetch).toHaveBeenCalledTimes(WAITS.length + 1);
  });

  it('never sends a change twice, and passes on the API’s own errors', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(away()).mockResolvedValueOnce(answer(502, 'application/json; charset=utf-8'));
    vi.stubGlobal('fetch', fetch);
    expect((await steadyFetch('/v1/items', { method: 'POST' }, none)).status).toBe(502);
    expect((await steadyFetch('/v1/jira', {}, none)).status).toBe(502);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
