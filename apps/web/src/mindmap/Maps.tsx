import '../pictures.css';
import { type ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import type { AiSettings, Api, DesignedDraft, ItemDetail, ItemTests, RunDetail, RunMap, RunRow, TestCaseRow, TestDesign } from '../api';
import { tr } from '../i18n';
import { Icon } from '../icons';
import { ItemSearch } from '../ItemSearch';
import { useRunMap } from '../TestMap';
import { MindMap } from './MindMap';
import { featureTree, runTree, storyTree } from './tree';

/** The test cases of a feature, or of the whole project, as a mind map. */
export function FeatureMap({ api, project, folder, onFolder, onCase }: {
  api: Api; project: { key: string; name: string }; folder: string; onFolder: (path: string) => void; onCase: (ref: string) => void;
}) {
  const [cases, setCases] = useState<TestCaseRow[] | null>(null);
  const [results, setResults] = useState<Map<string, string>>(new Map());
  const [error, setError] = useState('');
  useEffect(() => {
    Promise.all([api.caseList(project.key), api.latestResults(project.key)]).then(([c, r]) => {
      setCases(c);
      setResults(new Map(r.map((x) => [x.ref, x.status])));
    }, (e) => setError(e.message));
  }, [api, project.key]);
  const folders = useMemo(() => {
    const all = new Set<string>();
    for (const c of cases ?? []) {
      const names = c.feature.split(' > ').filter(Boolean);
      names.forEach((_, i) => all.add(names.slice(0, i + 1).join(' > ')));
    }
    return [...all].sort((a, b) => a.localeCompare(b));
  }, [cases]);
  // The folder a map was opened with may have been renamed since.
  const at = folders.includes(folder) ? folder : '';
  const root = useMemo(() => cases && featureTree(project.name, at, cases, results), [cases, results, project.name, at]);
  if (error) return <p className="error">{error}</p>;
  if (!root) return <p className="meta">Loading…</p>;
  return (
    <div className="tm-page">
      <div className="mind-bar">
        <select value={at} onChange={(e) => onFolder(e.target.value)} aria-label="Feature">
          <option value="">All features</option>
          {folders.map((f) => <option key={f} value={f}>{f}</option>)}
        </select>
        <span className="meta">Choose a branch to open or close it, and a test to read it.</span>
      </div>
      <MindMap key={at} root={root} onOpen={(n) => onCase(n.ref!)} empty="No test cases here yet." />
    </div>
  );
}

interface Story { item: ItemDetail; tests: ItemTests['tests']; design: TestDesign | null; drafts: DesignedDraft[] }

/** Everything the map of a ticket is made from. */
async function readStory(api: Api, projectKey: string, ref: string): Promise<Story> {
  const [item, { tests }, { design, drafts }] = await Promise.all([api.item(ref), api.itemTests(ref), api.testDesign(ref)]);
  // A test accepted for a rule, not for a criterion, isn't among the ticket's own tests.
  const known = new Set(tests.map((t) => t.ref));
  const more = new Set(drafts.flatMap((d) => (d.status === 'accepted' && d.caseRef && !known.has(d.caseRef) ? [d.caseRef] : [])));
  if (!more.size) return { item, tests, design, drafts };
  const [cases, results] = await Promise.all([api.caseList(projectKey), api.latestResults(projectKey)]);
  const status = new Map(results.map((r) => [r.ref, r.status]));
  const extra = cases.filter((c) => more.has(c.ref)).map((c) => ({ ref: c.ref, title: c.title, feature: c.feature, mapped: false, via: [], status: status.get(c.ref) ?? ('untested' as const), last: null }));
  return { item, tests: [...tests, ...extra], design, drafts };
}

/** What a story asks for as a mind map: its criteria, rules and what must never happen, each with the tests that check it. */
export function StoryMap({ api, projectKey, item, onItem, onCase, onDraft, onTicket, canGenerate, refresh }: {
  api: Api; projectKey: string; item: string; onItem: (ref: string) => void; onCase: (ref: string) => void;
  /** Opens the page where a person accepts or rejects this ticket's drafts. */
  onDraft: () => void;
  onTicket: (ref: string) => void; canGenerate: boolean; refresh: number;
}) {
  const [story, setStory] = useState<Story | null>(null);
  const [ai, setAi] = useState<AiSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    api.aiSettings().then(setAi, () => setAi(null));
  }, [api]);
  useEffect(() => {
    setError('');
    if (!item) return setStory(null);
    let gone = false;
    readStory(api, projectKey, item).then((s) => !gone && setStory(s), (e) => !gone && (setStory(null), setError(e.message)));
    return () => void (gone = true);
  }, [api, projectKey, item, refresh]);
  const root = useMemo(() => story && storyTree(story.item, story.tests, story.design, story.drafts), [story]);
  const work = async () => {
    setBusy(true);
    setError('');
    try {
      await api.designTests(item, { surfaces: story?.design?.sources.surfaces ?? ['Web'] });
      const next = await readStory(api, projectKey, item);
      setStory((now) => (now?.item.ref === next.item.ref ? next : now));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const ready = ai?.serverReady && ai.configured;
  const shown = story?.item.ref === item ? story : null;
  return (
    <div className="tm-page">
      <div className="mind-bar">
        <div className="mind-find"><ItemSearch api={api} projectKey={projectKey} value={item} onPick={onItem} placeholder="Search a story, epic or task by key or title…" /></div>
        {shown && <button onClick={() => onTicket(item)}>Open ticket</button>}
        {shown && canGenerate && (
          <button className={shown.design ? '' : 'primary'} disabled={!ready || busy} onClick={work}
            title={ready ? 'AI reads the ticket, its parent, linked tickets and wiki pages. Its tests wait as drafts until you accept them.' : "Add your team's Claude API key first, in Settings."}>
            <Icon name="sparkle" /> {busy ? 'Reading the story…' : shown.design ? 'Work out again' : 'Work out the logic with AI'}
          </button>
        )}
      </div>
      {error && <p className="error">{error}</p>}
      {!item && (
        <section className="tile mind-start">
          <h3>Pick a story to see its map</h3>
          <p className="meta">Its acceptance criteria become branches, with the tests that check each one. A criterion that no test checks says so.</p>
          <p className="meta">With AI, the map also shows the rules, what must never happen, and questions to ask.</p>
        </section>
      )}
      {item && !shown && !error && <p className="meta">Loading…</p>}
      {shown && root && (
        <MindMap key={`${item} ${shown.design?.id ?? ''}`} root={root} onOpen={(n) => (n.kind === 'draft' ? onDraft() : onCase(n.ref!))}
          empty="This ticket has no acceptance criteria and no tests yet." />
      )}
    </div>
  );
}

/** A run as a mind map: its tests by feature with their steps, or by the page of the app they went to. */
export function RunMind({ run, map, before, onTest }: { run: RunDetail; map: RunMap | null; /** What stands in front of the choice of branches. */ before?: ReactNode; onTest: (caseRef: string) => void }) {
  const [by, setBy] = useState<'feature' | 'page'>('feature');
  const pages = !!map?.pages.length;
  const look = pages ? by : 'feature';
  const root = useMemo(() => runTree(run, map, look), [run, map, look]);
  return (
    <>
      {(before || pages) && (
        <div className="mind-bar">
          {before}
          {pages && (
            <div className="pic-modes" role="radiogroup" aria-label="Branches">
              <button role="radio" aria-checked={by === 'feature'} onClick={() => setBy('feature')}>By feature</button>
              <button role="radio" aria-checked={by === 'page'} onClick={() => setBy('page')}>By page of the app</button>
            </div>
          )}
        </div>
      )}
      <MindMap key={`${run.ref} ${look}`} root={root} onOpen={(n) => onTest(n.ref!)} empty="This run has no tests." />
    </>
  );
}

const automated = (r: RunRow) => r.source === 'browser' || r.source === 'ci';

/** Automated runs as mind maps. The newest one is chosen, and a run that goes on fills in as it goes. */
export function AutomationMap({ api, projectKey, run: chosen, onRun, onOpenRun, onAutomation }: {
  api: Api; projectKey: string; run: string; onRun: (ref: string) => void; onOpenRun: (ref: string) => void; onAutomation: () => void;
}) {
  const [runs, setRuns] = useState<RunRow[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api.testRuns(projectKey).then((r) => {
      const all = new Map([...r.open, ...r.completed, ...r.plans.flatMap((p) => p.runs)].map((x) => [x.ref, x]));
      setRuns([...all.values()].sort((a, b) => +new Date(b.created_at) - +new Date(a.created_at)));
    }, (e) => setError(e.message));
  }, [api, projectKey]);
  const ref = runs?.find((r) => r.ref === chosen)?.ref ?? runs?.find(automated)?.ref ?? '';
  const [run, setRun] = useState<RunDetail | null>(null);
  const read = useCallback(() => api.run(ref), [api, ref]);
  useEffect(() => {
    if (!ref) return setRun(null);
    let gone = false;
    let timer = 0;
    const go = () => void read().then((r) => {
      if (gone) return;
      setError('');
      setRun(r);
      if (r.source === 'browser' && !r.completed_at) timer = window.setTimeout(go, 2000);
    }, (e) => {
      if (!gone) setError(e.message);
    });
    go();
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [read, ref]);
  if (!runs) return error ? <p className="error">{error}</p> : <p className="meta">Loading…</p>;
  const group = (label: string, list: RunRow[]) => list.length > 0 && (
    <optgroup label={label}>
      {list.map((r) => <option key={r.ref} value={r.ref}>{r.ref} · {r.name} · {r.passed}/{r.total}</option>)}
    </optgroup>
  );
  const bar = runs.length > 0 && (
    <>
      <select value={ref} onChange={(e) => onRun(e.target.value)} aria-label="Run">
        {!ref && <option value="">Pick a run</option>}
        {group(tr('Automated runs'), runs.filter(automated))}
        {group(tr('Other runs'), runs.filter((r) => !automated(r)))}
      </select>
      {ref && <button onClick={() => onOpenRun(ref)}>Open run</button>}
    </>
  );
  const shown = ref && run?.ref === ref ? run : null;
  return (
    <div className="tm-page">
      {!shown && bar && <div className="mind-bar">{bar}</div>}
      {error && <p className="error">{error}</p>}
      {!ref && (
        <section className="tile mind-start">
          <h3>No automated run yet</h3>
          <p className="meta">Run your tests in a browser or from CI, and the map makes itself from what they did: each test, its steps and the pages it opened.</p>
          <button className="primary" onClick={onAutomation}>Go to automated tests</button>
        </section>
      )}
      {shown && <LiveRun key={ref} api={api} run={shown} before={bar} onTest={() => onOpenRun(ref)} />}
    </div>
  );
}

function LiveRun({ api, run, before, onTest }: { api: Api; run: RunDetail; before: ReactNode; onTest: () => void }) {
  return <RunMind run={run} map={useRunMap(api, run)} before={before} onTest={onTest} />;
}
