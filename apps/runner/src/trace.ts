import { closeSync, openSync, readdirSync, readFileSync, readSync } from 'node:fs';
import { join } from 'node:path';
import { unzip } from './zip.js';
import { pageName, type Move, type Watcher } from './moves.js';

/** Lines of JSON from a file that another program is still writing. */
export class Tail {
  private at = 0;
  private rest = Buffer.alloc(0);
  constructor(private readonly file: string) {}

  read(): any[] {
    let fd: number;
    try {
      fd = openSync(this.file, 'r');
    } catch {
      return [];
    }
    const lines: any[] = [];
    try {
      const block = Buffer.alloc(256 * 1024);
      for (let n: number; (n = readSync(fd, block, 0, block.length, this.at)) > 0; ) {
        this.at += n;
        this.rest = Buffer.concat([this.rest, block.subarray(0, n)]);
        for (let end: number; (end = this.rest.indexOf(10)) >= 0; this.rest = this.rest.subarray(end + 1)) {
          try {
            lines.push(JSON.parse(this.rest.subarray(0, end).toString('utf8')));
          } catch {
            // Not a line for us.
          }
        }
      }
    } catch {
      // It may be gone; what was read counts.
    } finally {
      closeSync(fd);
    }
    return lines;
  }
}

const KIND: Record<string, Move['kind']> = {
  goto: 'open', click: 'click', dblclick: 'click', tap: 'click', fill: 'fill', type: 'fill', selectOption: 'select',
  check: 'check', uncheck: 'check', press: 'press', hover: 'hover', setInputFiles: 'upload', expect: 'see',
};

/** The words a person knows a button or field by, from a Playwright selector. */
export function nameOf(selector: string): string {
  const last = selector.split(' >> ').filter((s) => !/^(?:nth=|internal:(?:has|and|or|chain))/.test(s)).at(-1) ?? selector;
  const quoted = /"((?:[^"\\]|\\.)+)"/.exec(last);
  return (quoted ? quoted[1].replace(/\\(.)/g, '$1') : last.replace(/^internal:(?:role|text|label)=/, '')).slice(0, 200);
}

/** One file of the trace, and where its pictures are. */
interface Source {
  picture: (e: any) => Buffer;
  zero: number;
  /** Its first line, which no other has. */
  first: string;
  lines: number;
}

export interface Frame {
  /** On the computer's clock, in ms. */
  at: number;
  jpeg: string;
}

const MOST = 60 * 1024 * 1024;

/**
 * Follows one Playwright test through the trace that Playwright keeps of it, while it is written: its screen, the pages it
 * goes to and what it does there. The project's own code and settings stay as they are.
 */
export class Follower {
  readonly frames: Frame[] = [];
  private bytes = 0;
  private readonly tails = new Map<string, Source & { tail: Tail }>();
  private readonly calls = new Map<string, { kind: Move['kind']; target?: string; box?: Move['box']; page: string | null; at: number }>();
  private view = { width: 1280, height: 720 };
  private base = '';
  private page: string | null = null;
  private wanted: { page: string; since: number } | null = null;
  private seq = 0;

  constructor(
    private readonly out: string,
    private readonly id: string,
    private readonly show: (jpeg: string) => void,
    private readonly watcher: Watcher,
    /** The number of the step that was going on at a moment. */
    private readonly stepAt: (at: number) => number,
  ) {}

  /** Reads what is new. Call it now and then, and once more when the test ends. */
  read() {
    for (const worker of list(this.out)) {
      if (!worker.startsWith('.playwright-artifacts-')) continue;
      const dir = join(this.out, worker, 'traces');
      for (const f of list(dir)) {
        const path = join(dir, f);
        if (f.startsWith(this.id) && f.endsWith('.trace') && !this.tails.has(path)) {
          // Older versions name the file in another way.
          const picture = (e: any) => readFileSync(join(dir, e.file ?? join('resources', e.sha1)));
          this.tails.set(path, { tail: new Tail(path), picture, zero: 0, first: '', lines: 0 });
        }
      }
    }
    for (const t of this.tails.values()) for (const e of t.tail.read()) this.event(e, t);
  }

