import { Fragment } from 'react';
import type { Api, CodePlan, PlanPage, PlanTest } from '../api';
import { tr } from '../i18n';
import { Icon } from '../icons';
import { Picture } from '../TestMap';

export const s = (n: number) => (n === 1 ? '' : 's');

/** `src/app/cart/page.tsx:12` is `cart/page.tsx:12`: enough to know it, as many files are called page or index. */
export function shortPlace(at: string): string {
  const parts = at.split('/');
  return parts.slice(/^(?:\+?page|index|layout|route)\b/.test(parts.at(-1)!) ? -2 : -1).join('/');
}

/** Whether an address, or another route, is a page of this route. */
export function fits(route: string, path: string): boolean {
  const [a, b] = [route, path.split('?')[0]].map((r) => r.replace(/\/$/, '').split('/'));
  return a.length === b.length && a.every((x, i) => x.startsWith(':') || b[i].startsWith(':') || x === b[i]);
}

/** How it went last, in one word. What waits in a run is not a result yet. */
export type Outcome = 'passed' | 'failed' | 'blocked' | 'waiting' | 'new';
export const lastOf = (t: PlanTest): Outcome => {
  const l = t.last[0]?.status;
  return !l ? 'new' : l === 'untested' ? 'waiting' : l === 'passed' || l === 'failed' ? l : 'blocked';
};
export const OUTCOME: Record<Outcome, string> = { passed: tr('Passed'), failed: tr('Failed'), blocked: tr('Blocked'), waiting: tr('Running'), new: tr('Not run yet') };
const SIGN: Record<Outcome, string> = { passed: 'check', failed: 'close', blocked: 'minus', waiting: 'clock', new: '' };
export const Mark = ({ t }: { t: PlanTest }) => {
  const o = lastOf(t);
  return <i className={`cp-mark ${o}`} role="img" aria-label={OUTCOME[o]} title={OUTCOME[o]}>{SIGN[o] && <Icon name={SIGN[o] as 'check'} />}</i>;
};

/** Tests that count: in the plan, and still called for by the code. */
export const counted = (plan: CodePlan) => plan.tests.filter((t) => !t.leftOut && !t.gone);
export const pageOf = (plan: CodePlan, route: string) => plan.map?.pages.find((p) => p.route === route) ?? plan.map?.pages.find((p) => fits(p.route, route));

/** A page as it looked in the last run, or drawn from what the code says is on it. */
export function PageFace({ api, plan, page }: { api: Api; plan: CodePlan; page: PlanPage }) {
  const seen = plan.pictures.find((p) => p.path === page.route) ?? plan.pictures.find((p) => fits(page.route, p.path));
  if (seen) return <span className="cp-face"><Picture load={api.pagePicture} id={seen.id} alt="" /></span>;
  const acts = page.acts.filter((a) => !a.shared);
  return (
    <span className="cp-face drawn" aria-hidden="true">
      <b>{page.headings[0] ?? page.name}</b>
      {page.fields.slice(0, 3).map((f) => <i key={f.at + f.name}>{f.name}</i>)}
      {!page.fields.length && <><u /><u /></>}
      {acts.length > 0 && <span>{acts.slice(0, 2).map((a) => <em key={a.at + a.name}>{a.name}</em>)}</span>}
    </span>
  );
}

/** What the code says a page has, and the tests that look at it. */
export function facts(plan: CodePlan, page: PlanPage) {
  const tests = counted(plan);
  const by = (looks: (t: PlanTest) => boolean) => tests.filter(looks).map((t) => t.id);
  const rules = page.fields.flatMap((f) => f.rules.map((r) => ({
    what: f.name, at: r.at,
    says: r.says ?? (r.value === '' ? tr('Must be filled in') : tr(`Refuses ${r.value.length > 24 ? 'long text' : r.value}`)),
    // A rule without words of its own is known by the line of its field, which other rules can share.
    tests: by((t) => t.steps.some((x) => x.kind === 'check' && x.at === r.at && (!r.says || x.text.includes(r.says))) && (!!r.says || t.title.includes(f.name))),
  })));
  const acts = page.acts.filter((a) => !a.shared).map((a) => ({
    what: a.name, at: a.at, says: a.says[0] ?? (a.goes ? tr(`Leads to ${a.goes}`) : ''), tests: by((t) => t.steps.some((x) => x.kind === 'do' && x.at === a.at)),
  }));
  return { rules, acts };
}

/** The pages a test goes over, in order. */
export function Way({ api, plan, t }: { api: Api; plan: CodePlan; t: PlanTest }) {
  const pages = t.pages.map((r) => pageOf(plan, r)).filter((p) => !!p);
  if (!pages.length) return null;
  return (
    <div className="cp-way" role="list" aria-label={tr('Pages it goes over')}>
      {pages.map((p, i) => (
        <Fragment key={p.route}>
          {i > 0 && <Icon name="arrow" />}
          <div role="listitem">
            <PageFace api={api} plan={plan} page={p} />
            <b>{p.name}</b>
            <span className="meta mono" title={p.file}>{shortPlace(p.file)}</span>
          </div>
        </Fragment>
      ))}
    </div>
  );
}
