#!/usr/bin/env node
/**
 * Builds the documentation as a website: a folder of plain files with a menu, search and a dark theme, for any web server.
 * It asks no other site for anything, and opens from the disk too.
 *
 * Usage: node scripts/docs-site.mjs [folder, default site]     needs `npm ci` in apps/web once, for its Markdown reader
 *
 * With mermaid installed (npm install --no-save --prefix /tmp/mermaid mermaid; MERMAID=/tmp/mermaid), diagrams are drawn.
 * Without it they show as text.
 */
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { headings } from './docs-text.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(process.argv[2] ?? join(root, 'site'));
const { Marked } = createRequire(join(root, 'apps/web/package.json'))('marked');
const code = 'https://github.com/hiroksarker/trace/blob/main';

const LOGO = 'apps/web/public/icon-192.png';

/** The menu. A page in no group is added to the last one, so a new page is never lost. */
const guide = (names) => names.split(' ').map((n) => `docs/guide/${n}.md`);
const MENU = {
  'Start': ['README.md', 'docs/INSTALL.md', 'docs/guide/getting-started.md', 'docs/FAQ.md'],
  'Plan and build': guide('README your-work tickets boards sprints releases roadmap project-plan'),
  'Test': guide('test-cases test-runs browser-tests reports qa-practice'),
  'Write and find': guide('docs search-and-dashboards shortcuts offline offline-and-online'),
  'Connect': [...guide('ai github apps-and-automation imports copy-a-project'), 'docs/CLI.md', 'AGENTS.md', 'docs/API.md'],
  'Run it': [...guide('project-settings people-and-security'), 'docs/MAC-APP.md', 'docs/SELF-HOSTING.md', 'docs/CONFIGURATION.md', 'docs/LICENCES.md'],
  'Build it': ['docs/CONTRIBUTING.md', 'docs/DEVELOPMENT.md', 'docs/ARCHITECTURE.md', 'docs/ENGINE.md', 'docs/reference/CLI.md', 'docs/reference/ENDPOINTS.md', 'docs/reference/DATABASE.md'],
  'More': [],
};
const all = ['README.md', 'AGENTS.md', ...readdirSync(join(root, 'docs'), { recursive: true }).filter((f) => f.endsWith('.md')).map((f) => posix.join('docs', f)).sort()];
const placed = Object.values(MENU).flat();
for (const p of placed) if (!all.includes(p)) throw new Error(`the menu in docs-site.mjs names ${p}, which is not there`);
MENU.More.push(...all.filter((p) => !placed.includes(p)));
const order = Object.values(MENU).flat();

const md = Object.fromEntries(all.map((p) => [p, readFileSync(join(root, p), 'utf8')]));
/** README.md is the front page; the rest keep their folders, so relative links and pictures work. */
const file = (p) => (p === 'README.md' ? 'index.html' : p.replace(/README\.md$/, 'index.html').replace(/\.md$/, '.html'));
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const TITLES = { 'README.md': 'What Trace is', 'docs/guide/README.md': 'All guide pages' };
const title = (p) => TITLES[p] ?? headings(md[p]).find((h) => h.level === 1)?.text ?? p;

/** Where a link in a page leads: another page, a picture, or a file of the code on GitHub. */
function target(page, href) {
  if (/^([a-z]+:|#)/.test(href)) return href;
  const [path, hash] = href.split('#');
  const to = posix.normalize(posix.join(posix.dirname(page), path));
  const end = hash ? `#${hash}` : '';
  if (md[to]) return `${posix.relative(posix.dirname(file(page)), file(to)) || posix.basename(file(to))}${end}`;
  if (to === LOGO) return posix.relative(posix.dirname(file(page)), 'icon.png');
  if (to.startsWith('docs/images/')) return posix.relative(posix.dirname(file(page)), to);
  return `${code}/${to}${end}`;
}

function render(page) {
  const ids = headings(md[page]);
  let n = 0;
  const marked = new Marked({
    gfm: true,
    renderer: {
      heading({ tokens, depth }) {
        const { id } = ids[n++];
        return `<h${depth} id="${id}">${this.parser.parseInline(tokens)}${depth > 1 ? `<a class="here" href="#${id}" aria-label="Link to this part">#</a>` : ''}</h${depth}>\n`;
      },
      code({ text, lang }) {
        if (lang === 'mermaid') return `<pre class="mermaid">${esc(text)}</pre>\n`;
        return `<div class="code"><button type="button" class="copy">Copy</button><pre><code>${esc(text)}</code></pre></div>\n`;
      },
      image({ href, text }) {
        return `<img src="${esc(target(page, href))}" alt="${esc(text)}" loading="lazy">`;
      },
      link({ href, tokens }) {
        return `<a href="${esc(target(page, href))}">${this.parser.parseInline(tokens)}</a>`;
      },
      table({ header, rows }) {
        const row = (cells, tag) => `<tr>${cells.map((c) => `<${tag}>${this.parser.parseInline(c.tokens)}</${tag}>`).join('')}</tr>`;
        const head = header.some((h) => h.text) ? `<thead>${row(header, 'th')}</thead>` : '';
        return `<div class="table"><table>${head}<tbody>${rows.map((r) => row(r, 'td')).join('')}</tbody></table></div>\n`;
      },
      html({ text }) {
        return text.replace(/(src|href)="([^"]+)"/g, (_, a, h) => `${a}="${esc(target(page, h))}"`);
      },
    },
  });
  return marked.parse(md[page]);
}

/** Search looks through every part of every page: a heading, and the text under it. */
function parts(page) {
  const html = render(page);
  return html.split(/(?=<h[1-4] id=")/).map((part) => {
    const id = /^<h[1-4] id="([^"]*)"/.exec(part)?.[1] ?? '';
    const text = part.replace(/<a class="here".*?<\/a>|<button.*?<\/button>/g, '').replace(/<[^>]+>/g, ' ')
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
    const head = headings(md[page]).find((h) => h.id === id)?.text ?? title(page);
    return { u: file(page) + (id ? `#${id}` : ''), p: title(page), h: head, t: text.slice(head.length).trim() };
  }).filter((p) => p.t);
}

