// Adds a finished-looking demo project to a workspace you already have: an online shop with tickets, a full Wiki and
// test cases that link to each other, for showing Trace to people or trying it out. Everything in it is made up.
//   node scripts/demo-project.mjs https://trace.example.com [--key DEMO]
// It asks for your sign-in, uses it once and signs out. It needs only Node, so the file also works on its own.
// For a script, set TRACE_EMAIL and TRACE_PASSWORD. It only adds, and never changes
// what is there. Trace can't delete a project yet, so on a server you use for real work, run it once.
import { createInterface } from 'node:readline';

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

const day = (from) => new Date(Date.now() + from * 86_400_000).toISOString().slice(0, 10);

// --- The shop's work. `id` is what the rest of this file calls a ticket; {id} in a text becomes its key. ---
const EPICS = [
  ['accounts', 'Accounts and sign-in', 'in_progress', 'high', 'Shoppers make an account, sign in and look after their details.'],
  ['catalogue', 'Find a product', 'in_progress', 'high', 'Search, filters and product pages that answer a shopper’s questions.'],
  ['checkout', 'Cart and checkout', 'in_progress', 'urgent', 'From the cart to a paid order in under a minute, on a phone too.'],
  ['orders', 'Orders and refunds', 'todo', 'medium', 'What happens after payment: tracking, cancelling and money back.'],
];
// id, epic, title, status, priority, points, who/what/why, criteria
const STORIES = [
  ['signup', 'accounts', 'Create an account with an email', 'done', 'high', 3, 'As a new shopper I want an account, so that my orders are in one place.',
    ['A new email and a password of 10 characters or more make an account', 'An email that has an account gets the same answer as a new one', 'The account works only after the emailed link is opened']],
  ['signin', 'accounts', 'Sign in and out', 'done', 'high', 2, 'As a returning shopper I want to sign in, so that I can see my orders.',
    ['The right email and password sign the shopper in', 'Five wrong passwords lock sign-in for 15 minutes']],
  ['reset', 'accounts', 'Reset a forgotten password', 'in_review', 'medium', 3, 'As a shopper who forgot the password I want a new one, so that I don’t lose my account.',
    ['A reset link works once, for 60 minutes', 'A new password signs out every other device']],
  ['search', 'catalogue', 'Search products by name', 'done', 'high', 5, 'As a shopper I want to search, so that I find a product without browsing.',
    ['Results show products whose name or brand has the words', 'A search with no results suggests three popular products']],
  ['filter', 'catalogue', 'Filter by size, colour and price', 'in_progress', 'medium', 5, 'As a shopper I want filters, so that I see only what I could buy.',
    ['Filters combine, and the address keeps them for sharing', 'A product that is out of stock in every size is hidden']],
  ['cart', 'checkout', 'Add products to the cart', 'done', 'urgent', 3, 'As a shopper I want a cart, so that I can buy several things at once.',
    ['The cart shows each product, its quantity and the total', 'The quantity can’t go above what is in stock', 'The cart is still there after signing in on another device']],
  ['pay', 'checkout', 'Pay by card', 'in_review', 'urgent', 8, 'As a shopper I want to pay by card, so that I get my order.',
    ['A valid card is charged once and the order is confirmed', 'A declined card shows why, and the cart is kept', 'The bank’s 3-D Secure check opens when it asks for one']],
  ['discount', 'checkout', 'Use a discount code', 'in_progress', 'medium', 3, 'As a shopper I want to use a code, so that I pay less.',
    ['A valid code lowers the total before payment', 'An expired code says when it ended', 'Only one code works per order']],
  ['email', 'orders', 'Send an order confirmation email', 'in_progress', 'medium', 2, 'As a shopper I want an email, so that I have proof of my order.',
    ['The email arrives within 2 minutes with the order number and total']],
  ['refund', 'orders', 'Refund an order', 'todo', 'high', 5, 'As a support agent I want to refund an order, so that the shopper gets the money back.',
    ['Only support agents and admins can refund', 'A refund is never more than what was paid', 'An order can be refunded up to 30 days after delivery']],
];
const OTHERS = [
  ['bugsale', { type: 'bug', severity: 'major', priority: 'high', status: 'todo', parent: 'discount', title: 'Discount code is ignored when the cart has a sale item',
    description: '**Steps**\n1. Add a product that is on sale\n2. Add a product at full price\n3. Use the code `SAVE10`\n\n**Expected:** 10% off the full-price product.\n\n**What happens:** the total doesn’t change, and there is no message.' }],
  ['bugfocus', { type: 'bug', severity: 'minor', priority: 'medium', status: 'in_progress', parent: 'pay', title: 'Card form loses focus on mobile Safari',
    description: '**Steps**\n1. Open checkout on an iPhone\n2. Type the card number\n\n**Expected:** the cursor goes on to the expiry date.\n\n**What happens:** the keyboard closes after the last digit.' }],
  ['sdk', { type: 'task', priority: 'high', status: 'todo', parent: 'checkout', title: 'Update the payment provider’s library', description: 'The version we use loses support in three months. Read their upgrade notes first.' }],
  ['load', { type: 'task', priority: 'medium', status: 'backlog', title: 'Load test checkout for the spring sale', description: 'Target: 200 orders a minute for 30 minutes, with 95% of pages under 1 second.' }],
];

