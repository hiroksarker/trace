import { expect, test } from 'vitest';
import { suggestKey } from './key';

test.each([
  ['Web shop', 'WS'],
  ['Payments', 'PAYM'],
  ['Équipe café', 'EC'],
  ['3D printer', 'DPRI'],
  ['A', ''],
  ['কেনাকাটা', ''],
  ['', ''],
])('%s becomes %s', (name, key) => expect(suggestKey(name)).toBe(key));

test('a key in use gets a number, and stays within ten characters', () => {
  expect(suggestKey('Web shop', ['WS', 'WS2'])).toBe('WS3');
  const long = 'a b c d e f g h i j k';
  expect(suggestKey(long, ['ABCDEFGHIJ'])).toBe('ABCDEFGHI2');
});
