/**
 * Plain-English test steps, read into browser actions. A step's action is something to do
 * ("Click "Sign in"") and its expected result is something to check ("See "Welcome back"").
 * Anything in quotes names what's on the page the way a person would: a button's text, a
 * field's label or placeholder. Nothing here needs AI; steps it can't read go to the team's
 * model, when one is set up, to be rewritten into these forms (see browser.service.ts).
 */
export type BrowserAction =
  | { do: 'goto'; url: string }
  | { do: 'click'; target: string; within?: string }
  | { do: 'doubleClick'; target: string; within?: string }
  | { do: 'rightClick'; target: string; within?: string }
  | { do: 'hover'; target: string; within?: string }
  | { do: 'fill'; target: string; value: string; within?: string }
  | { do: 'select'; target: string; value: string; within?: string }
  | { do: 'check'; target: string; within?: string }
  | { do: 'uncheck'; target: string; within?: string }
  | { do: 'upload'; target: string; file: string; content?: string }
  | { do: 'scroll'; target?: string }
  | { do: 'popup'; accept: boolean; answer?: string }
  | { do: 'screen'; width: number; height: number }
  | { do: 'press'; key: string }
  | { do: 'wait'; ms: number }
  | { do: 'see'; text: string; within?: string }
  | { do: 'notSee'; text: string }
  | { do: 'url'; contains: string }
  | { do: 'title'; contains: string }
  | { do: 'looks'; name: string; full?: true; ignore?: string[] }
  | ApiAction;

/** Calls to the app's API, and checks on what the last one answered. */
export type ApiAction =
  | { do: 'request'; method: string; url: string; body?: string }
  | { do: 'header'; name: string; value: string }
  | { do: 'status'; is: number }
  | { do: 'json'; path: string; is?: string; contains?: string }
  | { do: 'body'; contains: string }
  | { do: 'notBody'; contains: string }
  | { do: 'faster'; ms: number }
  | { do: 'save'; path: string; as: string };

/** One sentence, read: the actions it means, or why it can't be read. */
export type Reading = { ok: true; actions: BrowserAction[] } | { ok: false; reason: string };

const Q = `(?:"([^"]+)"|'([^']+)'|“([^”]+)”|‘([^’]+)’)`;
const q = (m: RegExpExecArray, from: number) => m[from] ?? m[from + 1] ?? m[from + 2] ?? m[from + 3];

const KEYS: Record<string, string> = { enter: 'Enter', return: 'Enter', tab: 'Tab', escape: 'Escape', esc: 'Escape', space: 'Space', backspace: 'Backspace' };

interface Rule {
  re: RegExp;
  make: (m: RegExpExecArray) => BrowserAction;
}

const re = (s: string) => new RegExp(`^${s}$`, 'i');
const THE = '(?:the\\s+)?';
const CONTROL = '(?:\\s+(?:button|link|tab|item|menu item|icon|option|field|box|input|image|text))?';

/** Window sizes by the kind of device they stand for. */
export const SCREENS: Record<string, [width: number, height: number]> = { phone: [390, 844], mobile: [390, 844], tablet: [820, 1180], desktop: [1280, 800], laptop: [1280, 800], computer: [1280, 800] };
const between = (n: string, least: number, most: number) => Math.min(Math.max(Number(n), least), most);
const POPUP = '(?:the\\s+)?(?:next\\s+)?(?:pop-?\\s?up|dialog|alert|confirmation|prompt)';