// --- Test cases: id, folder, story, criterion (from 0, or null), title, priority, before, steps. ---
const CASES = [
  ['newacc', 'Accounts > Sign-up', 'signup', 0, 'New shopper creates an account', 'high', 'Signed out. An email address that has no account.',
    ['Open Create account|The form asks for a name, an email and a password', 'Fill it in with a password of 10 characters and send it|A page says to check your email']],
  ['usedacc', 'Accounts > Sign-up', 'signup', 1, 'Sign-up with an email that has an account', 'medium', 'The shopper ann@example.com exists.',
    ['Create an account with ann@example.com|The page says the same as for a new email', 'Look in Ann’s inbox|The email says she has an account already, and has no sign-up link']],
  ['verify', 'Accounts > Sign-up', 'signup', 2, 'Account opens only after the email link', 'high', 'An account was made, and its link not opened yet.',
    ['Sign in with the new account|The page asks to confirm the email first', 'Open the link in the email, then sign in|The shopper is signed in', 'Open the same link again|The page says the link was used already']],
  ['login', 'Accounts > Sign-in', 'signin', 0, 'Sign in with the right password', 'critical', 'The shopper ann@example.com exists. Signed out.',
    ['Sign in as Ann|The top bar shows her name', 'Reload the page|She is still signed in', 'Choose Sign out|The sign-in page opens, and Back doesn’t show her orders']],
  ['lock', 'Accounts > Sign-in', 'signin', 1, 'Five wrong passwords lock sign-in', 'high', 'The shopper ann@example.com exists. Signed out.',
    ['Sign in with a wrong password 5 times|Each time: "Wrong email or password"', 'Sign in with the right password|The page says to wait 15 minutes', 'Wait 15 minutes, then sign in with the right password|Ann is signed in']],
  ['resetonce', 'Accounts > Password reset', 'reset', 0, 'Reset link works once', 'high', 'A reset link was emailed less than 60 minutes ago.',
    ['Open the link and set a new password|The shopper is signed in', 'Open the link again|The page says the link was used already']],
  ['find', 'Catalogue > Search', 'search', 0, 'Search finds products by name and brand', 'high', 'The test catalogue is loaded: 3 products have "canvas" in the name.',
    ['Search for canvas|3 products show', 'Search for CANVAS|The same 3 products show', 'Search for the brand Northway|Only Northway products show']],
  ['nothing', 'Catalogue > Search', 'search', 1, 'Search without results', 'low', 'The test catalogue is loaded.',
    ['Search for zzzz|"Nothing found for zzzz" and three popular products show']],
  ['filters', 'Catalogue > Filters', 'filter', 0, 'Filters combine and can be shared', 'medium', 'The test catalogue is loaded.',
    ['Open Shoes and choose size 42 and colour black|Only black shoes in size 42 show', 'Copy the address and open it in a private window|The same products and filters show', 'Clear the filters|All shoes show']],
  ['addcart', 'Checkout > Cart', 'cart', 0, 'Add two products and check the total', 'critical', 'An empty cart.',
    ['Add a mug at 12.00|The cart shows 1 product and 12.00', 'Add a shirt at 25.00 and set its quantity to 2|The total is 62.00', 'Remove the mug|The total is 50.00']],
  ['stock', 'Checkout > Cart', 'cart', 1, 'Quantity stops at the stock', 'high', 'A product with 3 in stock.',
    ['Add it and set the quantity to 3|The total is 3 times the price', 'Set the quantity to 4|It goes back to 3, and the page says only 3 are left']],
  ['paycard', 'Checkout > Payment', 'pay', 0, 'Pay with a valid card', 'critical', 'One product in the cart. The payment provider is in test mode.',
    ['Open checkout and fill in the address|Delivery options show', 'Pay with 4242 4242 4242 4242, any later date and any CVC|The order page shows the order number and total', 'Open the provider’s test dashboard|There is one charge, for the same amount']],
  ['decline', 'Checkout > Payment', 'pay', 1, 'Declined card keeps the cart', 'critical', 'One product in the cart. The payment provider is in test mode.',
    ['Pay with 4000 0000 0000 0002|"Your bank declined the card. Try another one."', 'Open the cart|The product is still there', 'Pay with 4242 4242 4242 4242|The order is confirmed']],
  ['secure', 'Checkout > Payment', 'pay', 2, '3-D Secure check', 'high', 'One product in the cart. The payment provider is in test mode.',
    ['Pay with 4000 0027 6000 3184|The bank’s check opens over the page', 'Approve it|The order is confirmed', 'Do it again and refuse the check|The page says the payment was not approved, and nothing is charged']],
  ['twice', 'Checkout > Payment', 'pay', 0, 'Pressing Pay twice makes one order', 'high', 'One product in the cart. The network is slowed to 3G in the browser’s tools.',
    ['Press Pay twice, quickly|The button is off after the first press', 'Open My orders|There is one new order']],
  ['code', 'Checkout > Discounts', 'discount', 0, 'Valid code lowers the total', 'high', 'A cart of 50.00, no sale items. The code SAVE10 gives 10%.',
    ['Type SAVE10 and choose Apply|The total is 45.00, and the discount has its own line', 'Pay|The card is charged 45.00']],
  ['oldcode', 'Checkout > Discounts', 'discount', 1, 'Expired code says when it ended', 'medium', 'The code WINTER ended yesterday.',
    ['Type WINTER and choose Apply|The page says it ended, with yesterday’s date', 'Look at the total|It has not changed']],
  ['confirm', 'Orders > Emails', 'email', 0, 'Confirmation email after payment', 'high', 'An order was just paid.',
    ['Open the shopper’s inbox within 2 minutes|There is an email with the order number', 'Compare its total with the order page|They are the same']],
  ['who', 'Orders > Refunds', 'refund', 0, 'Only support and admins can refund', 'critical', 'A paid order of 40.00. A shopper, a support agent and an admin.',
    ['Open the order as the shopper|There is no Refund button', 'Send the refund request to the API as the shopper|The answer is 403', 'Refund the order as the support agent|The order shows Refunded']],
  ['toomuch', 'Orders > Refunds', 'refund', 1, 'Refund can’t be more than was paid', 'critical', 'A paid order of 40.00. Signed in as a support agent.',
    ['Refund 40.01|The page says the most is 40.00', 'Refund 15.00|25.00 can still be refunded', 'Refund 25.01|The page says the most is 25.00', 'Refund 25.00|The order shows Refunded, with both refunds listed']],
];
// What a tester found so far in the regression run: case, status, minutes, comment. The rest is still to do.
const RESULTS = [
  ['newacc', 'passed', 4, ''], ['usedacc', 'passed', 3, ''], ['verify', 'passed', 5, ''], ['login', 'passed', 3, ''], ['lock', 'passed', 18, ''],
  ['find', 'passed', 3, ''], ['nothing', 'passed', 1, ''], ['addcart', 'passed', 4, 'Also tried with 20 products.'], ['stock', 'passed', 3, ''],
  ['paycard', 'passed', 6, ''], ['decline', 'passed', 5, ''],
  ['secure', 'failed', 8, 'After refusing the check, the page keeps loading. No message after 60 seconds. Chrome on Windows.'],
  ['code', 'failed', 4, 'Works without sale items. With one in the cart the total stays the same: {bugsale}.'],
  ['confirm', 'blocked', 1, 'The staging mail server is down.'],
  ['filters', 'retest', 5, 'The colour filter was lost once after Back. Could not repeat it.'],
];

