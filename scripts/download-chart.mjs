#!/usr/bin/env node
/**
 * Counts the downloads of Trace's releases and draws them as a chart for the README. GitHub only tells how many there are now,
 * so each run adds today's count to downloads.json; the history starts on the day this first ran. A file that is later removed
 * from a release stays counted. .github/workflows/downloads.yml runs it every day and keeps the result on the `stats` branch.
 *
 * Usage: node scripts/download-chart.mjs <folder>      with GITHUB_REPOSITORY=owner/name, and GITHUB_TOKEN if you have one
 *        writes downloads.json, downloads-light.svg and downloads-dark.svg there
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const DAY = 86_400_000;
const THEMES = {
  light: { surface: '#ffffff', border: '#d9dfe5', ink: '#16202b', muted: '#5b6875', grid: '#e8ecf0', line: '#0b6e99' },
  dark: { surface: '#15191e', border: '#30373f', ink: '#e8edf2', muted: '#9aa6b2', grid: '#262c33', line: '#3a9fce' },
};

/** The history with today's counts in it. `files` keeps the most seen of each file; checksums are not downloads of Trace. */
export function count(history, releases, today) {
  const files = { ...history.files };
  for (const release of releases) {
    if (release.draft) continue;
    for (const a of release.assets) if (!a.name.endsWith('.sha256')) files[a.id] = Math.max(files[a.id] ?? 0, a.download_count);
  }
  const total = Object.values(files).reduce((sum, n) => sum + n, 0);
  return { files, days: [...history.days.filter((d) => d.date < today), { date: today, total }] };
}

/** A round number at or above the most, in steps the axis can show whole. */
export function top(most) {
  if (most <= 4) return 4;
  const unit = 10 ** Math.floor(Math.log10(most));
  return [1, 2, 4, 6, 8, 10].map((n) => n * unit).find((n) => n >= most && Number.isInteger(n / 2));
}

export function draw(days, theme) {
  const c = THEMES[theme];
  const [W, H, left, right, high, low] = [800, 260, 56, 776, 92, 220];
  const number = (n) => n.toLocaleString('en-US');
  const day = (date) => new Date(date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  const first = days[0];
  const last = days.at(-1);
  const start = Date.parse(first.date);
  const span = Math.max(Date.parse(last.date) - start, DAY);
  const max = top(last.total);
  const x = (d) => (left + ((Date.parse(d.date) - start) / span) * (right - left)).toFixed(1);
  const y = (n) => (low - (n / max) * (low - high)).toFixed(1);
  const points = days.map((d) => `${x(d)},${y(d.total)}`);
  const one = days.length === 1;
  const text = (at, up, words, more = '') => `<text x="${at}" y="${up}" fill="${c.muted}" ${more}>${words}</text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" font-family="system-ui,-apple-system,'Segoe UI',Helvetica,Arial,sans-serif" font-size="13">
<title>Trace downloads: ${number(last.total)} by ${day(last.date)}, counted since ${day(first.date)}</title>
<rect x=".5" y=".5" width="${W - 1}" height="${H - 1}" rx="10" fill="${c.surface}" stroke="${c.border}"/>
<text x="24" y="48" fill="${c.ink}" font-size="30" font-weight="600">${number(last.total)}</text>
${text(24, 70, `download${last.total === 1 ? '' : 's'} by ${day(last.date)}`)}
${[0, max / 2, max].map((n) => `<line x1="${left}" x2="${right}" y1="${y(n)}" y2="${y(n)}" stroke="${c.grid}"/>${text(left - 10, +y(n) + 4, number(n), 'text-anchor="end"')}`).join('\n')}
${one ? '' : `<path d="M${points.join('L')}L${x(last)},${low}L${left},${low}Z" fill="${c.line}" opacity=".12"/>
<path d="M${points.join('L')}" fill="none" stroke="${c.line}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`}
<circle cx="${x(last)}" cy="${y(last.total)}" r="5" fill="${c.line}" stroke="${c.surface}" stroke-width="2"/>
${text(left, 243, one ? `Counting since ${day(first.date)}` : day(first.date))}
${one ? '' : text(right, 243, day(last.date), 'text-anchor="end"')}
</svg>
`;
}

async function releasesOf(repo) {
  const all = [];
  for (let page = 1; ; page++) {
    const res = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=100&page=${page}`, {
      headers: { accept: 'application/vnd.github+json', ...(process.env.GITHUB_TOKEN && { authorization: `Bearer ${process.env.GITHUB_TOKEN}` }) },
    });
    if (!res.ok) throw new Error(`GitHub answered ${res.status} for the releases of ${repo}`);
    const some = await res.json();
    all.push(...some);
    if (some.length < 100) return all;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const folder = process.argv[2];
  const repo = process.env.GITHUB_REPOSITORY;
  if (!folder || !repo) throw new Error('Usage: GITHUB_REPOSITORY=owner/name node scripts/download-chart.mjs <folder>');
  mkdirSync(folder, { recursive: true });
  const saved = join(folder, 'downloads.json');
  const before = existsSync(saved) ? JSON.parse(readFileSync(saved, 'utf8')) : { files: {}, days: [] };
  const history = count(before, await releasesOf(repo), new Date().toISOString().slice(0, 10));
  writeFileSync(saved, `${JSON.stringify(history, null, 1)}\n`);
  for (const theme of Object.keys(THEMES)) writeFileSync(join(folder, `downloads-${theme}.svg`), draw(history.days, theme));
  console.log(`${history.days.at(-1).total} downloads, ${history.days.length} days`);
}
