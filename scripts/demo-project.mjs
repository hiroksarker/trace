// Adds a finished-looking demo project to a workspace you already have: an online shop with tickets, a full Wiki and
// test cases that link to each other, for showing Trace to people or trying it out. Everything in it is made up.
//   node scripts/demo-project.mjs https://trace.example.com [--key DEMO]
// The app has the same thing under Create project. This asks for your sign-in, uses it once and signs out. It needs only Node.
// For a script, set TRACE_EMAIL and TRACE_PASSWORD. It only adds, and never changes
// what is there. Project settings, Delete project takes it away again.
import { createInterface } from 'node:readline';
import { buildShop } from '../apps/web/src/demo/shop.mjs';

const args = process.argv.slice(2);
const at = args.indexOf('--key');
const KEY = (at >= 0 ? args.splice(at, 2)[1] : 'DEMO')?.toUpperCase() ?? '';
const site = args[0]?.replace(/\/+$/, '');
const fail = (text) => {
  console.error(text);
  process.exit(1);
};
if (!site || !/^https?:\/\/[^/]+$/.test(site) || !/^[A-Z][A-Z0-9]{1,9}$/.test(KEY)) fail('Usage: node demo-project.mjs https://trace.example.com [--key DEMO]');
if (site.startsWith('http:') && !/^http:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(site)) fail('Use the https address, so your password is not sent in the open.');

/** Asks on the terminal; `hidden` keeps what is typed off the screen. */
function ask(question, hidden = false) {
  return new Promise((done) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl.question(question, (answer) => (rl.close(), hidden && process.stdout.write('\n'), done(answer.trim())));
    if (hidden) rl._writeToOutput = () => {};
  });
}

let token = '';
let workspace = '';
let started = false;
async function call(method, path, body) {
  const res = await fetch(`${site}/v1${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }), ...(workspace && { 'x-trace-workspace': workspace }) },
    ...(body && { body: JSON.stringify(body) }),
  });
  const answer = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(`${[answer.message ?? res.statusText].flat().join(', ')} (${method} ${path})`), { needsCode: answer.needsCode });
  return answer;
}
const post = (path, body) => call('POST', path, body);

async function signIn() {
  const email = process.env.TRACE_EMAIL ?? (await ask('Email: '));
  const password = process.env.TRACE_PASSWORD ?? (await ask('Password (it stays hidden): ', true));
  let answer;
  try {
    answer = await post('/auth/login', { email, password });
  } catch (err) {
    if (!err.needsCode) throw err;
    answer = await post('/auth/login', { email, password, code: await ask('Code from your authenticator app: ') });
  }
  token = answer.token;
  const mine = answer.workspaces.filter((w) => w.role !== 'viewer');
  if (!mine.length) throw new Error('you are in no workspace where you can make a project');
  let pick = mine[0];
  if (mine.length > 1) {
    mine.forEach((w, n) => console.log(`  ${n + 1}. ${w.name}`));
    pick = mine[Number(await ask('Which workspace? ')) - 1];
    if (!pick) throw new Error('no such workspace');
  }
  workspace = pick.id;
  return pick;
}

async function build() {
  const w = await signIn();
  if ((await call('GET', '/projects')).some((p) => p.key === KEY)) throw new Error(`there is already a project ${KEY} in ${w.name}. Nothing was changed. Pick another key, such as --key ${KEY.slice(0, 9)}2`);
  console.log(`Adding "Online shop (demo)" to ${w.name}…`);
  await buildShop({ call, key: KEY, me: w.user_id, say: (part) => (started ? console.log(`  ${part}`) : (started = true)) });
  console.log(`\nDone. Open ${site}, then Projects, Online shop (demo). In the Wiki, begin with "Start here".`);
}

try {
  await build();
} catch (err) {
  console.error(`\nStopped: ${err.message}`);
  if (started) console.error(`The project ${KEY} is there, but not complete. Run this again with another --key for a full one.`);
  process.exitCode = 1;
} finally {
  if (token) await post('/auth/logout').catch(() => {});
}