// --- The Wiki: title, picture, parent, page. ---
const PAGES = [
  ['Start here', '👋', null, `
> [!INFO]
> This is a **demo project**. The shop, its people and its numbers are made up. Change anything you like.

The **Online shop** sells clothes and homeware to shoppers in Europe. This Wiki is where the team writes down what it builds, how, and how it knows that it works.

## Find your way

| You want to | Read |
| --- | --- |
| Know what we are building and why | [[Product requirements]] |
| Use the shop, or help someone who does | [[User guide]] |
| Change the code | [[Architecture]], [[Data model]], [[API reference]] |
| Test a change | [[Test strategy]], [[Test data and environments]] |
| Put a version live | [[Release checklist]] |
| Fix it at 3 in the morning | [[Payments runbook]] |

## Now

\`\`\`tql
project = ${KEY} AND status IN (in_progress, in_review) ORDER BY priority DESC
\`\`\`

## Words we use

| Word | Means |
| --- | --- |
| Shopper | Someone who buys, with or without an account |
| Support agent | One of us who helps shoppers and can refund |
| Order | A cart that was paid |
| Sale item | A product with its price already lowered |
`],
  ['Product requirements', '🎯', 'Start here', `
> [!INFO]
> **Release:** 1.0 · **Owner:** Product · **Agreed with:** Engineering, QA, Support

## Problem
A third of shoppers who fill a cart leave before they pay. Most are on a phone. They tell us that checkout is slow, and that they don't trust it when something goes wrong.

## Goals
- A returning shopper pays in **under a minute** on a phone
- Fewer than **1 in 5** filled carts are left behind
- Support handles a refund in **one screen**

## Not in this release
- Gift cards
- More than one currency
- A phone app

## What we build

### Accounts
{signup}, {signin} and {reset}. Buying without an account comes later.

### Finding a product
{search} and {filter}. Search looks at names and brands, not at descriptions.

### Cart and checkout
{cart}, {pay} and {discount}. The rules for money are in [[Payment rules]].

### After the order
{email} and {refund}.

## Beyond features

| Need | Target |
| --- | --- |
| Speed | 95% of pages show in 1 second |
| Availability | 99.9% a month |
| Accessibility | WCAG 2.2, level AA |
| Privacy | A shopper can download and delete their data |

## Still open
- [ ] Do we show delivery costs in the cart, before the address?
- [ ] How long do we keep a cart that nobody comes back to?
- [x] Which payment provider do we use? See [[Decision: hosted card form]]
`],
  ['Payment rules', '💳', 'Product requirements', `
What must be true about money. When code and this page disagree, one of them has a bug.

## Paying
1. The shopper types the card into the provider's form. The number **never reaches our servers**.
2. If the bank asks for a check, it opens over the page.
3. We make the order only after the provider says the card was charged.
4. One order has one charge, even when Pay is pressed twice: {twice}.

## Messages

| What happened | What the shopper reads | Test |
| --- | --- | --- |
| Declined | Your bank declined the card. Try another one. | {decline} |
| Check refused | The payment was not approved. Nothing was charged. | {secure} |
| Provider is down | We can't take payments right now. Your cart is saved. | |

## Discounts
- One code per order.
- A code lowers full-price products only, never sale items. This is where {bugsale} goes wrong.
- We round to the cent, once, on the total.

## Refunds
- Only support agents and admins: {who}.
- Never more than was paid, all refunds together: {toomuch}.
- Up to 30 days after delivery.

> [!WARNING]
> Never write a card number to a log, not even part of one.
`],
  ['User guide', '📖', 'Start here', `
For shoppers, and for support agents who help them.

## Create an account
1. Choose **Create account** at the top.
2. Type your name, your email and a password of at least 10 characters.
3. Open the link we email you. It works for 24 hours.

No email? Look in your spam folder, then ask for a new link on the sign-in page.

## Find a product
Type a name or a brand in the search box. On a list, choose a **size**, a **colour** or a **price** to see less. Copy the address to share exactly what you see.

## Buy
1. Choose a size, then **Add to cart**.
2. Open the cart and check the quantity.
3. Have a code? Type it and choose **Apply**.
4. Choose **Checkout**, fill in the address and pay by card.

You get an email with your order number within 2 minutes.

## Get your money back
Write to support within 30 days after delivery, with your order number. The money is on your card in 3 to 5 working days.

## For support agents: refund an order
1. Find the order by its number or the shopper's email.
2. Choose **Refund** and type the amount. It can be less than the whole order.
3. Write why. The shopper sees this in their email.

## Questions people ask

| Question | Answer |
| --- | --- |
| Why was my card declined? | The bank decides and doesn't tell us why. Try another card or call the bank |
| Can I use two codes? | No, one per order |
| Can I change my order? | Until it is sent. After that, return it |
`],
  ['Architecture', '🏗️', 'Start here', `
## The parts

| Part | Does | Made with |
| --- | --- | --- |
| Web shop | What shoppers see | React |
| Shop API | All the rules: carts, orders, refunds | Node.js |
| Search | Finds products | PostgreSQL full-text search |
| Worker | Emails and other slow work | Node.js, a queue in PostgreSQL |
| Payment provider | Cards and bank checks | Hosted, not ours |

## What happens when someone pays
1. The web shop asks the API to start a payment for the cart.
2. The API checks stock and prices **again**, and asks the provider for a payment.
3. The shopper types the card into the provider's form.
4. The provider calls our webhook. The API checks its signature, makes the order and takes the stock.
5. The worker sends the email.

The webhook may come twice, or before the shopper is back on our page. Step 4 looks the payment up first, so it makes one order.

## Rules we keep
- The API decides. The web shop never sends a price.
- Every change to an order writes who, what and when.
- Slow work goes to the worker, so a page never waits for an email.

## Read next
[[Data model]] · [[API reference]] · [[Decision: hosted card form]]
`],
  ['Data model', '🗃️', 'Architecture', `
| Table | Holds | Points to |
| --- | --- | --- |
| \`shoppers\` | Name, email, password hash, when the email was confirmed | |
| \`products\` | Name, brand, price, sale price | |
| \`variants\` | One size and colour of a product, and its stock | \`products\` |
| \`carts\` | An open cart | \`shoppers\`, or a browser |
| \`cart_lines\` | A variant and a quantity | \`carts\`, \`variants\` |
| \`orders\` | Total, status, address | \`shoppers\` |
| \`order_lines\` | What was bought, with the price **at that time** | \`orders\`, \`variants\` |
| \`payments\` | The provider's number, amount and status | \`orders\` |
| \`refunds\` | Amount, reason, who did it | \`payments\` |
| \`discount_codes\` | Code, percent, first and last day | |

## An order's status

| Status | Next |
| --- | --- |
| \`paid\` | \`sent\`, \`cancelled\` |
| \`sent\` | \`delivered\` |
| \`delivered\` | \`refunded\`, for 30 days |
| \`cancelled\`, \`refunded\` | The end |

Money is kept in cents, as whole numbers.
`],
  ['API reference', '🔌', 'Architecture', `
The address is \`https://api.shop.example.com/v1\`. Send and receive JSON. Sign in, then send \`Authorization: Bearer <token>\`.

| Method | Path | Does | Who |
| --- | --- | --- | --- |
| POST | \`/accounts\` | Creates an account | Anyone |
| POST | \`/sessions\` | Signs in | Anyone |
| GET | \`/products?q=mug&size=M\` | Searches and filters | Anyone |
| PUT | \`/cart/lines/:variant\` | Sets a quantity; 0 removes | Shopper |
| POST | \`/cart/discount\` | Uses a code | Shopper |
| POST | \`/payments\` | Starts a payment for the cart | Shopper |
| GET | \`/orders/:number\` | One order | Its shopper, support |
| POST | \`/orders/:number/refunds\` | Gives money back | Support, admin |

## Example: refund part of an order

\`\`\`json
POST /v1/orders/10042/refunds
{ "amount": 1500, "reason": "The mug arrived broken" }
\`\`\`

\`\`\`json
201 Created
{ "id": "rf_81", "amount": 1500, "left": 2500 }
\`\`\`

## When it goes wrong

| Status | Means |
| --- | --- |
| 400 | Something in the request is wrong. \`message\` says what |
| 401 | Not signed in |
| 403 | Signed in, but not allowed |
| 409 | Out of stock, or refunded already |
| 429 | Too many tries. Wait a minute |
`],
  ['Decision: hosted card form', '⚖️', 'Architecture', `
**Decided** · Engineering, Product and Security

## The question
Do we build our own card form, or use the payment provider's?

## What we looked at

| | Our own form | The provider's form |
| --- | --- | --- |
| Looks like the shop | Exactly | Close enough |
| Card numbers on our servers | Yes | **No** |
| Yearly security audit | Long | Short |
| Time to build | 8 weeks | 2 weeks |

## The decision
We use **the provider's form**.

## What follows
- We can't change every detail of the form, such as {bugfocus}. We report those to the provider.
- Changing provider later means changing {pay}, not the rest of checkout.
`],
  ['Test strategy', '🧪', 'Start here', `
How we know that a change works before a shopper finds out.

## What we test, and where

| Kind | Finds | When | Who |
| --- | --- | --- | --- |
| Unit tests | Wrong sums and rules | Every commit | Developer |
| API tests | Wrong permissions, broken contracts | Every pull request | Developer, QA |
| Browser tests | Broken main paths | Every night | QA |
| Manual regression | What looks or feels wrong | Before a release | QA |
| Exploring | What nobody thought of | Every sprint | Everyone |

## Most care goes to money
We ask how likely it is to break, and how much it hurts.

| Area | Risk | So we |
| --- | --- | --- |
| Payment, refunds | High | Test every criterion and its edges, by hand and by machine |
| Accounts | High | Test every criterion, and who may do what |
| Cart, discounts | Medium | Test every criterion |
| Search, filters | Low | Test the main path |

## A story is done when
- [ ] Each acceptance criterion has a test case
- [ ] Those cases passed on staging
- [ ] No critical or major bug is open on it
- [ ] The Wiki says what changed

## Stories that still miss a test

\`\`\`tql
project = ${KEY} AND type = story AND coverage != full
\`\`\`

## Bugs

| Severity | Means | Fixed |
| --- | --- | --- |
| Critical | Nobody can pay, or data is lost | Now |
| Major | A feature doesn't work, and there is no way around it | Before the release |
| Minor | Annoying, with a way around it | When we are near |
`],
  ['Test data and environments', '🧰', 'Test strategy', `
| Environment | Address | For | Data |
| --- | --- | --- | --- |
| Local | \`http://localhost:8080\` | Building | A small catalogue |
| Staging | \`https://staging.shop.example.com\` | Testing | The test catalogue, new every night |
| Live | \`https://shop.example.com\` | Shoppers | Real. **Never test here** |

## Test cards
Only on local and staging, where the payment provider is in test mode. Use any later date and any CVC.

| Card | What happens | Case |
| --- | --- | --- |
| \`4242 4242 4242 4242\` | Charged | {paycard} |
| \`4000 0000 0000 0002\` | Declined | {decline} |
| \`4000 0027 6000 3184\` | The bank asks for a check | {secure} |

## People

| Email | Is |
| --- | --- |
| \`ann@example.com\` | A shopper with 3 orders |
| \`sam@example.com\` | A support agent |
| \`alex@example.com\` | An admin |

Their passwords are in the team's password manager, not here.

## Codes

| Code | Gives |
| --- | --- |
| \`SAVE10\` | 10% off |
| \`WINTER\` | Nothing. It ended yesterday, every day |
`],
  ['Release checklist', '🚀', 'Start here', `
Copy this page for each release.

## The day before
- [ ] Every story in the release is done
- [ ] The regression run is finished, and each failure has a bug or a reason
- [ ] No critical or major bug is open
- [ ] [[Release notes 1.0]] is written, and support has read it

## Open bugs

\`\`\`tql
project = ${KEY} AND type = bug AND status != done ORDER BY severity DESC
\`\`\`

## Going live
1. Tell the team channel.
2. Back up the database.
3. Put the version live for 10% of shoppers.
4. Watch errors and paid orders for 30 minutes.
5. Go to 100%.

## Go back when
- More than 2% of payments fail for 5 minutes
- Orders drop by half compared with yesterday

Go back first and look for the cause after. [[Payments runbook]] says how.
`],
  ['Release notes 1.0', '📣', 'Release checklist', `
> [!INFO]
> A draft. It is finished when the release is.

## New
- **Accounts.** Create one with your email: {signup}
- **Search** by name and brand: {search}
- **A cart** that follows you to your other devices: {cart}
- **Pay by card**, with your bank's own check: {pay}

## Coming in this release
- {filter}
- {discount}
- {refund}

## Known problems
- {bugsale}
- {bugfocus}
`],
  ['Payments runbook', '🛠️', 'Start here', `
> [!DANGER]
> Payments are down when more than 5% fail for 5 minutes. Call the engineer on duty, then start here.

## Look
1. Is it us or the provider? Open their status page.
2. Did we put something live in the last hour?
3. What do the errors say? Search the API's log for \`payment_failed\`.

## Do

| You see | Do |
| --- | --- |
| The provider is down | Turn on the notice "We can't take payments right now". Carts are kept |
| It started with our release | Go back to the version before |
| Webhooks fail with 401 | The signing secret changed. Copy the new one from the provider |
| Orders are missing for paid charges | Send the webhooks again from the provider's dashboard. It is safe to do twice |

## After
- [ ] Payments fail less than 1% for 30 minutes
- [ ] The notice is off
- [ ] Every charge has an order
- [ ] A bug is filed, and what we learned is written down here
`],
];