/** Things to do. Order matters: "press Enter" is a key, "press "Save"" a click. */
const DO: Rule[] = [
  { re: re(`(?:go to|open|visit|navigate to|load)\\s+${THE}(?:page\\s+)?(?:${Q}|(\\S+))`), make: (m) => ({ do: 'goto', url: q(m, 1) ?? m[5] }) },
  { re: re(`(?:press|hit)\\s+${THE}(enter|return|tab|escape|esc|space|backspace)(?:\\s+key)?`), make: (m) => ({ do: 'press', key: KEYS[m[1].toLowerCase()] }) },
  { re: re(`double[-\\s]?click\\s+(?:on\\s+)?${THE}${Q}${CONTROL}`), make: (m) => ({ do: 'doubleClick', target: q(m, 1) }) },
  { re: re(`right[-\\s]?click\\s+(?:on\\s+)?${THE}${Q}${CONTROL}`), make: (m) => ({ do: 'rightClick', target: q(m, 1) }) },
  { re: re(`(?:hover|point|move the mouse)\\s+(?:over|on|at|to)\\s+${THE}${Q}${CONTROL}`), make: (m) => ({ do: 'hover', target: q(m, 1) }) },
  { re: re(`(?:upload|attach)\\s+(?:the\\s+file\\s+|an?\\s+file\\s+(?:called\\s+|named\\s+)?)?${Q}\\s+(?:to|into|in|with|using)\\s+${THE}${Q}${CONTROL}`), make: (m) => ({ do: 'upload', target: q(m, 5), file: q(m, 1) }) },
  { re: re(`scroll\\s+(?:down\\s+)?to\\s+(?:the\\s+)?(?:bottom|end)(?:\\s+of\\s+the\\s+page)?`), make: () => ({ do: 'scroll' }) },
  { re: re(`scroll\\s+(?:down\\s+|up\\s+)?to\\s+${THE}${Q}${CONTROL}`), make: (m) => ({ do: 'scroll', target: q(m, 1) }) },
  { re: re(`(accept|confirm|ok|dismiss|cancel)\\s+${POPUP}`), make: (m) => ({ do: 'popup', accept: !/^(?:dismiss|cancel)$/i.test(m[1]) }) },
  { re: re(`answer\\s+${POPUP}\\s+with\\s+${Q}`), make: (m) => ({ do: 'popup', accept: true, answer: q(m, 1) }) },
  { re: re(`(?:use|switch to|set)\\s+(?:an?\\s+|the\\s+)?(?:screen\\s+(?:size\\s+)?(?:to|of)\\s+(?:an?\\s+)?)?(phone|mobile|tablet|desktop|laptop|computer)(?:[-\\s]+(?:screen|size|view)){0,2}`), make: (m) => { const [width, height] = SCREENS[m[1].toLowerCase()]; return { do: 'screen', width, height }; } },
  { re: re(`(?:use|switch to|set)\\s+(?:an?\\s+|the\\s+)?screen\\s+(?:size\\s+)?(?:to\\s+|of\\s+)?(\\d{3,4})\\s*(?:x|×|by)\\s*(\\d{3,4})`), make: (m) => ({ do: 'screen', width: between(m[1], 240, 2560), height: between(m[2], 240, 1600) }) },
  { re: re(`(?:click|tap|press|hit)\\s+(?:on\\s+)?${THE}${Q}(?:\\s+(?:button|link|tab|item|menu item|icon|option))?`), make: (m) => ({ do: 'click', target: q(m, 1) }) },
  { re: re(`(?:type|enter|input)\\s+${Q}\\s+(?:in|into|in the|into the)\\s+${THE}${Q}(?:\\s+(?:field|box|input))?`), make: (m) => ({ do: 'fill', target: q(m, 5), value: q(m, 1) }) },
  { re: re(`(?:empty|erase)\\s+${THE}${Q}(?:\\s+(?:field|box|input))?`), make: (m) => ({ do: 'fill', target: q(m, 1), value: '' }) },
  { re: re(`(?:fill(?:\\s+in)?|set)\\s+${THE}${Q}(?:\\s+(?:field|box|input))?\\s+(?:with|to)\\s+${Q}`), make: (m) => ({ do: 'fill', target: q(m, 1), value: q(m, 5) }) },
  { re: re(`(?:select|choose|pick)\\s+${Q}\\s+(?:from|in)\\s+${THE}${Q}(?:\\s+(?:dropdown|list|menu|select))?`), make: (m) => ({ do: 'select', target: q(m, 5), value: q(m, 1) }) },
  { re: re(`(?:uncheck|untick|clear)\\s+${THE}${Q}(?:\\s+(?:box|checkbox))?`), make: (m) => ({ do: 'uncheck', target: q(m, 1) }) },
  { re: re(`(?:check|tick)\\s+${THE}${Q}(?:\\s+(?:box|checkbox))?`), make: (m) => ({ do: 'check', target: q(m, 1) }) },
  {
    re: re(`wait\\s+(?:for\\s+)?(\\d+(?:\\.\\d+)?)\\s*(ms|milliseconds?|s|secs?|seconds?)`),
    make: (m) => ({ do: 'wait', ms: Math.min(Math.round(Number(m[1]) * (/^m/i.test(m[2]) ? 1 : 1000)), 30_000) }),
  },
  { re: re(`wait\\s+(?:for|until)\\s+${THE}(?:text\\s+)?${Q}(?:\\s+(?:appears|shows|is shown|is visible))?`), make: (m) => ({ do: 'see', text: q(m, 1) }) },
];

