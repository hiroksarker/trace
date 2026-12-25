import { describe, expect, it } from 'vitest';
import type { ReleaseItem } from '../api';
import { pickItems, releaseNotes } from './notes';

const item = (n: number, over: Partial<ReleaseItem> = {}): ReleaseItem => ({
  ref: `WEB-${n}`, title: `Item ${n}`, type: 'story', issue_type: 'Story', subtask: false, priority: 'medium', status: 'todo', state: 'To do', category: 'todo',
  assignee_id: null, assignee: null, created_at: `2027-01-0${n}`, updated_at: `2027-01-0${n}`, epic: null, dev: [], ...over,
});
const items = [
  item(1, { category: 'done', title: 'Pay by *card*' }),
  item(2, { type: 'bug', category: 'done', priority: 'urgent', assignee_id: 'u1', assignee: 'Ann' }),
  item(3, { subtask: true, type: 'task', category: 'done' }),
  item(4, { epic: { ref: 'WEB-9', title: 'Checkout' }, priority: 'high' }),
];
const all = { text: '', epics: [], categories: [], people: [] };
const refs = (list: ReleaseItem[]) => list.map((i) => i.ref);

describe('release notes', () => {
  it('group finished work by kind, without subtasks', () => {
    expect(releaseNotes(items, { doneOnly: true, keys: true })).toBe('## New\n\n- Pay by \\*card\\* (WEB-1)\n\n## Fixed\n\n- Item 2 (WEB-2)');
    expect(releaseNotes(items, { doneOnly: false, keys: false })).toContain('- Item 4');
    expect(releaseNotes([], { doneOnly: true, keys: true })).toBe('');
  });
});

describe('work items', () => {
  it('filter by text, epic, status category and person', () => {
    expect(refs(pickItems(items, { ...all, text: 'web-4' }, 'created', false))).toEqual(['WEB-4']);
    expect(refs(pickItems(items, { ...all, epics: ['WEB-9'] }, 'created', false))).toEqual(['WEB-4']);
    expect(refs(pickItems(items, { ...all, categories: ['done'], people: ['none'] }, 'created', false))).toEqual(['WEB-1', 'WEB-3']);
  });
  it('sort either way', () => {
    expect(refs(pickItems(items, all, 'priority', false))).toEqual(['WEB-2', 'WEB-4', 'WEB-1', 'WEB-3']);
    expect(refs(pickItems(items, all, 'created', true))).toEqual(['WEB-4', 'WEB-3', 'WEB-2', 'WEB-1']);
  });
});
