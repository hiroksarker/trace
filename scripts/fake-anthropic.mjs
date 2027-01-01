// A stand-in for the Anthropic Messages API, used by smoke.sh so CI can test
// AI drafting without a real key. Accepts only FAKE_ANTHROPIC_KEY.
import { createServer } from 'node:http';

const port = Number(process.env.PORT ?? 4010);
const expectedKey = process.env.FAKE_ANTHROPIC_KEY ?? 'sk-ant-smoke-test-key-000001';

const answer = {
  cases: [
    {
      title: 'Pay with a valid card',
      preconditions: 'A cart with one item',
      kind: 'happy_path',
      criteria: [1],
      steps: [
        { action: 'Open checkout and enter a valid card', expected: 'The card form accepts it' },
        { action: 'Press Pay', expected: 'The order confirmation page shows' },
      ],
    },
    {
      title: 'Declined card shows an error',
      preconditions: 'A cart with one item',
      kind: 'negative',
      criteria: [2, 9],
      steps: [{ action: 'Pay with a card the bank declines', expected: 'An error says the card was declined' }],
    },
  ],
  questions: ['Which card brands must be accepted?'],
};

// Rewrites test steps the browser runner can't read: knows "sign in" and "the dashboard",
// and says it can't guess anything else.
function rewriteAnswer(request) {
  const prompt = request.messages.map((m) => (typeof m.content === 'string' ? m.content : '')).join('\n');
  const wanted = (/Rewrite only these steps: ([\d, ]+)/.exec(prompt)?.[1] ?? '').split(',').map((n) => Number(n.trim())).filter(Boolean);
  const steps = [...prompt.matchAll(/<step index="(\d+)"><action>([^<]*)<\/action><expected>([^<]*)<\/expected><\/step>/g)];
  return {
    steps: wanted.map((index) => {
      const s = steps.find((m) => Number(m[1]) === index);
      const action = s?.[2] ?? '';
      const expected = s?.[3] ?? '';
      if (/sign in as ann/i.test(action)) {
        return {
          index,
          action: 'Type "ann@example.com" into "Email"; type "pizza123" into "Password"; click "Sign in"',
          expected: /menu/i.test(expected) ? 'See "Welcome back, Ann"' : '',
        };
      }
      return { index, action: '', expected: '', cannot: 'The step does not say which button or field to use.' };
    }),
  };
}

// Journeys through an explored app: one that can be followed, and one that presses a button the
// app doesn't have, which Trace must leave out.
const journeys = {
  cases: [
    {
      title: 'Order a pizza from start to finish',
      why: 'Ordering is what people come for.',
      steps: [
        { action: 'Go to "/menu"', expected: 'See "Menu"' },
        { action: 'Click "Add Margherita"', expected: 'See "Cart (1)"' },
        { action: 'Go to "/cart"; click "Place order"', expected: 'See "Order placed"' },
      ],
    },
    { title: 'Pay with a gift card', why: 'Made up.', steps: [{ action: 'Go to "/cart"', expected: '' }, { action: 'Click "Use gift card"', expected: '' }] },
  ],
};

// Reviews every group in a triage prompt: the first group is confirmed as a
// product bug with a rewritten title, so tests can see the review applied.
function triageAnswer(request) {
  const prompt = request.messages.map((m) => (typeof m.content === 'string' ? m.content : '')).join('\n');
  const groups = [...prompt.matchAll(/<group id="(\d+)" rule_cause="(\w+)"[\s\S]*?<title>([^<]*)<\/title>/g)];
  const label = { product_bug: 'Fails', test_bug: 'Fix test', environment: 'Test environment down', flaky: 'Flaky' };
  return {
    summary: `Reviewed ${groups.length} failure groups. The checkout server error is the one to fix before release.`,
    groups: groups.map(([, id, cause, title], i) => ({
      id: Number(id),
      cause: i === 0 ? 'product_bug' : cause,
      confidence: i === 0 ? 'high' : 'medium',
      reason: i === 0 ? 'Checkout returns a server error for every saved card.' : 'Matches the rule-based guess.',
      title: i === 0 ? 'Checkout fails with a server error for saved cards' : `${label[cause] ?? 'Check'}: ${title}`,
      description: 'Drafted by the fake model.',
      severity: i === 0 ? 'critical' : 'major',
    })),
  };
}

