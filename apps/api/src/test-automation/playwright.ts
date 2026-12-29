import type { BrowserAction, Plan } from '../browser/steps.js';

/** The same tests as a Playwright file, for a team that wants to keep them in its code. */

const VARIABLE = /\{\{\s*([\w.-]+)\s*\}\}/g;
const one = (s: string) => JSON.stringify(s).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

/** A string in code; one with variables reads them from `v`. */
function str(s: string): string {
  if (!s.match(VARIABLE)) return one(s);
  let last = 0;
  const parts: string[] = [];
  for (const m of s.matchAll(VARIABLE)) {
    if (m.index > last) parts.push(one(s.slice(last, m.index)));
    parts.push(`v[${one(m[1])}]`);
    last = m.index + m[0].length;
  }
  if (last < s.length) parts.push(one(s.slice(last)));
  return parts.length === 1 ? `String(${parts[0]})` : parts.join(' + ');
}

const button = (a: { target: string; within?: string }) =>
  a.within === undefined ? `(await clickable(page, ${str(a.target)}))` : `nearClickable(page, ${str(a.target)}, ${str(a.within)})`;
const box = (a: { target: string; within?: string }) =>
  a.within === undefined ? `field(page, ${str(a.target)})` : `nearField(page, ${str(a.target)}, ${str(a.within)})`;

const inPage = (a: BrowserAction): string => {
  switch (a.do) {
    case 'goto': return `await page.goto(${str(a.url)});`;
    case 'click': return `await ${button(a)}.click();`;
    case 'doubleClick': return `await ${button(a)}.dblclick();`;
    case 'rightClick': return `await ${button(a)}.click({ button: 'right' });`;
    case 'hover': return `await ${button(a)}.hover();`;
    case 'upload': return `await upload(page, ${str(a.target)}, ${str(a.file)});`;
    case 'scroll': return a.target === undefined ? `await page.keyboard.press('End');` : `await page.getByText(${str(a.target)}).first().scrollIntoViewIfNeeded();`;
    case 'popup': return `page.once('dialog', (d) => d.${a.accept ? `accept(${a.answer === undefined ? '' : str(a.answer)})` : 'dismiss()'});`;
    case 'screen': return `await page.setViewportSize({ width: ${a.width}, height: ${a.height} });`;
    case 'fill': return `await ${box(a)}.fill(${str(a.value)});`;
    case 'select': return `await ${box(a)}.selectOption(${str(a.value)});`;
    case 'check': return `await ${box(a)}.check();`;
    case 'uncheck': return `await ${box(a)}.uncheck();`;
    case 'press': return `await page.keyboard.press(${one(a.key)});`;
    case 'wait': return `await page.waitForTimeout(${a.ms});`;
    case 'see': return a.within !== undefined ? `await expect(nearClickable(page, ${str(a.text)}, ${str(a.within)})).toBeVisible();` : `await expect(page.getByText(${str(a.text)}).filter({ visible: true }).first()).toBeVisible();`;
    case 'notSee': return `await expect(page.getByText(${str(a.text)}).filter({ visible: true })).toHaveCount(0);`;
    case 'url': return `await expect.poll(() => page.url()).toContain(${str(a.contains)});`;
    case 'title': return `await expect.poll(() => page.title()).toContain(${str(a.contains)});`;
    case 'looks': {
      const file = a.name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'page';
      const mask = (a.ignore ?? []).map((x) => `page.getByLabel(${str(x)}).or(page.getByText(${str(x)}))`);
      const options = [...(a.full ? ['fullPage: true'] : []), ...(mask.length ? [`mask: [${mask.join(', ')}]`] : [])];
      return `await expect(page).toHaveScreenshot(${one(`${file}.png`)}${options.length ? `, { ${options.join(', ')} }` : ''});`;
    }
    case 'header': return `headers[${str(a.name)}] = ${str(a.value)};`;
    case 'request':
      return `answer = await send(page, ${one(a.method)}, ${str(a.url)}, headers${a.body ? `, ${body(a.body)}` : ''});`;
    case 'status': return `expect(answer.status, answer.text).toBe(${a.is});`;
    case 'json':
      return a.is !== undefined
        ? `expect(text(at(answer.json, ${str(a.path)}))).toBe(${str(a.is)});`
        : a.contains !== undefined
          ? `expect(text(at(answer.json, ${str(a.path)}))).toContain(${str(a.contains)});`
          : `expect(at(answer.json, ${str(a.path)})).toBeDefined();`;
    case 'body': return `expect(answer.text).toContain(${str(a.contains)});`;
    case 'notBody': return `expect(answer.text).not.toContain(${str(a.contains)});`;
    case 'faster': return `expect(answer.ms).toBeLessThanOrEqual(${a.ms});`;
    case 'save': return `v[${one(a.as)}] = text(at(answer.json, ${str(a.path)}));`;
  }
};

