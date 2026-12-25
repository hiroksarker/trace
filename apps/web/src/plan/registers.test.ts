import { describe, expect, it } from 'vitest';
import { levelOf, REGISTERS, say, toDetails } from './registers';

describe('registers', () => {
  it('sends only what changed: numbers as numbers, and null for what was emptied', () => {
    expect(toDetails('risk', { probability: '4', impact: '3', response: ' Ask early ', trigger: '' }, { impact: 3, trigger: 'x' }))
      .toEqual({ probability: 4, response: 'Ask early', trigger: null });
  });

  it('leaves money alone when the reader could not see it', () => {
    // The form has no value for a hidden cost, and the entry came without one.
    expect(toDetails('change', { reason: 'Asked' }, {})).toEqual({ reason: 'Asked' });
  });

  it('names a response by whether the risk is a threat or an opportunity', () => {
    expect(say('risk', { strategy: 'reduce' }, 'strategy')).toBe('Reduce it');
    expect(say('risk', { type: 'opportunity', strategy: 'exploit' }, 'strategy')).toBe('Make it happen');
    expect(say('risk', {}, 'strategy')).toBe('');
  });

  it('colours the risk map like the server scores it', () => {
    expect([5, 6, 12, 15].map(levelOf)).toEqual(['low', 'medium', 'medium', 'high']);
  });

  it('has a label for every status and field', () => {
    for (const r of REGISTERS) expect(Object.values(r.statuses).concat(r.fields.map((f) => f.label)).every(Boolean)).toBe(true);
  });
});
