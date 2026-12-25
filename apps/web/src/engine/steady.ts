/** How long to wait before each new try, in ms: about 25 seconds in all, longer than an update takes to swap versions. */
export const WAITS = [500, 1000, 2000, 3000, 4000, 5000, 5000, 5000];

/** The proxy's own answer while the API is away. The API's errors are JSON, so they never count. */
export const isRestarting = (res: Response) =>
  [502, 503, 504].includes(res.status) && !(res.headers.get('content-type') ?? '').includes('json');

/**
 * fetch, except that reading waits for Trace to come back while it restarts, so an update shows as a short
 * pause and not an error. A request with a signal has something to show meanwhile, so it doesn't wait. Writes are
 * never sent twice: the first may have arrived.
 */
export async function steadyFetch(url: string, init: RequestInit = {}, sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))): Promise<Response> {
  const reading = !init.method || init.method === 'GET';
  for (const wait of reading && !init.signal ? WAITS : []) {
    const res = await fetch(url, init);
    if (!isRestarting(res)) return res;
    await sleep(wait);
  }
  return fetch(url, init);
}