rmSync(join(out, 'docs'), { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync(join(root, 'docs/images'), join(out, 'docs/images'), { recursive: true });
for (const f of ['site.css', 'site.js']) copyFileSync(join(root, 'scripts/docs-site', f), join(out, f));
copyFileSync(join(root, LOGO), join(out, 'icon.png'));
const mermaid = process.env.MERMAID && join(process.env.MERMAID, 'node_modules/mermaid/dist/mermaid.min.js');
if (mermaid && !existsSync(mermaid)) throw new Error(`no mermaid in ${process.env.MERMAID}`);
if (mermaid) copyFileSync(mermaid, join(out, 'mermaid.js'));

for (const page of all) {
  const up = posix.relative(posix.dirname(file(page)), '.') || '.';
  const at = order.indexOf(page);
  const near = (p, word) => (p ? `<a href="${up}/${file(p)}"><small>${word}</small>${esc(title(p))}</a>` : '<span></span>');
  const menu = Object.entries(MENU).filter(([, list]) => list.length).map(([name, list]) =>
    `<h2>${name}</h2><ul>${list.map((p) => `<li><a href="${up}/${file(p)}"${p === page ? ' aria-current="page"' : ''}>${esc(title(p))}</a></li>`).join('')}</ul>`).join('');
  const toc = headings(md[page]).filter((h) => h.level === 2 || h.level === 3);
  const body = render(page);
  const target_ = join(out, file(page));
  mkdirSync(dirname(target_), { recursive: true });
  writeFileSync(target_, `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title(page))} · Trace</title>
<link rel="icon" href="${up}/icon.png">
<link rel="stylesheet" href="${up}/site.css">
<script>document.documentElement.dataset.theme = localStorage.getItem('trace-docs-theme') || 'auto';</script>
</head>
<body data-up="${up}">
<a class="skip" href="#main">Skip to the page</a>
<header>
<button type="button" id="menu" aria-expanded="false" aria-controls="nav">Menu</button>
<a class="brand" href="${up}/index.html"><img src="${up}/icon.png" alt="" width="26" height="26"> Trace <span>docs</span></a>
<div class="search"><input id="q" type="search" placeholder="Search the docs   /" aria-label="Search the docs" autocomplete="off" role="combobox" aria-expanded="false" aria-controls="found"><div id="found" role="listbox" hidden></div></div>
<button type="button" id="theme" aria-label="Light or dark"><svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M8 1.5a6.5 6.5 0 0 1 0 13z" fill="currentColor"/></svg></button>
<a class="gh" href="https://github.com/hiroksarker/trace">GitHub</a>
</header>
<nav id="nav" aria-label="Pages">${menu}</nav>
<main id="main">
<article>${body}</article>
<footer class="near">${near(order[at - 1], 'Before')}${near(order[at + 1], 'Next')}</footer>
<p class="edit"><a href="${code}/${page}">This page on GitHub</a></p>
</main>
<aside aria-label="On this page">${toc.length > 1 ? `<h2>On this page</h2><ul>${toc.map((h) => `<li class="l${h.level}"><a href="#${h.id}">${esc(h.text)}</a></li>`).join('')}</ul>` : ''}</aside>
${mermaid && body.includes('class="mermaid"') ? `<script src="${up}/mermaid.js"></script>` : ''}
<script src="${up}/search.js" defer></script>
<script src="${up}/site.js" defer></script>
</body>
</html>
`);
}
const index = all.flatMap(parts);
writeFileSync(join(out, 'search.js'), `window.PARTS=${JSON.stringify(index)};\n`);
console.log(`${all.length} pages and ${index.length} parts to search, in ${out}`);
