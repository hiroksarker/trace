// The example release. Same rules as apps/api/src/releases/readiness.ts.
const $ = (id) => document.getElementById(id);
function score() {
  const done = (name) => $(`f-${name}`).checked;
  const parts = { coverage: done('coverage') ? 1 : 6 / 13, passing: done('passing') ? 1 : 5 / 6, bugs: done('bugs') ? 0.95 : 0.7 };
  const total = Math.round(100 * (0.4 * parts.coverage + 0.4 * parts.passing + 0.2 * parts.bugs));
  for (const [name, part] of Object.entries(parts)) {
    $(`m-${name}`).value = part * 100;
    $(`t-${name}`).textContent = `${Math.round(part * 100)}%`;
  }
  const go = total >= 80;
  $('score').textContent = total;
  $('verdict').textContent = go ? 'Go' : 'No-go';
  $('why').textContent = go ? 'The score is 80 or more, with no critical bug.' : 'The score is under 80.';
  document.querySelector('.ready').classList.toggle('go', go);
}
for (const box of document.querySelectorAll('.ready input')) box.addEventListener('change', score);
score(); // a browser may bring ticked boxes back on reload

const tabs = [...document.querySelectorAll('[role=tab]')];
function show(tab) {
  for (const t of tabs) {
    t.setAttribute('aria-selected', t === tab);
    t.tabIndex = t === tab ? 0 : -1;
    $(t.getAttribute('aria-controls')).hidden = t !== tab;
  }
}
tabs.forEach((tab, i) => {
  tab.addEventListener('click', () => show(tab));
  tab.addEventListener('keydown', (e) => {
    const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    const next = tabs[(to + tabs.length) % tabs.length];
    show(next);
    next.focus();
  });
});

$('copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText($('cmd').textContent);
    $('copy').textContent = 'Copied';
  } catch {
    getSelection().selectAllChildren($('cmd'));
    $('copy').textContent = 'Press Ctrl+C or ⌘C';
  }
  setTimeout(() => { $('copy').textContent = 'Copy'; }, 2000);
});
