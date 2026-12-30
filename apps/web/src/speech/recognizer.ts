import { tr } from '../i18n';
import type { SpeechLanguage, SpeechSetup } from '../api';
import { type SpeechEvent, sentence, type Word } from './engine';
import type { FromWorker, ToWorker } from './recognizer.worker';
import wasmUrl from './vendor/tinyasr.wasm?url';

/** Fetches one file from Trace. */
export type Fetcher = (name: string) => Promise<Response>;
const KEPT = 'trace-speech';

/** A speech file, from this device when it was used before. `onBytes` counts what is downloaded. */
async function speechFile(file: SpeechSetup['vad'], fetchFile: Fetcher, onBytes: (n: number) => void): Promise<ArrayBuffer> {
  // Named by its content, so a new version is a new entry.
  const key = `/speech/${file.sha256}/${file.name}`;
  const cache = await caches.open(KEPT).catch(() => null);
  const have = await cache?.match(key);
  if (have) {
    onBytes(file.bytes);
    return have.arrayBuffer();
  }
  const res = await fetchFile(file.name);
  const parts: Uint8Array<ArrayBuffer>[] = [];
  const reader = res.body!.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    onBytes(value.length);
  }
  const whole = await new Blob(parts).arrayBuffer();
  if (whole.byteLength !== file.bytes) throw new Error(tr('The download stopped halfway. Try again.'));
  // A full disk only means downloading it again next time.
  await cache?.put(key, new Response(whole)).catch(() => {});
  return whole;
}

/** Whether this language's files are on this device already. */
export async function isKept(language: SpeechLanguage): Promise<boolean> {
  const cache = await caches.open(KEPT).catch(() => null);
  return !!(await cache?.match(`/speech/${language.model.sha256}/${language.model.name}`));
}

export interface Heard {
  /** Finished words, to write down now. */
  text: string;
  /** What it thinks is being said, which can still change. */
  open: string;
}

/** What a batch of events adds, given what was still open. */
export function heard(events: SpeechEvent[], open: string): Heard {
  const words: Word[] = [];
  let still = open;
  for (const e of events) {
    if (e.type === 'commit' && 'words' in e) words.push(...e.words);
    else if (e.type === 'partial' && 'open' in e) still = sentence([...e.open, ...e.tail]);
  }
  return { text: sentence(words), open: still };
}

/** The engine ends words that were cut off with "...", which nobody said. */
export const whole = (text: string) => text.replace(/\s*(\.\.\.|…)$/, '');

/** One language, loaded in a worker of its own and kept for the next time. */
export class Recognizer {
  private take = 0;
  private open = '';
  private onHeard: (h: Heard) => void = () => {};
  private onError: (e: Error) => void = () => {};
  private ended: (() => void) | null = null;

  private constructor(private readonly worker: Worker, readonly language: SpeechLanguage) {
    worker.onmessage = ({ data }: MessageEvent<FromWorker>) => {
      if (data.type === 'error') this.onError(new Error(data.message));
      else if (data.type === 'events' && data.take === this.take) {
        const h = heard(data.events, this.open);
        this.open = data.last ? '' : h.open;
        this.onHeard({ text: data.last ? whole(h.text) : h.text, open: this.open });
        if (data.last) this.ended?.();
      }
    };
    worker.onerror = (e) => this.onError(new Error(e.message));
  }

  static async load(setup: SpeechSetup, language: SpeechLanguage, fetchFile: Fetcher, onProgress: (share: number) => void): Promise<Recognizer> {
    const all = language.model.bytes + setup.vad.bytes;
    let got = 0;
    const count = (n: number) => onProgress(Math.min(1, (got += n) / all));
    const [wasm, model, vad] = await Promise.all([
      fetch(wasmUrl).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(r.statusText)))),
      speechFile(language.model, fetchFile, count),
      speechFile(setup.vad, fetchFile, count),
    ]);
    const worker = new Worker(new URL('./recognizer.worker.ts', import.meta.url), { type: 'module' });
    try {
      await new Promise<void>((done, fail) => {
        worker.onmessage = ({ data }: MessageEvent<FromWorker>) => (data.type === 'error' ? fail(new Error(data.message)) : done());
        worker.onerror = (e) => fail(new Error(e.message || 'the speech engine did not start'));
        worker.postMessage({ type: 'load', wasm, model, vad } satisfies ToWorker, [wasm, model, vad]);
      });
    } catch (e) {
      worker.terminate();
      throw e;
    }
    return new Recognizer(worker, language);
  }

  begin(onHeard: (h: Heard) => void, onError: (e: Error) => void) {
    this.onHeard = onHeard;
    this.onError = onError;
    this.open = '';
    this.ended = null;
    this.send({ type: 'begin', lang: this.language.code, take: ++this.take });
  }
  hear(piece: Float32Array) {
    this.worker.postMessage({ type: 'sound', piece } satisfies ToWorker, [piece.buffer]);
  }
  /** Settles once the last words have been handed over. */
  finish(): Promise<void> {
    return new Promise((done) => {
      this.ended = done;
      this.send({ type: 'finish' });
    });
  }
  /** Drops whatever is still being worked out. */
  cancel() {
    this.take++;
    this.open = '';
    this.send({ type: 'finish' });
  }
  close() {
    this.worker.terminate();
  }
  private send(m: ToWorker) {
    this.worker.postMessage(m);
  }
}
