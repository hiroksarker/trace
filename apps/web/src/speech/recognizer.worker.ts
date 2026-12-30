import { Engine, type SpeechEvent } from './engine';

export type ToWorker =
  | { type: 'load'; wasm: ArrayBuffer; model: ArrayBuffer; vad: ArrayBuffer }
  | { type: 'begin'; lang: string; take: number }
  | { type: 'sound'; piece: Float32Array }
  | { type: 'finish' };
export type FromWorker = { type: 'loaded' } | { type: 'events'; events: SpeechEvent[]; take: number; last: boolean } | { type: 'error'; message: string };

let engine: Engine | null = null;
let take = 0;
const say = (m: FromWorker) => postMessage(m);

/** The models arrive packed. */
const unpack = async (packed: ArrayBuffer) =>
  new Uint8Array(await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());

onmessage = async ({ data }: MessageEvent<ToWorker>) => {
  try {
    if (data.type === 'load') {
      const fresh = await Engine.start(data.wasm);
      fresh.load(await unpack(data.model), await unpack(data.vad));
      engine = fresh;
      say({ type: 'loaded' });
    } else if (data.type === 'begin') {
      take = data.take;
      engine?.begin(data.lang);
    } else if (data.type === 'sound') {
      const events = engine?.hear(data.piece) ?? [];
      if (events.length) say({ type: 'events', events, take, last: false });
    } else {
      say({ type: 'events', events: engine?.finish() ?? [], take, last: true });
    }
  } catch (e) {
    say({ type: 'error', message: (e as Error).message });
  }
};