/** Milliseconds in "500 ms" or "2 seconds". */
const span = (n: string, unit: string) => Math.round(Number(n) * (/^m/i.test(unit) ? 1 : 1000));
const UNIT = '(ms|milliseconds?|s|secs?|seconds?)';
const RESPONSE = '(?:the\\s+)?response';

/** Calls to the app's API. */
const API_DO: Rule[] = [
  {
    re: re(`(?:send|call|make)\\s+(?:an?\\s+)?(GET|POST|PUT|PATCH|DELETE|HEAD)\\s+(?:request\\s+)?(?:to\\s+)?(?:${Q}|(\\S+))(?:\\s+with\\s+(?:body\\s+|json\\s+)?([{[].*[}\\]]))?`),
    make: (m) => ({ do: 'request', method: m[1].toUpperCase(), url: q(m, 2) ?? m[6], ...(m[7] ? { body: m[7] } : {}) }),
  },
  { re: re(`(?:set|use|send)\\s+${THE}header\\s+${Q}\\s+(?:to|with|as)\\s+${Q}`), make: (m) => ({ do: 'header', name: q(m, 1), value: q(m, 5) }) },
  { re: re(`(?:save|store|keep)\\s+(?:${RESPONSE}\\s+)?${Q}\\s+(?:as|in|into)\\s+(?:["“']?(?:\\{\\{\\s*)?([A-Za-z_][\\w.-]*)(?:\\s*\\}\\})?["”']?)`), make: (m) => ({ do: 'save', path: q(m, 1), as: m[5] }) },
];
const API_CHECK: Rule[] = [
  { re: re(`(?:${RESPONSE}\\s+)?(?:the\\s+)?status\\s+(?:code\\s+)?(?:should\\s+be|is|equals)\\s+["']?(\\d{3})["']?`), make: (m) => ({ do: 'status', is: Number(m[1]) }) },
  { re: re(`${RESPONSE}\\s+${Q}\\s+(?:should\\s+be|is|equals)\\s+(?:${Q}|(true|false|null|-?\\d+(?:\\.\\d+)?))`), make: (m) => ({ do: 'json', path: q(m, 1), is: q(m, 5) ?? m[9] }) },
  { re: re(`${RESPONSE}\\s+${Q}\\s+contains\\s+${Q}`), make: (m) => ({ do: 'json', path: q(m, 1), contains: q(m, 5) }) },
  { re: re(`${RESPONSE}\\s+(?:has|includes)\\s+${Q}`), make: (m) => ({ do: 'json', path: q(m, 1) }) },
  { re: re(`${RESPONSE}\\s+(?:does\\s+not|doesn't)\\s+contain\\s+${Q}`), make: (m) => ({ do: 'notBody', contains: q(m, 1) }) },
  { re: re(`${RESPONSE}\\s+contains\\s+${Q}`), make: (m) => ({ do: 'body', contains: q(m, 1) }) },
  { re: re(`${RESPONSE}\\s+(?:takes|comes|arrives)\\s+(?:in\\s+)?(?:under|less\\s+than|within)\\s+(\\d+(?:\\.\\d+)?)\\s*${UNIT}`), make: (m) => ({ do: 'faster', ms: span(m[1], m[2]) }) },
];

