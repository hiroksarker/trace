import { checkResolves } from '../apps/target.js';

export class RemoteError extends Error {
  constructor(message: string, readonly status = 0, /** It wants the code of a two-step sign-in. */ readonly needsCode = false) {
    super(message);
  }
}

const RETRY = new Set([429, 502, 503, 504]);
const wait = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((done, fail) => {
    const t = setTimeout(done, ms);
    signal?.addEventListener('abort', () => (clearTimeout(t), fail(signal.reason)), { once: true });
  });

/** Calls another Trace's API with a token made there. */
export class TraceClient {
  constructor(
    private readonly base: URL,
    private readonly token: string | null,
    private readonly workspace: string | null = null,
    private readonly signal?: AbortSignal,
    private readonly fetcher: typeof fetch = fetch,
    private readonly pauses = [1000, 4000, 10_000],
  ) {}

  /** Every call is safe to send twice, so one that got lost, or came while that Trace restarts, is sent again. */
  async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    for (let turn = 0; ; turn++) {
      try {
        return await this.once<T>(method, path, body);
      } catch (err) {
        const again = err instanceof RemoteError && (err.status === 0 || RETRY.has(err.status));
        if (!again || turn >= this.pauses.length) throw err;
        await wait(this.pauses[turn], this.signal);
      }
    }
  }

  private async once<T>(method: string, path: string, body?: unknown): Promise<T> {
    if (process.env.TRACE_COPY_PRIVATE !== 'true') await checkResolves(this.base);
    const bytes = Buffer.isBuffer(body);
    let res: Response;
    try {
      const limit = AbortSignal.timeout(120_000);
      res = await this.fetcher(new URL(`/v1${path}`, this.base), {
        method,
        // The token goes to the address the person gave and nowhere else.
        redirect: 'manual',
        signal: this.signal ? AbortSignal.any([this.signal, limit]) : limit,
        headers: {
          ...(this.token ? { authorization: `Bearer ${this.token}` } : {}),
          ...(this.workspace ? { 'x-trace-workspace': this.workspace } : {}),
          ...(body === undefined ? {} : { 'content-type': bytes ? 'application/octet-stream' : 'application/json' }),
        },
        body: body === undefined ? undefined : bytes ? new Uint8Array(body as Buffer) : JSON.stringify(body),
      });
    } catch (err) {
      this.signal?.throwIfAborted();
      throw new RemoteError(`${this.base.host} does not answer: ${(err as { cause?: Error }).cause?.message || (err as Error).message}`);
    }
    if (res.status >= 300 && res.status < 400) throw new RemoteError(`${this.base.host} sends you on to another address; give that one instead`, res.status);
    const text = await res.text();
    let data: unknown;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      throw new RemoteError(res.ok ? `${this.base.host} is not a Trace` : `${this.base.host} answered ${res.status}`, res.ok ? 400 : res.status);
    }
    if (!res.ok) {
      const { message: m, needsCode } = (data ?? {}) as { message?: string | string[]; needsCode?: boolean };
      throw new RemoteError((Array.isArray(m) ? m.join(', ') : m) || `${this.base.host} answered ${res.status}`, res.status, needsCode);
    }
    return data as T;
  }
}
