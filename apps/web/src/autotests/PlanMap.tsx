import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Api, CodePlan, PlanPage, PlanTest } from '../api';
import { tr } from '../i18n';
import { counted, facts, fits, lastOf, Mark, PageFace, pageOf, s, shortPlace } from './planParts';

interface Line { from: string; to: string; d: string; how: string }
const fileOf = (at: string) => at.replace(/:\d+$/, '');
/** The pages of tests, by route as the map has them. */
const pagesOf = (plan: CodePlan, t: PlanTest) => [...new Set(t.pages.map((r) => pageOf(plan, r)?.route).filter((r) => !!r))] as string[];

/** Which file makes which page, and which test goes there. Point at one thing to see everything it touches. */
export function PlanMap({ api, plan, onOpen }: { api: Api; plan: CodePlan; onOpen: (id: string) => void }) {
  const [hover, setHover] = useState('');
  const [held, setHeld] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const board = useRef<HTMLDivElement>(null);
  // A chosen page has the last column to itself: its tests, and what the code says it has.
  const page = held[0] === 'p' ? plan.map!.pages.find((p) => p.route === held.slice(2)) : undefined;
  const tests = useMemo(() => counted(plan), [plan]);
  const pages = plan.map!.pages;

  // Files that a page is made of, or that a test reads a rule or message from.
  const files = useMemo(() => {
    const asked = new Set(tests.flatMap((t) => t.steps.flatMap((x) => (x.at ? [fileOf(x.at)] : []))));
    const all = new Map<string, Set<string>>();
    for (const p of pages) for (const f of [p.file, ...p.files]) if (f === p.file || asked.has(f)) all.set(f, (all.get(f) ?? new Set()).add(p.route));
    return [...all].map(([file, routes]) => ({ file, routes: [...routes], asked: tests.filter((t) => t.steps.some((x) => x.at && fileOf(x.at) === file)).map((t) => t.id) }));
  }, [pages, tests]);
  const more = new Set(pages.flatMap((p) => p.files)).size - files.filter((f) => pages.some((p) => p.files.includes(f.file))).length;
  const links = useMemo(() => [
    ...files.flatMap((f) => f.routes.map((r) => ({ from: `f ${f.file}`, to: `p ${r}`, how: pages.find((p) => p.route === r)!.file === f.file ? 'own' : 'shared' }))),
    ...tests.flatMap((t) => pagesOf(plan, t).map((r) => ({ from: `p ${r}`, to: `t ${t.id}`, how: lastOf(t) }))),
  ], [files, tests, pages, plan]);

  useLayoutEffect(() => {
    const el = board.current!;
    const draw = () => {
      const zero = el.getBoundingClientRect();
      const at = new Map([...el.querySelectorAll<HTMLElement>('[data-node]')].map((n) => [n.dataset.node!, n.getBoundingClientRect()]));
      setLines(links.flatMap((l) => {
        const [a, b] = [at.get(l.from), at.get(l.to)];
        if (!a || !b) return [];
        const [x1, y1, x2, y2] = [a.right - zero.left, a.top + a.height / 2 - zero.top, b.left - zero.left, b.top + b.height / 2 - zero.top];
        const bend = (x2 - x1) / 2;
        return [{ ...l, d: `M${x1} ${y1}C${x1 + bend} ${y1} ${x2 - bend} ${y2} ${x2} ${y2}` }];
      }));
    };
    const seen = new ResizeObserver(draw);
    seen.observe(el);
    draw();
    return () => seen.disconnect();
  }, [links, page]);

  const point = hover || held;
  const lit = useMemo(() => {
    if (!point) return null;
    const on = new Set([point]);
    const kind = point[0];
    const id = point.slice(2);
    if (kind === 't') {
      const t = tests.find((x) => x.id === id);
      // Only the files it asks something of, not all that its pages are made of.
      for (const x of t?.steps ?? []) if (x.at) on.add(`f ${fileOf(x.at)}`);
      for (const r of t ? pagesOf(plan, t) : []) on.add(`p ${r}`);
    } else {
      const routes = kind === 'p' ? [id] : files.find((f) => f.file === id)?.routes ?? [];
      for (const r of routes) on.add(`p ${r}`);
      for (const t of tests) if (kind === 'p' ? pagesOf(plan, t).includes(id) : files.find((f) => f.file === id)?.asked.includes(t.id)) on.add(`t ${t.id}`);
      if (kind === 'p') for (const f of files) if (f.routes.includes(id)) on.add(`f ${f.file}`);
    }
    return on;
  }, [point, files, tests, plan]);
  const look = (node: string) => (!lit ? '' : lit.has(node) ? 'lit' : 'dim');
  const node = (id: string) => ({
    'data-node': id, onPointerEnter: () => setHover(id), onPointerLeave: () => setHover(''), onFocus: () => setHover(id), onBlur: () => setHover(''),
  });
  const listed = page ? tests.filter((t) => pagesOf(plan, t).includes(page.route)) : tests;
  const cases = [...new Set(listed.map((t) => t.useCase))];
  return (
    <section className="tile cp-map" aria-label={tr('Map of code, pages and tests')}>
      <div className="cp-board" ref={board}>
        <svg aria-hidden="true">
          {lines.map((l) => {
            const on = lit?.has(l.from) && lit.has(l.to);
            return <path key={`${l.from} ${l.to}`} d={l.d} className={`${l.how} ${lit ? (on ? 'lit' : 'dim') : ''}`} />;
          })}
        </svg>
        <div className="cp-column files">
          <h4>Code</h4>
          {files.map((f) => (
            <button key={f.file} {...node(`f ${f.file}`)} className={`cp-file ${look(`f ${f.file}`)}`} aria-pressed={held === `f ${f.file}`} title={f.file} onClick={() => setHeld(held === `f ${f.file}` ? '' : `f ${f.file}`)}>
              <span>{shortPlace(f.file)}</span>
              <span className="meta">{f.asked.length ? tr(`${f.asked.length} test${s(f.asked.length)}`) : tr('No test')}</span>
            </button>
          ))}
          {more > 0 && <p className="meta">{tr(`And ${more} more file${s(more)} that these pages use, with nothing in them to test on its own.`)}</p>}
        </div>
        <div className="cp-column pages">
          <h4>Pages</h4>
          {pages.map((p) => {
            const n = tests.filter((t) => pagesOf(plan, t).includes(p.route)).length;
            return (
              <button key={p.route} {...node(`p ${p.route}`)} className={`cp-page ${look(`p ${p.route}`)} ${n ? '' : 'bare'}`} aria-pressed={held === `p ${p.route}`} onClick={() => setHeld(held === `p ${p.route}` ? '' : `p ${p.route}`)}>
                <PageFace api={api} plan={plan} page={p} />
                <span>
                  <b>{p.name}</b>
                  <span className="meta mono">{p.route}</span>
                  <span className={n ? 'meta' : 'cp-bare'}>{n ? tr(`${n} test${s(n)}`) : tr('No test yet')}</span>
                </span>
              </button>
            );
          })}
        </div>
        <div className="cp-column tests">
          <h4>{page ? <>{tr(`Tests of ${page.name}`)} <button className="link" onClick={() => setHeld('')}>All tests</button></> : 'Tests'}</h4>
          {cases.map((c) => (
            <div key={c} className="cp-area">
              <h5>{c}</h5>
              {listed.filter((t) => t.useCase === c).map((t) => (
                <button key={t.id} {...node(`t ${t.id}`)} className={`cp-dot ${look(`t ${t.id}`)}`} onClick={() => onOpen(t.id)}><Mark t={t} /> <span>{t.title}</span></button>
              ))}
            </div>
          ))}
          {page && <PageFacts plan={plan} page={page} onOpen={onOpen} />}
        </div>
      </div>
      {!page && <p className="meta cp-hint">Point at a file, a page or a test to see what belongs together. Choose a page to see which of its rules and buttons have a test.</p>}
    </section>
  );
}

