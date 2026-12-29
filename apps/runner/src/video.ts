import type { Browser, CDPSession, Page } from 'playwright-core';
import { webm, type Encoded } from './webm.js';

/**
 * A video of a page. Chromium hands over a picture whenever the page changes, and encodes them itself
 * afterwards, so no other program is needed: this works with the Chrome a person already has.
 */

/** At most ten pictures a second, for ten minutes. */
const PACE = 100;
/** The longest a picture stays before it is repeated. */
const STILL = 200;
const LONGEST = 10 * 60_000;
/** Kept in memory until the test is over. */
const MOST = 60 * 1024 * 1024;
/** Trace takes up to 25 MB. */
const LARGEST = 20 * 1024 * 1024;
/** Up to so many pictures, each gets the same quality; a longer video gets a size to keep to instead. */
const SHORT = 600;

export class Recording {
  private readonly frames: { at: number; jpeg: string }[] = [];
  private bytes = 0;
  private over = false;
  private constructor(private readonly cdp: CDPSession, readonly started: number, private readonly watch?: (jpeg: string) => void) {}

  /** `watch` gets every picture as it comes, for people who look on. */
  static async start(page: Page, width: number, height: number, watch?: (jpeg: string) => void): Promise<Recording> {
    const cdp = await page.context().newCDPSession(page);
    const r = new Recording(cdp, Date.now(), watch);
    cdp.on('Page.screencastFrame', (f) => {
      cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
      r.add(f.data);
    });
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 70, maxWidth: width, maxHeight: height });
    return r;
  }

  private add(jpeg: string) {
    if (!this.over) this.watch?.(jpeg);
    const at = Date.now() - this.started;
    if (this.over || at > LONGEST || this.bytes > MOST) return;
    const last = this.frames.at(-1);
    // The newest picture of a moment counts: it is what the page came to look like.
    if (last && this.frames.length > 1 && at - last.at < PACE) {
      this.bytes += jpeg.length - last.jpeg.length;
      last.jpeg = jpeg;
      return;
    }
    this.bytes += jpeg.length;
    this.frames.push({ at, jpeg });
  }

  /** The video, or null when there was nothing to see. */
  async finish(browser: Browser, width: number, height: number): Promise<Buffer | null> {
    this.over = true;
    const length = Math.min(Date.now() - this.started, LONGEST);
    await this.cdp.send('Page.stopScreencast').catch(() => {});
    return film(browser, this.frames, length, width, height);
  }
}

/** A video of pictures that were taken `at` so many ms from its start. */
export async function film(browser: Browser, taken: { at: number; jpeg: string }[], length: number, width: number, height: number): Promise<Buffer | null> {
  if (!taken.length) return null;
  // From the first moment to the last. A page that stands still is shown again every so often: players
  // lose their place when they jump in a video with long gaps.
  const frames = [{ ...taken[0], at: 0 }];
  for (const next of [...taken.slice(1), { at: length, jpeg: '' }]) {
    while (next.at - frames.at(-1)!.at > 2 * STILL) frames.push({ at: frames.at(-1)!.at + STILL, jpeg: '' });
    if (next.at > frames.at(-1)!.at) frames.push(next);
  }
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    // Encoding is only allowed on a secure page, and this computer's own address is one. Nothing is asked for on the network.
    await page.route('**/*', (r) => r.fulfill({ contentType: 'text/html', body: '' }));
    await page.goto('http://localhost:9/');
    await page.evaluate(START, { width, height, even: taken.length <= SHORT, bitrate: Math.min(4_000_000, Math.round((LARGEST * 8000) / Math.max(length, 1))) });
    const out: Encoded[] = [];
    let key = -Infinity;
    for (let i = 0; i < frames.length; i += 20) {
      const some = frames.slice(i, i + 20).map((f) => {
        const isKey = f.at - key >= 4000;
        if (isKey) key = f.at;
        return { ...f, key: isKey };
      });
      out.push(...decoded(await page.evaluate(ENCODE, some)));
    }
    out.push(...decoded(await page.evaluate(FLUSH)));
    return out[0]?.key ? webm(out, width, height, length, await page.evaluate(() => ({ ...(globalThis as any).about, codec: (globalThis as any).steady ? 'V_VP9' as const : 'V_VP8' as const }))) : null;
  } finally {
    await context.close();
  }
}

type Chunk = { at: number; key: boolean; data: string };
const decoded = (chunks: Chunk[]): Encoded[] => chunks.map((c) => ({ ...c, data: Buffer.from(c.data, 'base64') }));

/* These run in the browser's page. */

const START = async ({ width, height, even, bitrate }: { width: number; height: number; even: boolean; bitrate: number }) => {
  const w = globalThis as any;
  w.done = [];
  w.canvas = new w.OffscreenCanvas(width, height);
  w.encoder = new w.VideoEncoder({
    output: (chunk: any, about: any) => {
      const c = about?.decoderConfig?.colorSpace;
      if (c) w.about = { matrix: c.matrix, fullRange: c.fullRange };
      const bytes = new Uint8Array(chunk.byteLength);
      chunk.copyTo(bytes);
      let s = '';
      for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
      w.done.push({ at: chunk.timestamp / 1000, key: chunk.type === 'key', data: btoa(s) });
    },
    error: (e: Error) => (w.failed = e.message),
  });
  const plain = { codec: 'vp8', width, height, bitrate, latencyMode: 'quality' };
  // With a size to keep to, a page that stands still keeps the rough first picture it got.
  const steady = { codec: 'vp09.00.31.08', width, height, bitrateMode: 'quantizer' };
  w.steady = even && (await w.VideoEncoder.isConfigSupported(steady).then((r: any) => r.supported, () => false));
  w.encoder.configure(w.steady ? steady : plain);
};

const ENCODE = async (frames: { at: number; jpeg: string; key: boolean }[]) => {
  const w = globalThis as any;
  const pen = w.canvas.getContext('2d');
  for (const f of frames) {
    if (f.jpeg) {
      const image = await w.createImageBitmap(await (await fetch(`data:image/jpeg;base64,${f.jpeg}`)).blob());
      pen.fillStyle = '#fff';
      pen.fillRect(0, 0, w.canvas.width, w.canvas.height);
      // A phone or tablet is narrower than the video.
      if (image.width < w.canvas.width - 2) {
        pen.fillStyle = '#d5dae1';
        pen.fillRect(0, 0, w.canvas.width, w.canvas.height);
      }
      pen.drawImage(image, Math.round((w.canvas.width - image.width) / 2), 0);
      image.close();
    }
    const frame = new w.VideoFrame(w.canvas, { timestamp: f.at * 1000 });
    w.encoder.encode(frame, { keyFrame: f.key, ...(w.steady ? { vp9: { quantizer: 20 } } : {}) });
    frame.close();
  }
  if (w.failed) throw new Error(w.failed);
  return w.done.splice(0) as Chunk[];
};

const FLUSH = async () => {
  const w = globalThis as any;
  await w.encoder.flush();
  w.encoder.close();
  return w.done.splice(0) as Chunk[];
};