// Writes a brief that names the open bugs, and tries a verdict-flipping
// headline and an unknown id, which Trace must ignore.
function briefAnswer(request) {
  const prompt = request.messages.map((m) => (typeof m.content === 'string' ? m.content : '')).join('\n');
  const bugs = [...prompt.matchAll(/^- ([A-Z][A-Z0-9]*-\d+) \[(critical|major)/gm)].map((m) => m[1]);
  const failing = [...new Set([...prompt.matchAll(/^- ([A-Z][A-Z0-9]*-TC-\d+) [^\n]*\[triage: product_bug\]/gm)].map((m) => m[1]))];
  return {
    headline: 'Hold the release: checkout is failing for saved cards and one bug is still open.',
    risks: [
      { title: 'Checkout errors for saved cards', level: 'high', evidence: `Failing: ${failing.join(', ') || 'none'}` },
      { title: 'Open bugs', level: 'medium', evidence: bugs.join(', ') || 'none' },
    ],
    mustFix: [...bugs, ...failing, 'NOPE-999'],
    recommendation: 'Fix the checkout error, re-run the nightly suite, then write the brief again.',
  };
}

// Summarises an item's linked code: names the files it was shown, checks every
// criterion, and tries a criterion number that does not exist, which Trace must drop.
function codeAnswer(request) {
  const prompt = request.messages.map((m) => (typeof m.content === 'string' ? m.content : '')).join('\n');
  const files = [...prompt.matchAll(/<file commits="\d+">([^<]*)<\/file>/g)].map((m) => m[1]);
  const criteria = [...prompt.matchAll(/<criterion n="(\d+)" tests="(\d+)">([^<]*)<\/criterion>/g)];
  return {
    summary: `Card payments now go through the new payment gateway, and a declined charge is retried once before the shopper sees an error. The card form now shows the gateway's error message. (${files.length} files)`,
    risks: [
      { title: 'A retried charge could be taken twice', level: 'high', evidence: files.find((f) => /charge/.test(f)) ?? 'charge code' },
      { title: 'Gateway errors shown to shoppers may leak internal codes', level: 'medium', evidence: files.find((f) => /CardForm/.test(f)) ?? 'card form' },
    ],
    criteriaCheck: [
      ...criteria.map(([, n, tests, text]) => ({
        criterion: Number(n),
        status: /secure/i.test(text) ? 'not_seen' : /declined/i.test(text) ? 'addressed' : 'unclear',
        note: /secure/i.test(text)
          ? 'No commit mentions 3-D Secure and no file looks like it handles it.'
          : /declined/i.test(text)
            ? 'The retry commit changes how declined charges are handled.'
            : `Seems covered by the gateway change; ${tests} linked test(s).`,
      })),
      { criterion: 99, status: 'addressed', note: 'Made up.' },
    ],
    testIdeas: [
      { title: 'A declined charge that is retried is taken once', why: 'The retry is new and no test checks for a double charge.' },
      { title: '3-D Secure challenge opens for a card that asks for it', why: 'The criterion has no test and the change shows no sign of it.' },
    ],
  };
}

// Matches unlinked commits: anything about vaults or saved cards to the item
// titled "Save cards", discounts to "discount", and an unknown ref for the rest.
function matchAnswer(request) {
  const prompt = request.messages.map((m) => (typeof m.content === 'string' ? m.content : '')).join('\n');
  const items = [...prompt.matchAll(/<item ref="([^"]+)" status="[^"]*">([^<]*)<\/item>/g)].map((m) => ({ ref: m[1], title: m[2] }));
  const find = (re) => items.find((i) => re.test(i.title))?.ref ?? null;
  const commits = [...prompt.matchAll(/<commit id="([^"]+)"[^>]*>\s*<message>([^<]*)<\/message>/g)];
  return {
    matches: commits.map(([, id, message]) => {
      if (/vault|saved|token/i.test(message)) return { commit: id, ref: find(/save cards/i), confidence: 'high', reason: 'Stores card tokens, which is what saving a card needs.' };
      if (/discount|promo|coupon/i.test(message)) return { commit: id, ref: find(/discount/i), confidence: 'medium', reason: 'Changes how discount codes are applied.' };
      if (/focus|safari|mobile/i.test(message)) return { commit: id, ref: find(/focus/i), confidence: 'medium', reason: 'Fixes the card form losing focus, which this bug reports.' };
      if (/bump|deps|lint/i.test(message)) return { commit: id, ref: null, confidence: 'low', reason: 'Dependency upkeep; no item fits.' };
      return { commit: id, ref: 'NOPE-404', confidence: 'high', reason: 'Made up.' };
    }),
  };
}

