import { z } from 'zod';
import type { RequirementSource } from './requirements.js';

/**
 * What the project already knows about a story, for the model to weigh before it designs tests: the pages a
 * runner read in the code, the app as a runner walked through it, and the tests there are. Facts, never code.
 */

const COMMON = new Set(
  ('the and for are was has had can may not but its our out any all see get use who how why off via per about above after again also before being below between both cannot could does doing down during each every from further have having here into itself just more most must need only other over same shall should some such than that their them then there these they this those through under until used user users very want wants were what when where which while will with without would your page pages shows show able make makes given then story ticket').split(' '),
);

/** The words that say what a text is about, without endings that only make them plural. */
export function topics(text: string): Set<string> {
  const words = text.toLowerCase().match(/[\p{L}\p{M}\p{N}]{3,}/gu) ?? [];
  return new Set(words.filter((w) => !COMMON.has(w)).map((w) => (w.length > 3 ? w.replace(/(?<!s)s$/, '') : w)));
}

/** How many of the story's topics a text speaks of. */
export function about(story: Set<string>, text: string): number {
  const has = topics(text);
  let n = 0;
  for (const t of story) if (has.has(t)) n++;
  return n;
}

/** The ones that speak of the story most, best first. */
export function closest<T>(story: Set<string>, all: T[], textOf: (x: T) => string, most: number, least = 1): T[] {
  return all
    .map((x, i) => ({ x, i, n: about(story, textOf(x)) }))
    .filter((r) => r.n >= least)
    .sort((a, b) => b.n - a.n || a.i - b.i)
    .slice(0, most)
    .map((r) => r.x);
}

const strings = z.array(z.string()).catch([]);
/** The parts used here of a page in the code; see CodePageSchema in test-automation/code-map.ts. */
const CodePage = z.object({
  route: z.string(), name: z.string().catch(''), file: z.string().catch(''), headings: strings,
  fields: z.array(z.object({
    name: z.string(), type: z.string().catch(''), required: z.boolean().optional().catch(undefined),
    rules: z.array(z.object({ value: z.string(), says: z.string().optional(), at: z.string().catch('') })).catch([]),
  })).catch([]),
  acts: z.array(z.object({
    name: z.string(), asks: z.string().optional(), sends: z.string().optional(), goes: z.string().optional(), says: strings, fails: strings,
  })).catch([]),
});
const CodePages = z.object({ app: z.string().catch(''), pages: z.array(CodePage).catch([]) });

const quoted = (list: string[]) => list.map((s) => `"${s}"`).join(', ');

/** Takes turns between lists, so that one repository or app with much to say doesn't crowd out the others. */
export function inTurn<T>(lists: T[][], most: number): T[] {
  const out: T[] = [];
  for (let i = 0; out.length < most && lists.some((l) => i < l.length); i++) for (const l of lists) if (i < l.length && out.length < most) out.push(l[i]);
  return out;
}

/** What the code says about the pages a story is about. */
export function codeSource(map: unknown, project: string, story: Set<string>): RequirementSource[] {
  const read = CodePages.safeParse(map);
  if (!read.success) return [];
  const text = (p: z.infer<typeof CodePage>) =>
    [p.route, p.name, ...p.headings, ...p.fields.map((f) => f.name), ...p.acts.flatMap((a) => [a.name, ...a.says, ...a.fails])].join(' ');
  return closest(story, read.data.pages, text, 4).map((p) => ({
    kind: 'code' as const, label: `${p.route} in ${project}`, ref: p.file || undefined,
    text: [
      `Page ${p.route}${p.name ? ` (${p.name})` : ''}, from ${p.file}`,
      ...(p.headings.length ? [`Headings: ${quoted(p.headings)}`] : []),
      ...p.fields.map((f) => `Field "${f.name}"${f.type ? `, ${f.type}` : ''}${f.required ? ', required' : ''}${f.rules.map((r) => `; refuses "${r.value}"${r.says ? ` and says "${r.says}"` : ''}${r.at ? ` (${r.at})` : ''}`).join('')}`),
      ...p.acts.map((a) => `Button "${a.name}"${a.asks ? `; asks "${a.asks}" first` : ''}${a.sends ? `; sends ${a.sends}` : ''}${a.goes ? `; goes to ${a.goes}` : ''}${a.says.length ? `; then says ${quoted(a.says)}` : ''}${a.fails.length ? `; on failure says ${quoted(a.fails)}` : ''}`),
    ].join('\n'),
  }));
}

