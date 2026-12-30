/** One word the engine heard. `join` means it sticks to the word before it, without a space. */
export interface Word {
  text: string;
  join?: boolean;
}
export type SpeechEvent =
  | { type: 'commit'; words: Word[] }
  | { type: 'partial'; open: Word[]; tail: Word[] }
  | { type: string };

/** The part of tinyasr's C interface that Trace uses. See vendor/README.md. */
interface Exports {
  memory: WebAssembly.Memory;
  tinyasr_alloc(n: number): number;
  tinyasr_dealloc(p: number, n: number): void;
  tinyasr_clock(): number;
  tinyasr_load(asr: number, asrLen: number, vad: number, vadLen: number, err: number, errLen: number): number;
  tinyasr_session_new(models: number, lang: number, clock: number, beam: number, lowCpu: number, err: number, errLen: number): number;
  tinyasr_session_push(session: number, pcm: number, n: number): number;
  tinyasr_session_finish(session: number): number;
  tinyasr_session_free(session: number): void;
}

/** What the engine hears with: 16,000 samples a second, one channel. */
export const RATE = 16_000;
/** Looks at one likely sentence at a time, the fastest way. */
const BEAM = 1;
const ERR = 512;

/** Speech to text in this browser: no sound leaves the device. Runs in a worker, because each call takes a while. */
export class Engine {
  private models = 0;
  private session = 0;
  private readonly x: Exports;
  private constructor(x: Exports) {
    this.x = x;
  }

  static async start(wasm: BufferSource): Promise<Engine> {
    const { instance } = await WebAssembly.instantiate(wasm, { env: { now: () => performance.now() / 1000 } });
    return new Engine(instance.exports as unknown as Exports);
  }

  /** Loads a language's model, and the small one that tells speech from silence. */
  load(model: Uint8Array, vad: Uint8Array): void {
    this.models = this.withBytes(model, (m) => this.withBytes(vad, (v) => this.orThrow((err) => this.x.tinyasr_load(m, model.length, v, vad.length, err, ERR))));
  }

  begin(lang: string): void {
    this.drop();
    const name = new TextEncoder().encode(`${lang}\0`);
    this.session = this.withBytes(name, (l) => this.orThrow((err) => this.x.tinyasr_session_new(this.models, l, this.x.tinyasr_clock(), BEAM, 0, err, ERR)));
  }

  hear(pcm: Float32Array): SpeechEvent[] {
    if (!this.session) return [];
    const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
    return this.withBytes(bytes, (p) => this.events(this.x.tinyasr_session_push(this.session, p, pcm.length)));
  }

  /** The last words, once the person stops. */
  finish(): SpeechEvent[] {
    if (!this.session) return [];
    const last = this.events(this.x.tinyasr_session_finish(this.session));
    this.drop();
    return last;
  }

  private drop() {
    if (this.session) this.x.tinyasr_session_free(this.session);
    this.session = 0;
  }

  // The engine's memory can move whenever it grows, so it is looked up again each time.
  private withBytes<T>(bytes: Uint8Array, use: (at: number) => T): T {
    const at = this.x.tinyasr_alloc(bytes.length);
    if (!at) throw new Error('not enough memory');
    new Uint8Array(this.x.memory.buffer).set(bytes, at);
    try {
      return use(at);
    } finally {
      this.x.tinyasr_dealloc(at, bytes.length);
    }
  }
  private orThrow(make: (err: number) => number): number {
    return this.withBytes(new Uint8Array(ERR), (err) => {
      const made = make(err);
      if (!made) throw new Error(this.text(err) || 'the speech engine did not start');
      return made;
    });
  }
  private text(at: number): string {
    const memory = new Uint8Array(this.x.memory.buffer);
    return new TextDecoder().decode(memory.slice(at, memory.indexOf(0, at)));
  }
  private events(at: number): SpeechEvent[] {
    return at ? (JSON.parse(this.text(at)) as SpeechEvent[]) : [];
  }
}

/** Words as a person would type them. The engine can put a "." after a sentence that has its own ending, such as "।". */
export const sentence = (words: Word[]): string =>
  words.reduce((text, w) => text + (text && !w.join ? ' ' : '') + w.text, '').replace(/([।॥؟۔。！？])\s*\.(?!\.)/g, '$1');