  /** Reads what was missed: Playwright packs the trace the moment a test ends. Then nothing more comes. */
  finish(zip?: string) {
    try {
      this.read();
      const files = zip ? unzip(zip) : new Map<string, () => Buffer>();
      for (const [name, open] of files) {
        if (!/^\d+-trace\.trace$/.test(name)) continue;
        const lines = open().toString('utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
        const before = [...this.tails.values()].find((t) => t.first === firstOf(lines[0]));
        const from = before ?? { zero: 0, first: '', lines: 0 };
        const picture = (e: any) => (files.get(e.file ?? `resources/${e.sha1}`) ?? files.get(`resources/${e.sha1}`))!();
        for (const e of lines.slice(from.lines)) this.event(e, { ...from, picture, zero: from.zero || zeroOf(lines[0]) });
      }
    } catch {
      // What was read counts.
    }
    for (const id of [...this.calls.keys()]) if (this.calls.get(id)?.kind === 'open') this.done(id);
    this.photograph();
  }

  /** The test failed on the page it is at. */
  stop(why: string) {
    if (this.page) this.watcher.move({ seq: this.seq++, step: this.stepAt(Infinity), kind: 'stop', page: this.page, target: why.slice(0, 300) });
  }

  /** What the page looked like at a moment. */
  at(moment: number): string | null {
    let found: string | null = null;
    for (const f of this.frames) {
      if (f.at > moment && found) break;
      found = f.jpeg;
    }
    return found;
  }

  private event(e: any, t: Source) {
    t.lines++;
    if (e.type === 'context-options') {
      t.zero = zeroOf(e);
      t.first = firstOf(e);
    }
    else if (e.type === 'screencast-frame') this.frame(e, t);
    else if (e.type === 'before') {
      const kind = KIND[e.method];
      if (kind) this.calls.set(e.callId, { kind, target: kind === 'open' ? undefined : nameOf(String(e.params?.selector ?? e.params?.key ?? '')) || undefined, page: this.page, at: e.startTime + t.zero });
    } else if (e.type === 'input') {
      const c = this.calls.get(e.callId);
      if (c && e.box) c.box = [e.box.x / this.view.width, e.box.y / this.view.height, e.box.width / this.view.width, e.box.height / this.view.height];
      // A click is shown before the page it leads to.
      if (c && c.kind !== 'open') this.done(e.callId);
    } else if (e.type === 'frame-snapshot') {
      const s = e.snapshot;
      if (!s?.isMainFrame) return;
      if (s.viewport) this.view = s.viewport;
      const opened = s.phase === 'after' && this.calls.get(s.callId)?.kind === 'open';
      this.went(String(s.frameUrl ?? ''), (s.timestamp ?? 0) + t.zero, opened);
      if (opened) this.done(s.callId);
    } else if (e.type === 'after' && this.calls.get(e.callId)?.kind !== 'open') this.done(e.callId, true);
  }

  private done(call: string, over = false) {
    const c = this.calls.get(call);
    if (!c) return;
    this.calls.delete(call);
    const page = c.kind === 'open' ? this.page : c.page ?? this.page;
    // What never touched the page, such as a check that failed, is told by the step itself.
    if (!page || (over && c.kind !== 'open' && c.kind !== 'see')) return;
    this.watcher.move({ seq: this.seq++, step: this.stepAt(c.at), kind: c.kind, page, ...(c.target ? { target: c.target } : {}), ...(c.box ? { box: c.box } : {}) });
  }

  private went(url: string, at: number, opened: boolean) {
    if (!/^https?:/.test(url)) return;
    this.base ||= new URL(url).origin;
    const page = pageName(url, this.base);
    if (!page || page === this.page) return;
    this.photograph(at);
    const first = !this.page;
    this.page = page;
    // One it opens itself is told by that step.
    if (!first && !opened) this.watcher.move({ seq: this.seq++, step: this.stepAt(at), kind: 'arrive', page });
    this.wanted = this.watcher.wants(page) ? { page, since: at } : null;
  }

  /** The picture of the page it leaves, or ends on. */
  private photograph(until = Infinity) {
    const w = this.wanted;
    const f = w && this.frames.filter((x) => x.at >= w.since && x.at < until).at(-1);
    if (f && this.watcher.wants(w.page)) this.watcher.picture(w.page, Buffer.from(f.jpeg, 'base64'));
    if (f) this.wanted = null;
  }

  private frame(e: any, t: Source) {
    let jpeg: string;
    try {
      jpeg = t.picture(e).toString('base64');
    } catch {
      return;
    }
    // An empty window says less than a word about the browser that opens.
    if (this.page) this.show(jpeg);
    if (this.bytes > MOST) return;
    this.bytes += jpeg.length;
    this.frames.push({ at: e.timestamp + t.zero, jpeg });
  }
}

const zeroOf = (e: any): number => e.wallTime - e.monotonicTime;
const firstOf = (e: any) => `${e.wallTime} ${e.monotonicTime}`;

function list(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}