const WHO = '(?:(?:the page|the screen|you|i|it|user|the user)\\s+)?';

const NAMES = Q.replace(/\((?!\?)/g, '(?:');
/** The page against the picture a person approved under a name, leaving out what changes every time. */
const LOOKS: Rule = {
  re: re(`${THE}(full\\s+|whole\\s+)?(?:page|screen)\\s+(?:should\\s+)?looks?\\s+(?:the\\s+same\\s+as|like|as\\s+in)\\s+${Q}(?:,?\\s+(?:ignoring|except(?:\\s+for)?)\\s+(${NAMES}(?:(?:\\s*,\\s*|\\s+and\\s+)${NAMES})*))?`),
  make: (m) => ({
    do: 'looks', name: q(m, 2), ...(m[1] ? { full: true as const } : {}),
    ...(m[6] ? { ignore: [...m[6].matchAll(new RegExp(Q, 'g'))].map((x) => x[1] ?? x[2] ?? x[3] ?? x[4]) } : {}),
  }),
};

/** Things to check. They work as actions too ("See "Cart (1)"" as a step). */
const CHECK: Rule[] = [
  LOOKS,
  { re: re(`${WHO}(?:should\\s+)?(?:not see|does not (?:see|show)|doesn't (?:see|show)|no longer (?:sees|shows)|never (?:sees|shows))\\s+${THE}(?:text\\s+)?${Q}`), make: (m) => ({ do: 'notSee', text: q(m, 1) }) },
  { re: re(`${THE}(?:text\\s+)?${Q}\\s+(?:is not|isn't)\\s+(?:shown|visible|displayed)`), make: (m) => ({ do: 'notSee', text: q(m, 1) }) },
  { re: re(`${WHO}(?:should\\s+)?(?:see|sees|show|shows|display|displays)\\s+${THE}(?:text\\s+|message\\s+)?${Q}`), make: (m) => ({ do: 'see', text: q(m, 1) }) },
  { re: re(`${THE}(?:text\\s+|message\\s+)?${Q}\\s+(?:is shown|is visible|appears|is displayed|shows)`), make: (m) => ({ do: 'see', text: q(m, 1) }) },
  { re: re(`${THE}(?:url|address)\\s+(?:should\\s+)?(?:contains?|includes?|ends with|is)\\s+(?:${Q}|(\\S+))`), make: (m) => ({ do: 'url', contains: q(m, 1) ?? m[5] }) },
  { re: re(`(?:you are |i am |the user is )?(?:taken|redirected|sent|moved)\\s+to\\s+(?:${Q}|(\\S+))`), make: (m) => ({ do: 'url', contains: q(m, 1) ?? m[5] }) },
  { re: re(`${THE}(?:page\\s+)?title\\s+(?:should\\s+)?(?:is|be|contains?|includes?)\\s+${Q}`), make: (m) => ({ do: 'title', contains: q(m, 1) }) },
];

/** Splits "A; B" and "A, then B" into sentences, leaving quoted text alone. */
export function sentences(text: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quote: string | null = null;
  // The JSON a request sends stays in one piece.
  let braces = 0;
  const closing: Record<string, string> = { '"': '"', "'": "'", '“': '”', '‘': '’' };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === closing[quote]) quote = null;
      cur += ch;
      continue;
    }
    // An apostrophe inside a word ("doesn't") is not a quote.
    if (ch in closing && !(ch === "'" && /\w/.test(text[i - 1] ?? '') && /\w/.test(text[i + 1] ?? ''))) {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === '{' || ch === '[') braces++;
    if ((ch === '}' || ch === ']') && braces) braces--;
    const rest = text.slice(i);
    const sep = braces ? null : /^(?:;|\n|,?\s+then\s+|\.\s+(?=\S)|,\s+and\s+|\s+and then\s+)/i.exec(rest);
    if (sep) {
      out.push(cur);
      cur = '';
      i += sep[0].length - 1;
      continue;
    }
    cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim().replace(/[.!]+$/, '').trim()).filter(Boolean);
}

