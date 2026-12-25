/**
 * Plain-English test steps, read into browser actions. A step's action is something to do
 * ("Click "Sign in"") and its expected result is something to check ("See "Welcome back"").
 * Anything in quotes names what's on the page the way a person would: a button's text, a
 * field's label or placeholder. Nothing here needs AI; steps it can't read go to the team's
 * model, when one is set up, to be rewritten into these forms (see browser.service.ts).
 */
export type BrowserAction =
  | { do: 'goto'; url: string }
  | { do: 'click'; target: string }
  | { do: 'fill'; target: string; value: string }
  | { do: 'select'; target: string; value: string }
  | { do: 'check'; target: string }
  | { do: 'uncheck'; target: string }
  | { do: 'press'; key: string }
  | { do: 'wait'; ms: number }
  | { do: 'see'; text: string }
  | { do: 'notSee'; text: string }
  | { do: 'url'; contains: string }
  | { do: 'title'; contains: string };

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

/** Things to do. Order matters: "press Enter" is a key, "press "Save"" a click. */
const DO: Rule[] = [
  { re: re(`(?:go to|open|visit|navigate to|load)\\s+${THE}(?:page\\s+)?(?:${Q}|(\\S+))`), make: (m) => ({ do: 'goto', url: q(m, 1) ?? m[5] }) },
  { re: re(`(?:press|hit)\\s+${THE}(enter|return|tab|escape|esc|space|backspace)(?:\\s+key)?`), make: (m) => ({ do: 'press', key: KEYS[m[1].toLowerCase()] }) },
  { re: re(`(?:click|tap|press|hit)\\s+(?:on\\s+)?${THE}${Q}(?:\\s+(?:button|link|tab|item|menu item|icon|option))?`), make: (m) => ({ do: 'click', target: q(m, 1) }) },
  { re: re(`(?:type|enter|input)\\s+${Q}\\s+(?:in|into|in the|into the)\\s+${THE}${Q}(?:\\s+(?:field|box|input))?`), make: (m) => ({ do: 'fill', target: q(m, 5), value: q(m, 1) }) },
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

const WHO = '(?:(?:the page|the screen|you|i|it|user|the user)\\s+)?';

/** Things to check. They work as actions too ("See "Cart (1)"" as a step). */
const CHECK: Rule[] = [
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
    const rest = text.slice(i);
    const sep = /^(?:;|\n|,?\s+then\s+|\.\s+(?=\S)|,\s+and\s+|\s+and then\s+)/i.exec(rest);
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

function readOne(sentence: string, rules: Rule[][]): BrowserAction | null {
  const s = sentence.replace(/\s+/g, ' ').replace(/^(?:and|then|now|finally|first)\s+/i, '');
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
  return read(text, [DO, CHECK]);
}

/** An expected result: checks only. */
export function readExpected(text: string): Reading {
  return read(text, [CHECK]);
}

function read(text: string, rules: Rule[][]): Reading {
  const parts = sentences(text);
  if (!parts.length) return { ok: true, actions: [] };
  const actions: BrowserAction[] = [];
  for (const p of parts) {
    const a = readOne(p, rules);
    if (!a) return { ok: false, reason: `can't read "${p}"` };
    actions.push(a);
  }
  return { ok: true, actions };
}

export interface CaseStep {
  action: string;
  expected?: string;
}

/** A case's steps as a plan; `problems` names each step (from 1) that can't be read. */
export interface Plan {
  steps: { index: number; action: string; expected: string; actions: BrowserAction[]; rewritten?: { action: string; expected: string } }[];
  problems: { index: number; action: string; expected: string; reason: string }[];
}

export function planCase(steps: CaseStep[]): Plan {
  const plan: Plan = { steps: [], problems: [] };
  steps.forEach((s, i) => {
    const action = (s.action ?? '').trim();
    const expected = (s.expected ?? '').trim();
    const a = readAction(action);
    const e = readExpected(expected);
    if (a.ok && e.ok) plan.steps.push({ index: i + 1, action, expected, actions: [...a.actions, ...e.actions] });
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
  'Press Enter (or Tab, Escape)',
  'Wait 2 seconds / Wait for "Order placed"',
  'See "Welcome back" / Not see "Error"',
  'URL contains "/orders"',
  'Title contains "Checkout"',
];
