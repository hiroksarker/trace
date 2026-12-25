import assert from 'node:assert/strict';
import { test } from 'node:test';
import { count, draw, top } from './download-chart.mjs';

const release = (...assets) => ({ draft: false, assets: assets.map(([id, name, download_count]) => ({ id, name, download_count })) });

test('a day is counted once, checksums are not, and a removed file stays counted', () => {
  const one = count({ files: {}, days: [] }, [release([1, 'a.dmg', 3], [2, 'a.dmg.sha256', 9])], '2026-12-25');
  assert.deepEqual(one.days, [{ date: '2026-12-25', total: 3 }]);
  const again = count(one, [release([1, 'a.dmg', 4])], '2026-12-25');
  assert.deepEqual(again.days, [{ date: '2026-12-25', total: 4 }]);
  const next = count(again, [release([3, 'b.dmg', 2])], '2026-12-26');
  assert.deepEqual(next.days.map((d) => d.total), [4, 6]);
});

test('the axis ends on a round number that halves whole', () => {
  assert.deepEqual([0, 4, 5, 11, 100, 101, 950].map(top), [4, 4, 6, 20, 100, 200, 1000]);
});

test('it draws the first day, and a longer history', () => {
  for (const days of [[{ date: '2026-12-25', total: 0 }], [{ date: '2026-12-25', total: 0 }, { date: '2027-01-25', total: 1200 }]])
    for (const theme of ['light', 'dark']) assert.doesNotMatch(draw(days, theme), /NaN|undefined|Infinity/);
  assert.match(draw([{ date: '2026-12-25', total: 1200 }], 'light'), />1,200</);
});