async function build() {
  const w = await signIn();
  if ((await call('GET', '/projects')).some((p) => p.key === KEY)) throw new Error(`there is already a project ${KEY} in ${w.name}. Nothing was changed. Pick another key, such as --key ${KEY.slice(0, 9)}2`);
  const me = w.user_id;
  const refs = {};
  const fill = (text) => text.replace(/\{(\w+)\}/g, (all, id) => refs[id] ?? all);
  const at = `/projects/${KEY}`;

  console.log(`Adding "Online shop (demo)" to ${w.name}…`);
  await post('/projects', { key: KEY, name: 'Online shop (demo)' });
  started = true;
  const release = await post(`${at}/releases`, { name: '1.0', targetDate: day(21), description: 'The first version shoppers can buy from.' });
  const sprint = await post(`${at}/sprints`, { name: 'Sprint 3', startsOn: day(-5), endsOn: day(9) });

  const criteria = {};
  for (const [id, title, status, priority, description] of EPICS) {
    refs[id] = (await post(`${at}/items`, { type: 'epic', title, status, priority, description, releaseId: release.id })).ref;
  }
  for (const [id, epic, title, status, priority, storyPoints, description, list] of STORIES) {
    refs[id] = (await post(`${at}/items`, {
      type: 'story', title, status, priority, storyPoints, description, criteria: list, parentRef: refs[epic], releaseId: release.id, assigneeId: me, sprintId: sprint.id,
    })).ref;
    criteria[id] = (await call('GET', `/items/${refs[id]}`)).criteria;
  }
  for (const [id, { parent, ...item }] of OTHERS) {
    refs[id] = (await post(`${at}/items`, { ...item, ...(parent && { parentRef: refs[parent] }), releaseId: release.id, ...(item.status !== 'backlog' && { sprintId: sprint.id }) })).ref;
  }
  console.log(`  ${EPICS.length + STORIES.length + OTHERS.length} tickets`);

  for (const [id, feature, story, criterion, title, priority, preconditions, steps] of CASES) {
    refs[id] = (await post(`${at}/cases`, {
      title, feature, priority, preconditions, itemRefs: [refs[story]],
      steps: steps.map((s) => ({ action: s.split('|')[0], expected: s.split('|')[1] })),
    })).ref;
    await post(`/criteria/${criteria[story][criterion].id}/coverage`, { testCaseRef: refs[id] });
  }
  console.log(`  ${CASES.length} test cases`);

  const run = await post(`${at}/runs`, { name: 'Release 1.0 regression', description: 'Version 1.0.0-rc1 on staging.', releaseId: release.id, scope: 'all', assignTo: me });
  for (const [id, status, minutes, message] of RESULTS) {
    await post(`/runs/${run.ref}/results`, { caseRef: refs[id], status, message: fill(message), durationMs: minutes * 60_000 });
  }
  console.log(`  a test run with ${RESULTS.length} results`);

  // Pages that are true today are marked verified; the notes for a release that isn't out stay a draft.
  const pages = {};
  for (const [title, emoji, parent, body] of PAGES) {
    pages[title] = (await post(`${at}/docs`, { title, emoji, body: fill(body.trim()), ...(parent && { parent: pages[parent] }) })).number;
    if (title !== 'Release notes 1.0') await call('PATCH', `${at}/docs/${pages[title]}`, { status: 'verified' });
  }
  console.log(`  ${PAGES.length} Wiki pages`);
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