const PART = '(?:row|item|card|line|section|dialog)';
/** "... in the row with "Latte"" and "... in the "Latte" row": which of several alike is meant. */
const WITHIN = [new RegExp(`^(.+?)\\s+(?:in|on|from|inside)\\s+(?:the\\s+)?${PART}\\s+(?:with|for|of|containing|called|named|that says)\\s+${Q}$`, 'i'), new RegExp(`^(.+?)\\s+(?:in|on|from|inside)\\s+(?:the\\s+)?${Q}\\s+${PART}$`, 'i')];
const PLACED = new Set<BrowserAction['do']>(['click', 'doubleClick', 'rightClick', 'hover', 'fill', 'select', 'check', 'uncheck', 'see']);

function readOne(sentence: string, rules: Rule[][]): BrowserAction | null {
  const s = sentence.replace(/\s+/g, ' ').replace(/^(?:and|then|now|finally|first)\s+/i, '');
  for (const w of WITHIN) {
    const m = w.exec(s);
    const a = m && readOne(m[1], rules);
    if (a && PLACED.has(a.do) && !('within' in a)) return { ...a, within: q(m, 2) } as BrowserAction;
  }
  for (const list of rules) {
    for (const r of list) {
      const m = r.re.exec(s);
      if (m) return r.make(m);
    }
  }
  return null;
}

/** An action line: things to do, or checks written as steps. */
export function readAction(text: string): Reading {
  return read(text, [API_DO, DO, API_CHECK, CHECK]);
}

/** An expected result: checks only. */
export function readExpected(text: string): Reading {
  return read(text, [API_CHECK, CHECK]);
}

/** Whether a body is JSON once its {{variables}} have values. */
const validJson = (body: string) => {
  try {
    JSON.parse(body.replace(VARIABLE, '0'));
    return true;
  } catch {
    return false;
  }
};

function read(text: string, rules: Rule[][]): Reading {
  const parts = sentences(text);
  if (!parts.length) return { ok: true, actions: [] };
  const actions: BrowserAction[] = [];
  for (const p of parts) {
    const a = readOne(p, rules);
    if (!a) return { ok: false, reason: `can't read "${p}"` };
    if (a.do === 'request' && a.body && !validJson(a.body)) return { ok: false, reason: `the body in "${p}" isn't valid JSON` };
    actions.push(a);
  }
  return { ok: true, actions };
}

export interface CaseStep {
  action: string;
  expected?: string;
  data?: string;
}

/** `{{name}}` in a step: a value from the environment, or one an earlier step saved. */
export const VARIABLE = /\{\{\s*([\w.-]+)\s*\}\}/g;

/** A value Trace makes for each case, so what a test creates has a name of its own. */
const BUILT_IN = ['random'];

/** The variables a plan needs from the environment: those no earlier step saves. */
export function variablesNeeded(steps: { actions: BrowserAction[] }[]): string[] {
  const known = new Set(BUILT_IN);
  const needed = new Set<string>();
  for (const a of steps.flatMap((s) => s.actions)) {
    for (const [, name] of JSON.stringify(a).matchAll(VARIABLE)) if (!known.has(name)) needed.add(name);
    if (a.do === 'save') known.add(a.as);
  }
  return [...needed];
}

const API_ACTIONS = new Set(['request', 'header', 'status', 'json', 'body', 'notBody', 'faster', 'save']);

const NEWEST = new Set<BrowserAction['do']>(['doubleClick', 'rightClick', 'hover', 'upload', 'scroll', 'popup', 'screen']);

/**
 * The oldest runner that can follow a plan. A runner from before API steps would skip what it doesn't know
 * and call the case passed, so it is never given one.
 */
