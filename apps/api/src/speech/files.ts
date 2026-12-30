import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';
import { pipeline } from 'node:stream/promises';
import { SOURCE, type SpeechFile } from './catalog.js';

/** Long enough for a slow line, short enough that a stuck one is noticed. */
const TIMEOUT = 5 * 60_000;

/**
 * The speech files on this server. Each is downloaded when someone first needs it, and used only if it is exactly the file
 * Trace was tested with. They can always be downloaded again, so they are not in the database.
 */
export class SpeechFiles {
  /** What was asked for since Trace started, so two people asking at once share one download. */
  private readonly asked = new Map<string, Promise<string>>();

  constructor(
    private readonly dir = process.env.TRACE_SPEECH_DIR || join(tmpdir(), 'trace-speech'),
    private readonly source = (process.env.TRACE_SPEECH_URL || SOURCE).replace(/\/+$/, ''),
  ) {}

  get(file: SpeechFile): Promise<string> {
    let path = this.asked.get(file.name);
    if (!path) {
      path = this.find(file);
      this.asked.set(file.name, path);
      // A failure isn't remembered, so the next person tries again.
      path.catch(() => this.asked.delete(file.name));
    }
    return path;
  }

  private async find(file: SpeechFile): Promise<string> {
    const path = join(this.dir, file.name);
    if (await isRight(path, file)) return path;
    await mkdir(this.dir, { recursive: true });
    const part = `${path}.${randomUUID()}.part`;
    try {
      const res = await fetch(`${this.source}/${file.name}`, { signal: AbortSignal.timeout(TIMEOUT) });
      if (!res.ok || !res.body) throw new Error(`the download answered ${res.status}`);
      await pipeline(Readable.fromWeb(res.body as ReadableStream), atMost(file.bytes), createWriteStream(part));
      if (!(await isRight(part, file))) throw new Error('the download is not the file Trace expects');
      await rename(part, path);
      return path;
    } finally {
      await rm(part, { force: true });
    }
  }
}

/** Stops a download that is larger than the file should be, before it fills the disk. */
const atMost = (bytes: number) => {
  let seen = 0;
  return new Transform({
    transform(chunk: Buffer, _encoding, done) {
      seen += chunk.length;
      if (seen > bytes) done(new Error('the download is larger than the file Trace expects'));
      else done(null, chunk);
    },
  });
};

async function isRight(path: string, file: SpeechFile): Promise<boolean> {
  const hash = createHash('sha256');
  try {
    await pipeline(createReadStream(path), hash);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw e;
  }
  return hash.digest('hex') === file.sha256;
}
