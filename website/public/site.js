// The clips of Trace. Each plays while it is on screen, unless the visitor stopped it or prefers less motion.
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
const seen = new IntersectionObserver((entries) => {
  for (const { target, isIntersecting } of entries) {
    target.dataset.seen = isIntersecting ? 'yes' : '';
    follow(target);
  }
}, { threshold: 0.35 });
function follow(video) {
  const play = video.dataset.seen && !video.dataset.stopped;
  if (play) video.play().catch(() => {}); else video.pause();
  const button = video.nextElementSibling;
  button.toggleAttribute('data-stopped', !!video.dataset.stopped);
  button.setAttribute('aria-label', video.dataset.stopped ? 'Play the clip' : 'Pause the clip');
}
for (const video of document.querySelectorAll('.clip video')) {
  video.controls = false;
  const button = Object.assign(document.createElement('button'), { type: 'button', className: 'pause' });
  video.after(button);
  if (still) video.dataset.stopped = 'yes';
  button.addEventListener('click', () => {
    video.dataset.stopped = video.dataset.stopped ? '' : 'yes';
    follow(video);
  });
  follow(video);
  seen.observe(video);
}

// The three clips at the top follow each other.
const film = document.getElementById('film');
const steps = [...document.querySelectorAll('[data-clip]')];
const says = {
  write: 'Three steps in plain English are typed into a new test in Trace, and the test is added',
  run: film.getAttribute('aria-label'),
  why: 'The path of a failed test in Trace, then its likely cause, its steps and the video of the moment it broke',
};
const current = () => steps.find((s) => s.getAttribute('aria-pressed') === 'true');
function showClip(step) {
  for (const s of steps) {
    s.setAttribute('aria-pressed', s === step);
    s.lastElementChild.style.transform = '';
  }
  const name = step.dataset.clip;
  document.getElementById('stage').dataset.shows = name;
  film.poster = `clips/${name}.webp`;
  film.src = `clips/${name}.mp4`;
  film.setAttribute('aria-label', says[name]);
  follow(film);
}
for (const step of steps) step.addEventListener('click', () => {
  film.dataset.stopped = '';
  showClip(step);
});
film.addEventListener('ended', () => showClip(steps[(steps.indexOf(current()) + 1) % steps.length]));
film.addEventListener('timeupdate', () => {
  if (film.duration) current().lastElementChild.style.transform = `scaleX(${film.currentTime / film.duration})`;
});
document.getElementById('stage').dataset.shows = 'run';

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
