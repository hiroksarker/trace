// The docs website: search, the theme, the menu on a phone and the Copy buttons.
const $ = (id) => document.getElementById(id);
const up = document.body.dataset.up;
const q = $('q');
const found = $('found');
let pick = 0;

const words = (s) => s.toLowerCase().split(/\s+/).filter(Boolean);
/** Every word must be there. A word in the heading counts most, then in the page's title, then in the text. */
function find(text) {
  const all = words(text);
  return window.PARTS.map((part) => {
    const [h, p, t] = [part.h, part.p, part.t].map((s) => s.toLowerCase());
    let score = 0;
    for (const w of all) {
      const s = (h.includes(w) ? 12 : 0) + (p.includes(w) ? 5 : 0) + (t.includes(w) ? 2 : 0);
      if (!s) return null;
      score += s;
    }
    if (h.includes(text.trim().toLowerCase())) score += 10;
    // The pages that explain come before those for developers: the references, the design and each page's technical notes.
    return { part, score: /reference\/|ARCHITECTURE|API\.|technical-notes/.test(part.u) ? score / 3 : score };
  }).filter(Boolean).sort((a, b) => b.score - a.score).slice(0, 12);
}
/** Adds text with the searched words marked. */
function mark(el, text, all) {
  const re = new RegExp(`(${all.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi');
  text.split(re).forEach((s, i) => {
    if (i % 2) el.append(Object.assign(document.createElement('mark'), { textContent: s }));
    else el.append(s);
  });
}
function choose(i) {
  const links = [...found.querySelectorAll('a')];
  if (!links.length) return;
  pick = (i + links.length) % links.length;
  links.forEach((a, n) => a.setAttribute('aria-selected', n === pick));
  q.setAttribute('aria-activedescendant', links[pick].id);
  links[pick].scrollIntoView({ block: 'nearest' });
}
function close() {
  found.hidden = true;
  q.setAttribute('aria-expanded', 'false');
}
function show() {
  const text = q.value;
  if (!words(text).length) return close();
  found.replaceChildren();
  const hits = find(text);
  hits.forEach(({ part }, n) => {
    const a = Object.assign(document.createElement('a'), { href: `${up}/${part.u}`, id: `hit${n}` });
    a.setAttribute('role', 'option');
    const at = Math.max(0, part.t.toLowerCase().indexOf(words(text)[0]) - 40);
    const small = document.createElement('small');
    mark(a, part.h === part.p ? part.h : `${part.p} › ${part.h}`, words(text));
    mark(small, `${at ? '…' : ''}${part.t.slice(at, at + 130)}…`, words(text));
    a.append(small);
    a.addEventListener('click', close);
    found.append(a);
  });
  if (!hits.length) found.append(Object.assign(document.createElement('p'), { textContent: 'Nothing found. Try one word.' }));
  found.hidden = false;
  q.setAttribute('aria-expanded', 'true');
  choose(0);
}
q.addEventListener('input', show);
q.addEventListener('focus', show);
q.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    choose(pick + (e.key === 'ArrowDown' ? 1 : -1));
  } else if (e.key === 'Enter') found.querySelectorAll('a')[pick]?.click();
  else if (e.key === 'Escape') {
    close();
    q.blur();
  }
});
document.addEventListener('click', (e) => e.target.closest('.search') || close());
document.addEventListener('keydown', (e) => {
  if (e.key === '/' && !e.target.closest('input') && !e.ctrlKey && !e.metaKey) {
    e.preventDefault();
    q.focus();
  }
});

const dark = () => getComputedStyle(document.documentElement).colorScheme === 'dark'
  || (document.documentElement.dataset.theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
$('theme').addEventListener('click', () => {
  const next = dark() ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  localStorage.setItem('trace-docs-theme', next);
});
$('menu').addEventListener('click', () => $('menu').setAttribute('aria-expanded', $('nav').classList.toggle('open')));
document.querySelector('nav [aria-current]')?.scrollIntoView({ block: 'center' });

for (const b of document.querySelectorAll('.copy')) {
  b.addEventListener('click', async () => {
    await navigator.clipboard.writeText(b.nextElementSibling.textContent);
    b.textContent = 'Copied';
    setTimeout(() => (b.textContent = 'Copy'), 1500);
  });
}
if (window.mermaid) window.mermaid.initialize({ startOnLoad: true, theme: dark() ? 'dark' : 'neutral' });
