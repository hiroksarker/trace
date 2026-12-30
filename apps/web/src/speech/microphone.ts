import { tr } from '../i18n';
import { RATE } from './engine';
import worklet from './microphone.worklet.ts?worker&url';

/** Why the browser won't give Trace a microphone, in words that say what to do. */
export function whyNot(error: unknown): string {
  const name = (error as Error)?.name;
  if (name === 'NotAllowedError' || name === 'SecurityError') return tr('Trace may not use your microphone. Allow it for this site in your browser’s settings, then try again.');
  if (name === 'NotFoundError') return tr('No microphone was found. Connect one, then try again.');
  if (name === 'NotReadableError') return tr('Another program is using your microphone. Close it, then try again.');
  return (error as Error)?.message || tr('The microphone didn’t start.');
}

/** Browsers only give a microphone to pages on https, or on this computer. */
export const canRecord = () => window.isSecureContext && !!navigator.mediaDevices?.getUserMedia;

/** Listens until the returned function is called. Each piece is a tenth of a second at the rate the engine wants. */
export async function listen(onSound: (piece: Float32Array) => void, onLost: () => void): Promise<() => void> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  const context = new AudioContext({ sampleRate: RATE });
  const stop = () => {
    stream.getTracks().forEach((t) => t.stop());
    if (context.state !== 'closed') void context.close();
  };
  try {
    await context.audioWorklet.addModule(worklet);
    const node = new AudioWorkletNode(context, 'microphone', { numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit' });
    node.port.onmessage = (e: MessageEvent<Float32Array>) => onSound(e.data);
    context.createMediaStreamSource(stream).connect(node);
    await context.resume();
    // Unplugged, or taken back in the browser's own settings.
    stream.getAudioTracks()[0].onended = onLost;
    return stop;
  } catch (e) {
    stop();
    throw e;
  }
}