export const runnerNeeded = (steps: { actions: BrowserAction[]; always?: boolean }[]): 1 | 2 | 3 | 4 =>
  steps.some((s) => s.actions.some((a) => NEWEST.has(a.do) || 'within' in a)) ? 4 : steps.some((s) => s.actions.some((a) => a.do === 'looks')) ? 3 : steps.some((s) => s.always || s.actions.some((a) => API_ACTIONS.has(a.do) || /\{\{/.test(JSON.stringify(a)))) ? 2 : 1;

const CLEANUP = /^(?:clean\s?up|always)\s*:\s*/i;

/** A case's steps as a plan; `problems` names each step (from 1) that can't be read. */
export interface Plan {
  steps: { index: number; action: string; expected: string; actions: BrowserAction[]; always?: true; rewritten?: { action: string; expected: string } }[];
  problems: { index: number; action: string; expected: string; reason: string }[];
}

export function planCase(steps: CaseStep[]): Plan {
  const plan: Plan = { steps: [], problems: [] };
  steps.forEach((s, i) => {
    const action = (s.action ?? '').trim();
    const expected = (s.expected ?? '').trim();
    const a = readAction(action.replace(CLEANUP, ''));
    const e = readExpected(expected);
    if (a.ok && e.ok) {
      const actions = [...a.actions, ...e.actions];
      // A body written in the step's Test data box belongs to its request.
      const data = s.data?.trim();
      const request = data && /^[{[]/.test(data) ? actions.find((x) => x.do === 'request') : undefined;
      if (request?.do === 'request' && !request.body) {
        if (!validJson(data!)) {
          plan.problems.push({ index: i + 1, action, expected, reason: "its test data isn't valid JSON" });
          return;
        }
        request.body = data;
      }
      // For a file, the box holds what is in it.
      const upload = data ? actions.find((x) => x.do === 'upload') : undefined;
      if (upload?.do === 'upload') upload.content = data;
      plan.steps.push({ index: i + 1, action, expected, actions, ...(CLEANUP.test(action) ? { always: true as const } : {}) });
    }
    else plan.problems.push({ index: i + 1, action, expected, reason: (a.ok ? null : a.reason) ?? (e as { reason: string }).reason });
  });
  return plan;
}

/** A goto's address against the run's base address; only http(s). */
export function resolveUrl(url: string, base: string): string {
  const u = new URL(url, base.endsWith('/') ? base : `${base}/`);
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error(`only http and https addresses can be opened, not ${u.protocol}`);
  return u.toString();
}

/** What the runner understands, for people and for the model that rewrites steps. */
export const PHRASES = [
  'Go to "/login" (or a full address)',
  'Click "Sign in" (a button, link or any text)',
  'Type "ann@example.com" into "Email" (a field by its label or placeholder)',
  'Fill "Email" with "ann@example.com"',
  'Select "Large" from "Size"',
  'Check "Remember me" / Uncheck "Remember me"',
  'Click "Delete" in the row with "Latte" (one of several alike: works for click, type, select, check, hover and see; also "card", "item" and "section")',
  'Double-click "Latte" / Right-click "Latte" / Hover over "Account"',
  'Upload "receipt.pdf" to "Attach a file" (the field or button that takes the file)',
  'Scroll to "Reviews" / Scroll to the bottom',
  'Accept the pop-up / Dismiss the pop-up / Answer the pop-up with "Ann" (written before the step that opens the browser\'s own pop-up)',
  'Use a phone screen (or tablet, desktop) / Use a screen of 1440 x 900',
  'Press Enter (or Tab, Escape)',
  'Wait 2 seconds / Wait for "Order placed"',
  'See "Welcome back" / Not see "Error"',
  'URL contains "/orders"',
  'Title contains "Checkout"',
  'Page looks like "Checkout" / Full page looks like "Checkout", ignoring "Total" and "Date" (compares it with the approved picture)',
  'Send POST /api/orders with {"sku": "A1"} (also GET, PUT, PATCH, DELETE)',
  'Set header "Authorization" to "Bearer {{token}}"',
  'Status is 201',
  'Response "data.id" is "42" / Response has "data.id" / Response contains "created"',
  'Response takes under 500 ms',
  'Save response "data.id" as "orderId" (then use {{orderId}} in later steps)',
];

/** Variables as a message names them: {{user}}, {{password}}. */
export const nameThem = (names: string[]) => names.map((n) => '{{' + n + '}}').join(', ');
