import { describe, expect, it } from 'vitest';
import { formatDuration } from '../../../api/src/activity/activity';
import { changedSince, duration, fileTab, sameWords, threads } from './format';

describe('ticket formatting', () => {
  it('writes working time the way the server does', () => {
    for (const m of [0, 1, 45, 60, 90, 480, 510, 2400, 2951]) expect(duration(m)).toBe(formatDuration(m));
    expect(duration(510)).toBe('1d 30m');
  });

  it('sorts files into tabs by type, then by name', () => {
    expect(fileTab({ file_name: 'a.png', mime: 'image/png' })).toBe('Images');
    expect(fileTab({ file_name: 'spec.PDF', mime: 'application/octet-stream' })).toBe('Documents');
    expect(fileTab({ file_name: 'demo.mov', mime: 'video/quicktime' })).toBe('Videos');
    expect(fileTab({ file_name: 'build.zip', mime: 'application/zip' })).toBe('Other');
  });

  it('puts replies under their comment and keeps strays', () => {
    const c = (id: string, parent_id: string | null) => ({ id, parent_id });
    const got = threads([c('a', null), c('b', 'a'), c('d', 'gone'), c('e', null), c('f', 'a')]);
    expect(got.map((t) => [t.root.id, t.replies.map((r) => r.id)])).toEqual([['a', ['b', 'f']], ['d', []], ['e', []]]);
  });

  it('knows a text the editor only rewrote from one a person changed', () => {
    expect(sameWords('**Next:** test it\n\n* one\n* two', '**Next:** test it\n\n- one\n- two\n')).toBe(true);
    expect(sameWords('Ship on Friday', 'Ship on Monday')).toBe(false);
    expect(sameWords('পরীক্ষা শেষ', 'পরীক্ষা শুরু')).toBe(false);
  });
});

it('a change says which of its fields changed again later', () => {
  const change = (...fields: string[]) => ({ changes: fields.map((field) => ({ field })) });
  expect(changedSince(change('Priority', 'Assignee'), [change('Status'), change('Assignee')])).toEqual(['Assignee']);
  expect(changedSince(change('Priority'), [])).toEqual([]);
});