function PageFacts({ plan, page, onOpen }: { plan: CodePlan; page: PlanPage; onOpen: (id: string) => void }) {
  const { rules, acts } = facts(plan, page);
  const own = page.tests;
  const rows = (some: typeof rules, title: string) => some.length > 0 && (
    <div>
      <h4>{title} <span className="meta">{tr(`${some.filter((r) => r.tests.length).length} of ${some.length} tested`)}</span></h4>
      <ul>
        {some.map((r, i) => (
          <li key={i} className={r.tests.length ? 'done' : ''}>
            <i aria-hidden="true" />
            <span><b>{r.what}</b>{r.says && <> <span>{r.says}</span></>}<span className="meta mono" title={r.at}>{shortPlace(r.at)}</span></span>
            {r.tests.length ? <button className="link" onClick={() => onOpen(r.tests[0])}>{tr(`${r.tests.length} test${s(r.tests.length)}`)}</button> : <span className="cp-bare">No test yet</span>}
          </li>
        ))}
      </ul>
    </div>
  );
  return (
    <div className="cp-facts">
      {own.length > 0 && <p className="meta">{tr(`Your code has tests that go here too: ${own.map(shortPlace).join(', ')}`)}</p>}
      {rows(rules, tr('Rules in the forms'))}
      {rows(acts, tr('Buttons'))}
      {!rules.length && !acts.length && <p className="meta">Nothing to fill in or press here. The test of the page is that it opens.</p>}
    </div>
  );
}

/** Pages no test goes to. */
export const bare = (plan: CodePlan) => plan.map!.pages.filter((p) => !counted(plan).some((t) => t.pages.some((r) => r === p.route || fits(p.route, r))));
