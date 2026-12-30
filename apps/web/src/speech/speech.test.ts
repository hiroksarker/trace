import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SpeechLanguage } from '../api';
import { Engine, sentence } from './engine';
import { spaced } from './field';
import { inOrder } from './languages';
import { bubblePlace } from './place';
import { heard, whole } from './recognizer';

afterEach(() => vi.unstubAllGlobals());

describe('what was said', () => {
  const w = (...texts: string[]) => texts.map((text) => ({ text }));

  it('is written word by word, without a space before a word that sticks to the last', () => {
    expect(sentence([{ text: 'It' }, { text: 'works' }, { text: '.', join: true }])).toBe('It works.');
  });
  it('ends once, in Bangla too', () => {
    expect(sentence(w('কাজ', 'করছে।.'))).toBe('কাজ করছে।');
    expect(sentence([...w('কাজ', 'করছে।'), { text: '.', join: true }])).toBe('কাজ করছে।');
  });
  it('keeps finished words apart from those that can still change', () => {
    const first = heard([{ type: 'partial', open: w('The'), tail: w('card') }], '');
    expect(first).toEqual({ text: '', open: 'The card' });
    expect(heard([{ type: 'eou' }], first.open).open).toBe('The card');
    expect(heard([{ type: 'commit', words: w('The', 'cart.') }, { type: 'partial', open: [], tail: [] }], first.open)).toEqual({ text: 'The cart.', open: '' });
  });
  it('loses the dots the engine adds to a cut-off sentence', () => {
    expect(whole('Login fails on...')).toBe('Login fails on');
    expect(whole('Login fails.')).toBe('Login fails.');
  });
});

describe('writing it down', () => {
  it('adds a space only where one is needed', () => {
    expect(spaced('', 'Hello.')).toBe('Hello.');
    expect(spaced('One.', 'Two.')).toBe(' Two.');
    expect(spaced('One. ', 'Two.')).toBe('Two.');
    expect(spaced('One', ', two')).toBe(', two');
    expect(spaced('你好。', '再见。')).toBe('再见。');
  });
  it('shows the bubble under the box, above it, or over its end when it fills the window', () => {
    const box = (top: number, bottom: number) => ({ top, bottom, left: 0, right: 100 });
    expect(bubblePlace(box(100, 200), 90, 800)).toEqual({ top: 206 });
    expect(bubblePlace(box(600, 780), 90, 800)).toEqual({ bottom: 206 });
    expect(bubblePlace(box(10, 790), 90, 800)).toEqual({ bottom: 50 });
  });
});

it('offers the languages of the browser first', () => {
  const all = ['de', 'en', 'zh-Hans', 'zh-Hant', 'bn'].map((id) => ({ id }) as SpeechLanguage);
  expect(inOrder(all, ['bn-BD', 'zh-TW', 'xx']).slice(0, 2).map((l) => l.id)).toEqual(['bn', 'zh-Hant']);
  expect(inOrder(all, []).map((l) => l.id).sort()).toEqual(all.map((l) => l.id).sort());
});

it('the engine starts, and says why when it can’t read a model', async () => {
  const engine = await Engine.start(readFileSync(join(import.meta.dirname, 'vendor/tinyasr.wasm')));
  expect(() => engine.load(new Uint8Array(64), new Uint8Array(64))).toThrow(/\w+/);
  expect(engine.finish()).toEqual([]);
});