/** The commits and pull requests linked to a story, and the files they changed. */
export function changeSource(links: { kind: string; title: string; state: string; repo: string }[], files: string[]): RequirementSource[] {
  if (!links.length) return [];
  return [{
    kind: 'code', label: `Linked changes (${links.length})`,
    text: [...links.map((l) => `${l.kind === 'commit' ? 'Commit' : `Pull request, ${l.state}`} in ${l.repo}: ${l.title}`), ...(files.length ? ['Files changed:', ...files.map((f) => `- ${f}`)] : [])].join('\n'),
  }];
}

/** The parts used here of a page a runner saw; see PageSchema in test-automation/drafts.ts. */
const SeenPage = z.object({
  path: z.string(), title: z.string().catch(''), headings: strings, buttons: strings,
  links: z.array(z.object({ text: z.string(), path: z.string() })).catch([]),
  forms: z.array(z.object({ fields: z.array(z.object({ label: z.string().optional(), name: z.string().optional() }).passthrough()).catch([]), submit: z.string().nullable().catch(null) })).catch([]),
  from: z.string().optional().catch(undefined), by: z.string().optional().catch(undefined),
});

/** How the app flows today, on the pages a story is about, as a runner walked through them. */
export function flowSource(pages: unknown, app: string, story: Set<string>): { sources: RequirementSource[]; pages: number } {
  const read = z.array(SeenPage).safeParse(pages);
  if (!read.success) return { sources: [], pages: 0 };
  const near = closest(story, read.data, (p) => [p.path, p.title, ...p.headings, ...p.buttons, ...p.forms.map((f) => f.submit ?? '')].join(' '), 8);
  if (!near.length) return { sources: [], pages: 0 };
  const known = new Set(read.data.map((p) => p.path));
  const sources: RequirementSource[] = [{
    kind: 'flow', label: `${app}: ${near.length === 1 ? '1 page' : `${near.length} pages`}`,
    text: near.map((p) => [
      `Page ${p.path}${p.title ? ` (${p.title})` : ''}${p.from ? `, reached from ${p.from}${p.by ? ` by "${p.by}"` : ''}` : ''}`,
      ...(p.headings.length ? [`  Shows: ${quoted(p.headings.slice(0, 8))}`] : []),
      ...p.forms.map((f) => `  Form: ${quoted(f.fields.map((x) => x.label ?? x.name ?? '').filter(Boolean))}${f.submit ? `, sent with "${f.submit}"` : ''}`),
      ...(p.buttons.length ? [`  Buttons: ${quoted(p.buttons.slice(0, 15))}`] : []),
      ...p.links.filter((l) => known.has(l.path) && l.path !== p.path).slice(0, 10).map((l) => `  "${l.text}" leads to ${l.path}`),
    ].join('\n')).join('\n'),
  }];
  return { sources, pages: near.length };
}

export interface KnownTest { ref: string; title: string; feature: string; steps: { action?: string; expected?: string }[]; own: boolean; status: string | null; /** The ticket's criteria it is linked to, from 1. */ criteria: number[] }

/** The story's own tests, and the project's tests that are about the same things. */
export function testsNear<T extends KnownTest>(story: Set<string>, all: T[]): T[] {
  const own = all.filter((t) => t.own).slice(0, 40);
  return [...own, ...closest(story, all.filter((t) => !t.own), (t) => `${t.title} ${t.feature}`, 20, Math.min(2, story.size))];
}

export function testSource(tests: KnownTest[]): RequirementSource[] {
  if (!tests.length) return [];
  return [{
    kind: 'tests', label: tests.length === 1 ? '1 test case' : `${tests.length} test cases`,
    text: tests.map((t) => `${t.ref} ${t.title}${t.status ? ` [last: ${t.status}]` : ''}${t.own ? '' : ' (not linked to this ticket)'}\n${t.steps.slice(0, 8).map((s) => `  - ${(s.action ?? '').slice(0, 200)}${s.expected ? ` => ${s.expected.slice(0, 200)}` : ''}`).join('\n')}`).join('\n'),
  }];
}
