import { describe, expect, it } from 'vitest';
import type { CreateForm, CustomField, FormField, IssueType, WorkflowState } from '../api';
import { type Draft, EMPTY, isDirty, missing, startStates, tempId, toItem, valueOf } from './form';

const f = (id: string, more: Partial<FormField> = {}): FormField => ({ id, place: 'main', required: false, ...more });
const form = (...fields: FormField[]): CreateForm => ({ typeId: 't', configured: true, fields });
const type = { id: 't', name: 'Bug', base: 'bug', subtask: false } as IssueType;
const custom = (id: string, kind: CustomField['kind']): CustomField => ({ id, name: id, kind, options: [], item_types: [], position: 0 });
const state = (id: string, more: Partial<WorkflowState> = {}): WorkflowState => ({ id, name: id, stage: 'todo', position: 0, item_types: [], side: false, items: 0, ...more });
const draft = (d: Partial<Draft>): Draft => ({ ...EMPTY, ...d });

describe('the create form', () => {
  it('starts fields at their default until someone changes or clears them', () => {
    const triage = f('triage', { default: 'Not Triaged' });
    expect(valueOf(EMPTY, triage)).toBe('Not Triaged');
    expect(valueOf(draft({ values: { triage: '' } }), triage)).toBe('');
    expect(valueOf(EMPTY, f('n', { default: 3 }))).toBe('3');
    expect(valueOf(EMPTY, f('priority'))).toBe('medium');
  });

  it('names the required fields that are empty, in order', () => {
    const it = form(f('status', { required: true }), f('partner', { required: true }), f('links', { required: true }), f('triage', { required: true, default: 'x' }));
    expect(missing(it, EMPTY, 0)).toEqual(['title', 'partner', 'links']);
    expect(missing(it, draft({ title: 'A', values: { partner: ['Zoo'] }, links: [{ label: 'blocks', ref: 'A-1' }] }), 0)).toEqual([]);
  });

  it('sends each value as its field takes it, and nothing the form does not show', () => {
    const it = form(f('status'), f('labels'), f('points'), f('partner'), f('size'), f('qa', { place: 'hidden' }), f('due', { place: 'more' }));
    const d = draft({
      title: ' Fix it ', description: 'Why\n',
      values: { status: 's1', labels: ['a', 'b'], points: '3', partner: ['Zoo'], size: '2.5', qa: 'u1', due: '2027-01-02', other: 'left from another type' },
    });
    expect(toItem(form(f('description'), ...it.fields), type, d, [custom('partner', 'multi'), custom('size', 'number')], [state('s1')])).toEqual({
      issueType: 't', title: 'Fix it', description: 'Why', state: 's1', labels: ['a', 'b'], storyPoints: 3, dueDate: '2027-01-02', fields: { partner: ['Zoo'], size: 2.5 },
    });
  });

  it('drops a status another type had', () => {
    expect(toItem(form(f('status')), type, draft({ title: 'A', values: { status: 'gone' } }), [], [state('s1')])).toEqual({ issueType: 't', title: 'A' });
    expect(startStates([state('a'), state('b', { side: true }), state('c', { item_types: ['x'] }), state('d', { stage: 'done' })], 't').map((s) => s.id)).toEqual(['a']);
  });

  it('knows when closing would lose work', () => {
    expect(isDirty(EMPTY, 0)).toBe(false);
    expect(isDirty(draft({ values: { triage: '' } }), 0)).toBe(false);
    expect(isDirty(draft({ values: { partner: ['Zoo'] } }), 0)).toBe(true);
    expect(tempId()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});