/** A JSON body as code, with its variables as values rather than text. */
function body(json: string): string {
  // A bare variable becomes a marked string first, so the body can be read as JSON.
  const strings = json.split(/("(?:[^"\\]|\\.)*")/);
  const readable = strings.map((s, i) => (i % 2 ? s : s.replace(VARIABLE, (_, n: string) => `"\\u0000${n}"`))).join('');
  const write = (x: unknown): string => {
    if (typeof x === 'string') return x.startsWith('\u0000') ? `value(v[${one(x.slice(1))}])` : str(x);
    if (Array.isArray(x)) return `[${x.map(write).join(', ')}]`;
    if (x && typeof x === 'object') return `{ ${Object.entries(x).map(([k, y]) => `${one(k)}: ${write(y)}`).join(', ')} }`;
    return JSON.stringify(x);
  };
  return write(JSON.parse(readable));
}

const API_HELPERS = `
type Answer = { status: number; ms: number; text: string; json: unknown };
async function send(page: Page, method: string, url: string, headers: Record<string, string>, data?: unknown): Promise<Answer> {
  const started = Date.now();
  const res = await page.context().request.fetch(url, { method, headers, data });
  const body = await res.text();
  let json: unknown;
  try { json = JSON.parse(body); } catch { json = undefined; }
  return { status: res.status(), ms: Date.now() - started, text: body, json };
}
const at = (json: any, path: string) => path.replace(/\\[(\\d+)\\]/g, '.$1').split('.').filter(Boolean).reduce((x, k) => x?.[k], json);
const text = (x: unknown) => (typeof x === 'string' ? x : JSON.stringify(x));
const value = (s: string) => (/^(true|false|null|-?\\d+(\\.\\d+)?)$/.test(s) ? JSON.parse(s) : s);
`;

