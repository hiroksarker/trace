import { expect, test } from 'vitest';
import { darkOf, darkValue } from '../dark';

const light = (c: string | null) => Number(/oklch\(([\d.]+)/.exec(c ?? '')?.[1]);

test('light backgrounds go dark, dark text goes light, and strong colours stay', () => {
  expect(light(darkOf('#ffffff', 'surface'))).toBeLessThan(0.25);
  expect(light(darkOf('#1b1f24', 'text'))).toBeGreaterThan(0.85);
  expect(darkOf('#d0362f', 'surface')).toBeNull();
  expect(darkOf('#fff', 'text')).toBeNull();
  // A hover on a card is lighter than the card, and a line lighter still.
  expect(light(darkOf('#f1f5f9', 'surface'))).toBeGreaterThan(light(darkOf('#ffffff', 'surface')));
  expect(light(darkOf('#e1e4e8', 'surface'))).toBeGreaterThan(light(darkOf('#f1f5f9', 'surface')));
});

test('only colours change, never pictures or other words', () => {
  const arrow = `url("data:image/svg+xml,%3Csvg stroke='%2364748b' fill='white'/%3E")`;
  expect(darkValue('background', `${arrow} no-repeat`).value).toBe(`${arrow} no-repeat`);
  expect(darkValue('white-space', 'nowrap').value).toBe('nowrap');
  expect(darkValue('border', '1px solid #e1e4e8').value).toMatch(/^1px solid light-dark\(#e1e4e8, oklch\(/);
  const once = darkValue('color', '#1b1f24').value;
  expect(darkValue('color', once).value).toBe(once);
});

test('a named strong colour gets a brighter version for text', () => {
  const brand = darkValue('--brand', '#0b6e99');
  expect(brand.value).toBe('#0b6e99');
  expect(light(/, (oklch[^)]*\))/.exec(brand.text!)![1])).toBeGreaterThan(0.7);
  expect(darkValue('color', 'var(--brand)').value).toBe('var(--brand-text, var(--brand))');
  expect(darkValue('color', 'var(--brand, #0c66e4)').value).toMatch(/^var\(--brand-text, var\(--brand, light-dark\(#0c66e4, /);
  expect(darkValue('background', 'var(--brand)').value).toBe('var(--brand)');
  expect(darkValue('color', 'var(--ink-2)').value).toBe('var(--ink-2)');
});
