import { yXmlFragmentToProsemirrorJSON } from '@tiptap/y-tiptap';
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { colorFor, FIELD, liveUrl, seedState } from './live';
import { markdownToDoc } from './markdown';

describe('live editing', () => {
  it('starts a live draft that holds the page and what it shares beside it', () => {
    const content = markdownToDoc('# Plan\n\n- [ ] Tell support\n\n> [!INFO]\n> Owner: Pat');
    const state = Uint8Array.from(atob(seedState(content, { version: 4, title: 'Plan', emoji: '🚦' })), (c) => c.charCodeAt(0));
    const doc = new Y.Doc();
    Y.applyUpdate(doc, state);
    expect(yXmlFragmentToProsemirrorJSON(doc.getXmlFragment(FIELD))).toMatchObject({
      type: 'doc',
      content: [{ type: 'heading' }, { type: 'taskList' }, { type: 'callout', attrs: { kind: 'info' } }],
    });
    expect(doc.getMap('meta').toJSON()).toEqual({ version: 4, title: 'Plan', emoji: '🚦' });
  });

  it('gives each person a steady cursor colour, and talks to the page’s own origin', () => {
    expect(colorFor('pat')).toBe(colorFor('pat'));
    expect(colorFor('pat')).toMatch(/^#[0-9a-f]{6}$/);
    expect(liveUrl('https://trace.example.com')).toBe('wss://trace.example.com/v1/collab');
    expect(liveUrl('http://127.0.0.1:8080')).toBe('ws://127.0.0.1:8080/v1/collab');
  });
});
