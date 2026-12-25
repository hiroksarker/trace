import { expect, test } from 'vitest';
import type { WorkItem } from '../api';
import { boardRows, rowChange } from './rows';

const item = (ref: string, more: Partial<WorkItem> = {}) => ({ ref, priority: 'medium', assignee_id: null, epic: null, ...more }) as WorkItem;
const people = [{ id: 'b', name: 'Ben' }, { id: 'a', name: 'Ana' }];

test('rows read A to Z, from the top priority, with the rest last', () => {
  const items = [item('S-1'), item('S-2', { assignee_id: 'b', priority: 'low' }), item('S-3', { assignee_id: 'a', priority: 'urgent' }), item('S-4', { assignee_id: 'x', priority: 'none' })];
  expect(boardRows(items, 'assignee', people).map((r) => r.name)).toEqual(['Ana', 'Ben', 'Someone who left', 'Unassigned']);
  expect(boardRows(items, 'priority', people).map((r) => r.name)).toEqual(['Urgent', 'Medium', 'Low', 'No priority']);
  const epics = [item('S-5', { epic: { ref: 'S-10', title: 'Pay' } }), item('S-6'), item('S-7', { epic: { ref: 'S-9', title: 'Search' } })];
  expect(boardRows(epics, 'epic', people).map((r) => [r.id, r.name])).toEqual([['S-9', 'Search'], ['S-10', 'Pay'], ['', 'No epic']]);
});

test('a card dropped in another row takes what the row stands for', () => {
  expect(rowChange(item('S-1'), 'assignee', 'a')).toEqual({ assigneeId: 'a' });
  expect(rowChange(item('S-1', { assignee_id: 'a' }), 'assignee', '')).toEqual({ assigneeId: null });
  expect(rowChange(item('S-1', { assignee_id: 'a' }), 'assignee', 'a')).toBeNull();
  expect(rowChange(item('S-1'), 'epic', 'S-9')).toEqual({ parentRef: 'S-9' });
  expect(rowChange(item('S-1', { subtask: true }), 'epic', 'S-9')).toBeNull();
  expect(rowChange(item('S-1'), 'priority', 'high')).toEqual({ priority: 'high' });
});
