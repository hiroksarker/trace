// Runs on the browser's audio thread: gathers the microphone's sound into tenths of a second and passes it on.
declare const registerProcessor: (name: string, processor: unknown) => void;
declare const AudioWorkletProcessor: new () => { port: MessagePort };

const PIECE = 1600;

class Microphone extends AudioWorkletProcessor {
  private piece = new Float32Array(PIECE);
  private filled = 0;

  process([input]: Float32Array[][]): boolean {
    const sound = input[0];
    if (!sound) return true;
    for (const sample of sound) {
      this.piece[this.filled++] = sample;
      if (this.filled === PIECE) {
        this.port.postMessage(this.piece, [this.piece.buffer]);
        this.piece = new Float32Array(PIECE);
        this.filled = 0;
      }
    }
    return true;
  }
}
registerProcessor('microphone', Microphone);