// Designs tests from a ticket's requirements: keeps the ticket's criteria, adds a rule
// from any wiki page it was shown, weighs every source, judges the ticket's own tests, leaves one criterion uncovered when there are three
// or more (so the gate's FAIL can be seen), and writes one weak check for the lint.
function designAnswer(request) {
  const prompt = request.messages.map((m) => (typeof m.content === 'string' ? m.content : '')).join('\n');
  const acs = [...prompt.matchAll(/^AC-(\d+)\. (.+)$/gm)].map((m) => ({ id: `AC-${m[1]}`, text: m[2] }));
  const pages = [...prompt.matchAll(/<source kind="(page|wiki)" label="([^"]*)">\n([\s\S]*?)\n<\/source>/g)]
    .filter((m) => m[1] === 'page' || /\babove \d/.test(m[3])).map((m) => [m[0], m[2], m[3]]);
  const read = [...prompt.matchAll(/<source kind="([^"]*)" label="([^"]*)">\n([\s\S]*?)\n<\/source>/g)].map((m) => ({ kind: m[1], source: m[2], text: m[3] }));
  const own = [...(read.find((x) => x.kind === 'tests')?.text ?? '').matchAll(/^([A-Z][A-Z0-9]*-TC-\d+) (.+?)(?: \[last: \w+\])?$/gm)].map((m) => ({ ref: m[1], title: m[2] }));
  const same = (x, y) => x.toLowerCase().includes(y.toLowerCase().replace(/\.$/, ''));
  const wordsOf = (x) => x.toLowerCase().match(/[a-z0-9]{4,}/g) ?? [];
  const surfaces = (/<surfaces>([^<]*)<\/surfaces>/.exec(prompt)?.[1] ?? 'Web').split(',').map((x) => x.trim());
  const web = surfaces[0];
  const api = surfaces.find((x) => /api/i.test(x));
  const limit = pages.map((p) => /(\d[\d,.]*)/.exec(p[2])?.[1]).find(Boolean);
  const rules = pages.length
    ? [{ id: 'BR-1', text: limit ? `Orders above ${limit} need an extra confirmation step` : pages[0][2].split('\n')[0].slice(0, 160), source: pages[0][1] }]
    : [];
  const covered = acs.length >= 3 ? acs.slice(0, -1) : acs;
  const cases = covered.flatMap((ac, i) => {
    const subject = ac.text.replace(/\.$/, '');
    const list = [{
      title: `[${web}] Verify ${subject.charAt(0).toLowerCase()}${subject.slice(1)}`,
      priority: i === 0 ? 'high' : 'medium', kind: 'happy_path',
      preconditions: 'Signed in as a shopper with one item in the cart',
      steps: [
        { action: 'Open the cart and press Checkout', expected: 'The payment page shows the order total' },
        { action: 'Complete the step the criterion describes', expected: `${subject}` },
        { action: 'Open Orders', expected: 'The new order is listed once, with status Paid' },
      ],
      traces_to: [ac.id], oracle: { kind: 'ac', ref: ac.id, question: '' },
      motivating_risk: i === 0 ? 'The main path could pass the screen check and still leave no order behind' : '',
    }];
    if (i === 1) list.push({
      title: `[${web}] Verify a refused attempt leaves no order`,
      priority: 'medium', kind: 'negative', preconditions: 'Signed in as a shopper; the gateway is set to decline',
      steps: [
        { action: 'Press Pay', expected: 'It works as expected' },
        { action: 'Open Orders', expected: 'No new order is listed and the cart still holds the item' },
      ],
      traces_to: [ac.id], oracle: { kind: 'ac', ref: ac.id, question: '' }, motivating_risk: '',
    });
    return list;
  });
  if (rules.length) cases.push({
    title: `[${web}] Verify an order just above ${limit ?? 'the limit'} asks for confirmation`,
    priority: 'high', kind: 'boundary', preconditions: 'Signed in as a shopper',
    steps: [
      { action: `Put items worth just under ${limit ?? 'the limit'} in the cart and pay`, expected: 'The order is paid without an extra step' },
      { action: `Put items worth exactly ${limit ?? 'the limit'} in the cart and pay`, expected: 'The order is paid without an extra step' },
      { action: `Put items worth just above ${limit ?? 'the limit'} in the cart and pay`, expected: 'A confirmation step opens before the charge' },
    ],
    traces_to: ['BR-1'], oracle: { kind: 'br', ref: 'BR-1', question: '' },
    motivating_risk: 'An off-by-one at the limit lets large orders skip the check',
  });
  cases.push({
    title: `[${api ?? web}] Verify a double submit charges once`,
    priority: 'high', kind: 'never', preconditions: 'Signed in as a shopper with one item in the cart',
    steps: [
      { action: api ? 'Send the pay request twice within one second' : 'Double-click Pay', expected: 'One order is created' },
      { action: 'Check the payment gateway log for the order', expected: 'Exactly one charge exists for the order' },
    ],
    traces_to: ['NV-1'], oracle: { kind: 'never', ref: 'NV-1', question: '' },
    motivating_risk: 'A slow response lets a second click through',
  });
  const says = { ticket: 'States what is asked for', code: 'Shows the fields and messages the page has today', flow: 'Shows how a shopper reaches the page today', tests: `${own.length} of them are this ticket's own` };
  return {
    evaluation: read.map((x) => ({
      source: x.source, finding: x.text === '(empty)' ? 'Says nothing yet' : says[x.kind] ?? x.text.split('\n').find((l) => /^[\w"]/.test(l) && l.length > 25)?.slice(0, 160) ?? 'Names the feature',
      verdict: x.kind === 'page' || x.kind === 'wiki' ? 'adds' : x.text === '(empty)' ? 'not_relevant' : 'agrees',
    })),
    // A test that shares two words with a criterion fits it, and one word means that it was about something near it.
    existing_tests: own.flatMap((t) => {
      const near = acs.map((a) => ({ id: a.id, n: wordsOf(a.text).filter((w) => wordsOf(t.title).includes(w)).length })).sort((x, y) => y.n - x.n)[0];
      if (!near?.n) return [];
      return [{ ref: t.ref, verdict: near.n > 1 ? 'keep' : 'update', why: near.n > 1 ? '' : 'Its steps are about the old wording of the criterion', traces_to: [near.id] }];
    }),
    analysis: {
      summary: `The change lets a shopper ${acs[0]?.text.toLowerCase().replace(/\.$/, '') ?? 'do what the ticket describes'}.`,
      actor: 'Shopper',
      acceptance_criteria: [
        ...acs.map((a) => ({ ...a, derived: false, source: 'Ticket' })),
        ...(acs.length ? [] : [{ id: 'AC-1', text: 'The flow the ticket describes completes and shows a confirmation', derived: true, source: 'Ticket description' }]),
      ],
      business_rules: rules,
      must_never_happen: [{ id: 'NV-1', text: 'A shopper is charged twice for one order', why: 'Refunds cost support time and trust' }],
      open_questions: ['The ticket says checkout should be "fast": how many seconds is acceptable?', ...(pages.length ? [] : ['Is there a spec page with the limits?'])],
      assumptions: pages.length ? [] : ['No wiki page was linked; rules come from the ticket alone.'],
    },
    cases: cases.filter((c) => !own.some((t) => same(t.title, c.title))),
  };
}

// Writes a ticket text: names the ticket and what was asked for, so tests can see the prompt arrived.
function assistAnswer(request) {
  const prompt = request.messages.map((m) => (typeof m.content === 'string' ? m.content : '')).join('\n');
  const status = /<ticket ref="[^"]*" status="([^"]*)"/.exec(prompt)?.[1] ?? '';
  const title = /<title>([^<]*)<\/title>/.exec(prompt)?.[1] ?? '';
  const comments = [...prompt.matchAll(/<comment by="([^"]*)">/g)].map((m) => m[1]);
  if (/reply to the last comment/.test(prompt)) return { text: `Thanks ${comments.at(-1)}, I'll check and come back to you today.` };
  if (/status update/.test(prompt)) return { text: `**Status:** ${status}\n**Next:** agree the open points, then start testing.` };
  if (/Summarise the comments/.test(prompt)) return { text: `${comments.length} comments from ${[...new Set(comments)].join(', ')}. The scope is still open.` };
  return { text: `As a user, I want ${title.toLowerCase()}.\n\n**Requirements**\n\n- Show the new messages\n- Keep the old column` };
}

// Drafts for the project plan (apps/api/src/plan/draft.ts): work, pages and tests, each with an answer Trace must
// correct: a score out of range, an epic that doesn't exist and a test with no result.
function planAnswer(request, system) {
  const prompt = request.messages.map((m) => (typeof m.content === 'string' ? m.content : '')).join('\n');
  const section = (name) => new RegExp(`<${name}>\\n([\\s\\S]*?)\\n</${name}>`).exec(prompt)?.[1] ?? '';
  const epic = /- ([A-Z][A-Z0-9]*-\d+) /.exec(section('epics'))?.[1] ?? '';
  const story = /- ([A-Z][A-Z0-9]*-\d+) /.exec(section('stories'))?.[1] ?? '';
  const risks = [...section('registers').matchAll(/- (R-\d+) \(risk, open\)/g)].map((m) => m[1]);
  if (system.includes('Your part now is the documents')) {
    return {
      pages: [...section('pages_to_write').matchAll(/^- (\w+): ([^.]+)\./gm)].map(([, kind, title]) => ({
        kind, why: 'The project has none yet.',
        markdown: `## Why we are doing this\nA third of shoppers leave at the payment step.\n\n## What it delivers\n- ${epic}\n\n## Who decides\n_Who approves the ${title.toLowerCase()}?_`,
      })),
      questions: ['Who is the sponsor?'],
    };
  }
  if (system.includes('Your part now is the tests')) {
    return {
      cases: [
        {
          title: 'A payment that times out is charged once', preconditions: 'A cart with one item and a test card', priority: 'high', risk: risks[0] ?? '', item: story,
          why: 'A double charge is the most expensive way this can fail.',
          steps: [
            { action: 'Pay while the bank answers after 40 seconds', expected: 'The page says the payment is still being checked' },
            { action: 'Press Pay again', expected: 'No second charge appears at the bank' },
          ],
        },
        {
          title: 'Checkout offers another way to pay when the card provider is down', preconditions: 'The card provider is switched off', priority: 'medium', risk: risks[1] ?? risks[0] ?? '', item: story,
          why: 'The provider is outside the team, so it will be down one day.',
          steps: [{ action: 'Open checkout and pay by card', expected: 'A message offers to try again or pay another way, and the cart is kept' }],
        },
        { title: 'It works', preconditions: '', priority: 'low', risk: 'R-999', item: '', why: '', steps: [{ action: 'Look', expected: '' }] },
      ],
      questions: [],
    };
  }
  return {
    risks: [
      { title: 'The bank approves the 3-D Secure test cards too late', description: 'Testing cannot finish without them, so the release would move.', type: 'threat', probability: 4, impact: 9, strategy: 'reduce', response: 'Ask for the cards now and test against the simulator until they arrive.', trigger: 'No answer from the bank a week before the code is ready', why: 'A story depends on the bank, and nothing says the cards have come.' },
      { title: 'Shoppers save cards faster than planned', description: 'More saved cards make later purchases quicker.', type: 'opportunity', probability: 3, impact: 3, strategy: 'enhance', response: 'Offer to save the card on the confirmation page.', trigger: 'More than 20% save a card in the first week', why: 'Saved cards are already in the plan.' },
    ],
    stakeholders: [{ title: 'Customer support team', influence: 3, interest: 5, wanted: 'supportive', approach: 'Show them each new payment message before it ships.', frequency: 'Every sprint review', why: 'They answer when a payment fails.' }],
    assumptions: [{ title: 'The payment provider keeps its current fees until the release', type: 'assumption', ifWrong: 'The budget needs a change request.', why: 'The plan depends on one provider.' }],
    items: [
      { type: 'story', title: 'Tell shoppers when a payment is still being checked', description: 'As a shopper, I want to know my payment is being checked, so that I don\'t pay twice.', criteria: ['A slow payment shows a waiting message within 5 seconds', 'The Pay button is off while a payment is being checked'], parent: epic, why: 'No story covers a slow bank.' },
      { type: 'task', title: 'Alert the team when card payments fail', description: 'Post in the team channel when more than 5% fail in 10 minutes.', criteria: [], parent: 'NOPE-999', why: 'Nobody would notice an outage today.' },
    ],
    questions: ['How many double charges did support see last month?'],
  };
}

createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const send = (status, json) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(json));
    };
    if (req.method !== 'POST' || !req.url.startsWith('/v1/messages')) {
      return send(404, { type: 'error', error: { type: 'not_found_error', message: 'not found' } });
    }
    // Current SDKs send the key as a bearer token; older ones as x-api-key.
    const sent = req.headers['x-api-key'] ?? req.headers.authorization?.replace(/^Bearer /, '');
    if (sent !== expectedKey) {
      return send(401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } });
    }
    const request = JSON.parse(body);
    const system = typeof request.system === 'string' ? request.system : JSON.stringify(request.system ?? '');
    const output = system.includes('You help a team manage their project inside Trace')
      ? planAnswer(request, system)
      : system.includes('You summarise a software release')
      ? { text: `The release has ${/<progress total="(\d+)"/.exec(JSON.stringify(request.messages).replace(/\\"/g, '"'))?.[1]} work items.` }
      : system.includes('You help people write on one ticket')
      ? assistAnswer(request)
      : system.includes("turn one ticket's requirements into a reviewed test design")
      ? designAnswer(request)
      : system.includes('You match git commits to work items')
      ? matchAnswer(request)
      : system.includes('commits and pull requests linked to one work item')
      ? codeAnswer(request)
      : system.includes('browser test runner understands')
      ? rewriteAnswer(request)
      : system.includes('tests of the journeys that matter most')
      ? journeys
      : system.includes('triaging failed tests')
      ? triageAnswer(request)
      : system.includes('go or no-go briefs')
        ? briefAnswer(request)
        : answer;
    send(200, {
      id: 'msg_fake',
      type: 'message',
      role: 'assistant',
      model: request.model,
      content: [{ type: 'text', text: JSON.stringify(output) }],
      stop_reason: 'end_turn',
      stop_sequence: null,
      usage: { input_tokens: 10, output_tokens: 10 },
    });
  });
}).listen(port, () => console.log(`fake Anthropic API on :${port}`));
