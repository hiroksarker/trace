import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planCase } from '../browser/steps.js';
import { lineOf } from './code-plan.service.js';
import { caseSteps, type CodeMap, type CodePage, planOf } from './code-map.js';

const page = (route: string, name: string, more: Partial<CodePage> = {}): CodePage => ({
  route, name, file: `src/${name}.jsx`, files: [], headings: [name], fields: [], acts: [], links: [], shows: [], tests: [], ...more,
});
const act = (name: string, more: Partial<CodePage['acts'][number]> = {}): CodePage['acts'][number] => ({ name, at: 'src/x.jsx:9', says: [], fails: [], ...more });
const map = (...pages: CodePage[]): CodeMap => ({ app: '', framework: 'React', files: 9, pages, notes: [] });
const texts = (t?: { steps: { text: string }[] }) => t?.steps.map((s) => s.text);

const checkout = page('/checkout', 'Checkout', {
  fields: [
    { name: 'Name', type: 'text', at: 'src/Checkout.jsx:5', form: 1, rules: [{ value: '', says: 'Who is it for?', at: 'src/Checkout.jsx:2' }] },
    { name: 'Email', type: 'email', at: 'src/Checkout.jsx:6', good: 'ann@example.com', form: 1, rules: [{ value: 'nope', at: 'src/Checkout.jsx:6' }] },
  ],
  acts: [act('Order', { submit: true, form: 1, says: ['Order placed'], then: 'src/Checkout.jsx:3' })],
});
const login = page('/login', 'Login', {
  fields: [{ name: 'Email', type: 'email', at: 'a:1', form: 1, rules: [] }, { name: 'Password', type: 'password', at: 'a:2', form: 1, rules: [] }],
  acts: [act('Sign in', { submit: true, form: 1, goes: '/account' })],
});

test('a form gives one test that it works, and one for each rule', () => {
  const plan = planOf(map(checkout));
  const works = plan.find((t) => t.title === '“Order” on Checkout says “Order placed”');
  assert.deepEqual(texts(works), ['Go to "/checkout"', 'Type "Test" into "Name"', 'Type "ann@example.com" into "Email"', 'Click "Order"', 'See "Order placed"']);
  assert.equal(works?.useCase, 'Ordering');
  assert.equal(works?.steps[4].at, 'src/Checkout.jsx:3');
  const rule = plan.find((t) => t.title.includes('Who is it for?'));
  assert.deepEqual(texts(rule), ['Go to "/checkout"', 'Empty "Name"', 'Type "ann@example.com" into "Email"', 'Click "Order"', 'See "Who is it for?"', 'Not see "Order placed"']);
  // The browser refuses this one and says it in its own words.
  assert.ok(plan.some((t) => t.title === '“Order” with “nope” as Email is refused'));
});

test('a guarded page turns away who is signed out, and is reached with the test account', () => {
  const account = page('/account', 'Account', { signIn: '/login', acts: [act('Sign out', { goes: '/login' })] });
  const plan = planOf(map(login, account));
  assert.deepEqual(texts(plan.find((t) => t.title.startsWith('Account asks'))), ['Go to "/account"', 'URL contains "/login"', 'See "Login"']);
  const out = plan.find((t) => t.title.startsWith('“Sign out”'));
  assert.deepEqual(texts(out)?.slice(0, 4), ['Go to "/login"', 'Type "{{user}}" into "Email"', 'Type "{{password}}" into "Password"', 'Click "Sign in"']);
});

test('a page that needs something from another one is reached by the link, which keeps what the app remembers', () => {
  const menu = page('/menu', 'Menu', { acts: [act('Add Margherita', { says: ['In your cart'] })], links: [{ name: 'Cart (1)', to: '/cart', at: 'src/App.jsx:4', shared: true }] });
  const cart = page('/cart', 'Cart', { headings: ['Your cart is empty'], before: { route: '/menu', act: 'Add Margherita', at: 'x:1' }, shows: ['Total $12.50'] });
  const t = planOf(map(menu, cart)).find((x) => x.title.startsWith('After'));
  assert.deepEqual(texts(t), ['Go to "/menu"', 'Click "Add Margherita"', 'Click "Cart"', 'See "Total $12.50"']);
  assert.deepEqual(t?.pages, ['/menu', '/cart']);
});

test('what the code does not say is asked, not made up', () => {
  const t = planOf(map(page('/post', 'Post', { fields: [{ name: 'Title', type: 'text', at: 'p:1', form: 1, rules: [] }], acts: [act('Publish', { submit: true, form: 1, sends: 'POST /posts' })] }))).find((x) => x.title.includes('Publish'));
  assert.equal(t?.ready, false);
  assert.equal(t?.steps.at(-1)?.kind, 'do');
});

test('an address with a part nobody knows makes no test', () => {
  assert.equal(planOf(map(page('/orders/:id', 'Order'))).length, 0);
  assert.equal(planOf(map(page('/orders/:id', 'Order', { example: '/orders/7' })))[0].steps[0].text, 'Go to "/orders/7"');
});

test('every step can be followed by a runner, and the same code gives the same plan', () => {
  const all = map(checkout, login, page('/account', 'Account', { signIn: '/login' }), page('/', 'Home', { links: [{ name: 'Check out', to: '/checkout', at: 'h:1' }] }));
  const plan = planOf(all);
  for (const t of plan) assert.deepEqual(planCase(caseSteps(t.steps)).problems, [], t.title);
  assert.equal(new Set(plan.map((t) => t.key)).size, plan.length);
  assert.deepEqual(planOf(all), plan);
});

test('a check goes with the step before it, and a failure finds its line in the plan again', () => {
  const steps = [{ kind: 'do', text: 'Go to "/"' }, { kind: 'do', text: 'Click "Save"' }, { kind: 'check', text: 'See "Saved"' }, { kind: 'check', text: 'Not see "Error"' }] as const;
  assert.deepEqual(caseSteps([...steps]), [{ action: 'Go to "/"', expected: '' }, { action: 'Click "Save"', expected: 'See "Saved"; Not see "Error"' }]);
  assert.equal(lineOf([...steps], 2, 'Step 2 (Click "Save"): expected to see "Saved", but it isn\'t on the page'), 2);
  assert.equal(lineOf([...steps], 2, 'nothing called that'), 1);
});
