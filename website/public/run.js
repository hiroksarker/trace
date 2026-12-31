// The example run at the top: three plain-English tests against a small made-up pizza shop. It plays once.
(() => {
  const $ = (id) => document.getElementById(id);
  const page = $('page'), cursor = $('cursor'), map = $('map'), run = document.querySelector('.run');
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;

  const shop = (cart, body) => `<header><b>Slice</b><span>Menu</span><span data-cart>Cart (${cart})</span></header><main>${body}</main>`;
  const PAGES = {
    login: () => shop(0, '<h4>Sign in</h4>Email<span class="field" data-email></span>Password<span class="field" data-password></span><span class="btn" data-signin>Sign in</span>'),
    menu: (cart = 0) => shop(cart, `<p data-welcome>Welcome back, Ann</p><h4>Menu</h4><div class="line-item">Margherita $12.50<span class="btn" data-add>Add Margherita</span></div><div class="line-item">Pepperoni $14.00<span class="btn">Add Pepperoni</span></div>`),
    cart: (message = '') => shop(1, `<h4>Your cart</h4><p>Total: $12.50</p>Coupon<span class="field" data-coupon></span>${message}<p><span class="btn" data-apply>Apply</span> <span class="btn" data-place>Place order</span></p>`),
    order: () => shop(0, '<h4 class="good" data-placed>Order placed</h4><p>Your pizza is on its way.</p>'),
  };
  const go = (to) => ({ text: `Go to /${to}`, act: () => open(to) });
  const type = (value, into, at, secret) => ({ text: `Type "${secret ? '••••••••' : value}" into "${into}"`, act: () => typeIn(at, secret ? '••••••••' : value) });
  const click = (name, at, then) => ({ text: `Click "${name}"`, act: () => press(at, then) });
  const see = (words, at) => ({ text: `See "${words}"`, act: () => look(at) });
  const TESTS = [
    { name: 'Sign in opens the menu', steps: [
      go('login'), type('ann@example.com', 'Email', 'email'), type('', 'Password', 'password', true),
      click('Sign in', 'signin', () => open('menu', true)), see('Welcome back', 'welcome')] },
    { name: 'Order a pizza', steps: [
      go('menu'), click('Add Margherita', 'add', () => { page.innerHTML = PAGES.menu(1); }), click('Cart (1)', 'cart', () => open('cart', true)),
      click('Place order', 'place', () => open('order', true)), see('Order placed', 'placed')] },
    { name: 'A coupon lowers the total', steps: [
      go('cart'), type('SAVE10', 'Coupon', 'coupon'),
      click('Apply', 'apply', () => { page.innerHTML = PAGES.cart('<p class="bad" data-error>Something went wrong</p>'); find('coupon').textContent = 'SAVE10'; }),
      see('Coupon applied', null)],
      cause: 'POST /coupon answered 500 during this step, so the server failed, not the test.' },
  ];

  let turn = 0, paused = false, fast = false, current;
  class Stopped extends Error {}
  /** Waits, but not while paused. Throws when a newer run has begun. */
  async function wait(ms) {
    const mine = turn;
    for (let left = fast ? 0 : ms; left > 0 || paused;) {
      await new Promise((r) => setTimeout(r, 40));
      if (mine !== turn) throw new Stopped();
      if (!paused) left -= 40;
    }
  }
  const find = (at) => page.querySelector(`[data-${at}]`);
  const node = (name) => map.querySelector(`[data-page=${name}]`);
  /** The map keeps a small copy of each page as it looks now. */
  function picture() {
    const copy = page.cloneNode(true);
    copy.removeAttribute('id');
    node(current).querySelector('.shot').replaceChildren(copy);
  }
  async function open(to, followed) {
    current = to;
    page.innerHTML = PAGES[to]();
    $('address').textContent = `pizza.example/${to}`;
    for (const n of map.children) n.classList.toggle('here', n.dataset.page === to);
    node(to).classList.add('seen-page');
    if (followed) node(to).classList.add('came');
    picture();
    await wait(450);
  }
  async function moveTo(el) {
    const a = el.getBoundingClientRect(), b = page.getBoundingClientRect();
    cursor.style.transform = `translate(${a.left - b.left + Math.min(a.width * 0.6, 120)}px, ${a.top - b.top + a.height * 0.5}px)`;
    await wait(600);
    el.classList.add('aim');
  }
  async function typeIn(at, value) {
    const el = find(at);
    await moveTo(el);
    for (const letter of value) { el.textContent += letter; await wait(45); }
    el.classList.remove('aim');
    picture();
  }
  async function press(at, then) {
    await moveTo(find(at));
    await wait(260);
    find(at).classList.remove('aim');
    await then();
    picture();
  }
  async function look(at) {
    await wait(300);
    if (!at) { find('error').classList.add('missed'); picture(); await wait(500); return false; }
    find(at).classList.add('seen');
    picture();
    await wait(650);
  }

  const mark = (el, how) => { el.classList.remove('now', 'pass', 'fail'); if (how) el.classList.add(how); };
  const state = (word, rest) => { const [a, b] = $('run-state').children; a.textContent = word; b.textContent = rest; };
  function lay() {
    $('tests').replaceChildren(...TESTS.map((t) => {
      const li = document.createElement('li');
      li.innerHTML = '<h3><span class="mark"></span></h3><ol hidden></ol>';
      li.firstChild.append(t.name);
      li.lastChild.append(...t.steps.map((s) => {
        const step = document.createElement('li');
        step.innerHTML = '<span class="mark"></span>';
        step.append(s.text);
        return step;
      }));
      return li;
    }));
    for (const n of map.children) { n.className = ''; n.querySelector('.shot').replaceChildren(); }
    for (const p of document.querySelectorAll('.progress i')) mark(p);
  }

  async function play() {
    turn += 1;
    paused = false;
    run.classList.remove('paused');
    $('play').textContent = 'Pause';
    lay();
    await open('login');
    let passed = 0;
    for (const [i, test] of TESTS.entries()) {
      const li = $('tests').children[i], bar = document.querySelectorAll('.progress i')[i], steps = li.querySelector('ol');
      for (const other of document.querySelectorAll('.tests ol')) other.hidden = other !== steps;
      mark(li, 'now'); mark(bar, 'now');
      state('Running', `test ${i + 1} of ${TESTS.length}`);
      let how = 'pass';
      for (const [n, step] of test.steps.entries()) {
        mark(steps.children[n], 'now');
        if ((await step.act()) === false) how = 'fail';
        mark(steps.children[n], how);
        await wait(180);
      }
      mark(li, how); mark(bar, how);
      if (how === 'pass') passed += 1;
      else {
        node(current).classList.add('broke');
        const cause = document.createElement('p');
        cause.className = 'cause';
        cause.innerHTML = '<strong>Likely cause: product bug</strong>';
        cause.append(test.cause);
        li.append(cause);
      }
      await wait(700);
    }
    state('Finished', `${passed} passed, ${TESTS.length - passed} failed`);
    $('play').textContent = 'Run again';
    turn += 1;
  }
  const start = () => play().catch((e) => { if (!(e instanceof Stopped)) throw e; });

  $('play').addEventListener('click', () => {
    if ($('play').textContent === 'Run again') { fast = false; start(); return; }
    paused = !paused;
    run.classList.toggle('paused', paused);
    $('play').textContent = paused ? 'Continue' : 'Pause';
  });
  // Someone who asked for less motion sees the finished run, and can still play it.
  fast = still;
  start();
})();