/** What a test's lines need to have at hand. */
const declared = (uses: string) => [
  ...(/\{\{|"do":"save"/.test(uses) ? ['  const v = variables();'] : []),
  ...(/"do":"(?:request|header)"/.test(uses) ? ['  const headers: Record<string, string> = {};'] : []),
  ...(/"do":"request"/.test(uses) ? ['  let answer!: Answer;'] : []),
];

const NEAR_HELPER = `// The part of the page around some words: their row, card or section.
const near = (page: Page, words: string) => page.locator('tr, li, article, section, fieldset, dialog, form, div').filter({ hasText: words, visible: true });
const nearClickable = (page: Page, name: string, words: string) => {
  const inside = page.getByRole('button', { name }).or(page.getByRole('link', { name })).or(page.getByText(name));
  return near(page, words).filter({ has: inside }).last().locator(inside).first();
};
const nearField = (page: Page, name: string, words: string) => {
  const inside = page.getByLabel(name).or(page.getByPlaceholder(name));
  return near(page, words).filter({ has: inside }).last().locator(inside).first();
};`;

const FILE_HELPER = `// Put the files the tests upload in a folder named "files" next to this one.
async function upload(page: Page, name: string, file: string) {
  const input = page.getByLabel(name).and(page.locator('input[type=file]')).first();
  if (await input.count()) return input.setInputFiles(\`files/\${file}\`);
  const chooser = page.waitForEvent('filechooser');
  await (await clickable(page, name)).click();
  await (await chooser).setFiles(\`files/\${file}\`);
}`;

const comment = (s: string) => s.replace(/\s+/g, ' ').trim();

export function toPlaywright(suite: string, baseUrl: string | null, cases: { ref: string; title: string; plan: Plan; blocked: string | null }[], variables: string[], signIn?: { ref: string; plan: Plan; blocked: string | null }): string {
  const first = signIn && !signIn.blocked ? signIn : undefined;
  const ready = [...cases.filter((c) => !c.blocked), ...(first ? [first] : [])];
  const api = ready.some((c) => c.plan.steps.some((s) => s.actions.some((a) => a.do === 'request')));
  const env = (n: string) => `TEST_${n.replace(/[^A-Za-z0-9]/g, '_').toUpperCase()}`;
  const lines: string[] = [
    `// ${comment(suite)}, written by Trace. Change the test cases there, or keep this file as your own.`,
    `import { expect, test, type Page } from '@playwright/test';`, '',
    `test.use({ baseURL: process.env.BASE_URL${baseUrl ? ` ?? ${one(baseUrl)}` : ''} });`, '',
    '// Buttons, links and fields by the name a person sees.',
    `async function clickable(page: Page, name: string) {`,
    `  const role = (r: 'button' | 'link' | 'tab' | 'menuitem') => page.getByRole(r, { name });`,
    `  const control = role('button').or(role('link')).or(role('tab')).or(role('menuitem')).filter({ visible: true }).first();`,
    `  const words = page.getByText(name).filter({ visible: true }).first();`,
    `  await control.or(words).first().waitFor();`,
    `  return (await control.count()) ? control : words;`,
    `}`,
    `const field = (page: Page, name: string) => page.getByLabel(name).or(page.getByPlaceholder(name)).filter({ visible: true }).first();`,
    ...(api ? [API_HELPERS.trimEnd()] : []), '',
    `const variables = (): Record<string, string> => ({ random: Math.random().toString(16).slice(2, 10)${variables.map((n) => `, ${one(n)}: process.env.${env(n)} ?? ''`).join('')} });`,
  ];
  const alike = ready.some((c) => c.plan.steps.some((s) => s.actions.some((a) => 'within' in a)));
  const uploads = ready.some((c) => c.plan.steps.some((s) => s.actions.some((a) => a.do === 'upload')));
  if (alike) lines.push(...NEAR_HELPER.split('\n'));
  if (uploads) lines.push(...FILE_HELPER.split('\n'));
  if (first) {
    const uses = JSON.stringify(first.plan.steps.map((s) => s.actions));
    lines.push('', `// ${comment(first.ref)} signs in before each other test. In Trace this happens once for the whole suite.`, 'async function signIn(page: Page) {');
    lines.push(...declared(uses));
    for (const s of first.plan.steps) lines.push(`  // ${s.index}. ${comment(s.action || s.expected)}`, ...s.actions.map((a) => `  ${inPage(a)}`));
    lines.push('}');
  }
  for (const c of cases) {
    lines.push('');
    if (c.blocked) {
      lines.push(`test.fixme(${one(`${c.ref} ${c.title}`)}, () => {`, `  // Trace can't follow ${comment(c.blocked)}`, '});');
      continue;
    }
    const uses = JSON.stringify(c.plan.steps.map((s) => s.actions));
    lines.push(`test(${one(`${c.ref} ${c.title}`)}, async ({ page }) => {`);
    lines.push(...declared(uses));
    if (first && first.ref !== c.ref) lines.push('  await signIn(page);');
    const write = (steps: Plan['steps'], pad: string) => {
      for (const s of steps) {
        lines.push(`${pad}// ${s.index}. ${comment(s.action || s.expected)}`);
        for (const a of s.actions) lines.push(`${pad}${inPage(a)}`);
      }
    };
    const cleanup = c.plan.steps.filter((s) => s.always);
    if (cleanup.length) {
      lines.push('  try {');
      write(c.plan.steps.filter((s) => !s.always), '    ');
      lines.push('  } finally {');
      write(cleanup, '    ');
      lines.push('  }');
    } else write(c.plan.steps, '  ');
    lines.push('});');
  }
  return `${lines.join('\n')}\n`;
}
