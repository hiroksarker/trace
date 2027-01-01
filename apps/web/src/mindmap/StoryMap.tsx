import { useCallback, useEffect, useMemo, useState } from 'react';
import type { AiSettings, Api, DesignVersion, RequirementPreview } from '../api';
import { locale, tr } from '../i18n';
import { Icon } from '../icons';
import { ItemSearch } from '../ItemSearch';
import { DesignEditor } from './DesignEditor';
import { MindMap } from './MindMap';
import { type Story, storyTree } from './tree';
import { Weighed } from './Weighed';

/** As many stories as one map still shows clearly. */
const MOST = 10;

type Read = Story & Pick<DesignVersion, 'versions' | 'changes'>;

/** Everything the map of a ticket is made from: with its newest design, or an older version of it. */
async function readStory(api: Api, projectKey: string, ref: string, version?: number): Promise<Read> {
  const [item, { tests }, { design, drafts, difference, versions, changes }] = await Promise.all([api.item(ref), api.itemTests(ref), api.testDesign(ref, version)]);
  const story = { item, design, drafts, difference, versions, changes, old: !!design && design.version < versions[0].version };
  // A test accepted for a rule, not for a criterion, isn't among the ticket's own tests.
  const known = new Set(tests.map((t) => t.ref));
  const more = new Set([
    ...drafts.flatMap((d) => (d.status === 'accepted' && d.caseRef ? [d.caseRef] : [])),
    ...(design?.analysis.tests ?? []).filter((t) => t.traces_to.length).map((t) => t.ref),
  ].filter((r) => !known.has(r)));
  if (!more.size) return { ...story, tests };
  const [cases, results] = await Promise.all([api.caseList(projectKey), api.latestResults(projectKey)]);
  const status = new Map(results.map((r) => [r.ref, r.status]));
  const extra = cases.filter((c) => more.has(c.ref)).map((c) => ({ ref: c.ref, title: c.title, feature: c.feature, mapped: false, via: [], status: status.get(c.ref) ?? ('untested' as const), last: null }));
  return { ...story, tests: [...tests, ...extra] };
}

const CHANGED = { title: tr('title'), description: tr('description'), criteria: tr('acceptance criteria') };
const when = (d: string) => new Date(d).toLocaleString(locale, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/** What stories ask for as a mind map: their criteria, rules and what must never happen, each with the tests that check it. */
export function StoryMap({ api, projectKey, items, onItems, onCase, onDraft, onTicket, canGenerate, refresh }: {
  api: Api; projectKey: string; items: string[]; onItems: (refs: string[]) => void; onCase: (ref: string) => void;
  /** Opens the page where a person accepts or rejects a ticket's drafts. */
  onDraft: (item: string) => void;
  onTicket: (ref: string) => void; canGenerate: boolean; refresh: number;
}) {
  const [stories, setStories] = useState<Read[] | null>(null);
  const [version, setVersion] = useState<number>();
  const [ai, setAi] = useState<AiSettings | null>(null);
  const [panel, setPanel] = useState<'' | 'generate' | 'edit'>('');
  const [error, setError] = useState('');
  const chosen = [...new Set(items)].slice(0, MOST);
  const key = chosen.join(',');
  useEffect(() => {
    api.aiSettings().then(setAi, () => setAi(null));
  }, [api]);
  useEffect(() => {
    setVersion(undefined);
    setPanel('');
  }, [key]);
  const read = useCallback(() => Promise.all(key.split(',').filter(Boolean).map((r) => readStory(api, projectKey, r, version))), [api, projectKey, key, version]);
  const [again, setAgain] = useState(0);
  useEffect(() => {
    setError('');
    let gone = false;
    read().then((s) => !gone && setStories(s), (e) => !gone && (setStories(null), setError(e.message)));
    return () => void (gone = true);
  }, [read, refresh, again]);

  const shown = stories?.length && stories.map((s) => s.item.ref).join(',') === key ? stories : null;
  const root = useMemo(() => shown && storyTree(...shown), [shown]);
  const one = shown?.length === 1 ? shown[0] : null;
  const ready = !!ai?.serverReady && ai.configured;
  const changed = (shown ?? []).filter((s) => s.changes.length);
  const reload = () => {
    setVersion(undefined);
    setAgain((n) => n + 1);
  };
  return (
    <div className="tm-page">
      <div className="mind-bar">
        {chosen.length < MOST && (
          <div className="mind-find">
            <ItemSearch api={api} projectKey={projectKey} exclude={chosen} clearOnPick onPick={(r) => r && onItems([...chosen, r])}
              placeholder={chosen.length ? tr('Add another story…') : tr('Search a story, epic or task by key or title…')} />
          </div>
        )}
        {one && one.versions.length > 0 && (
          <select value={one.design!.version} aria-label="Version" onChange={(e) => (setPanel(''), setVersion(+e.target.value === one.versions[0].version ? undefined : +e.target.value))}>
            {one.versions.map((v) => <option key={v.version} value={v.version}>{tr(`Version ${v.version}`)} · {v.editedFrom ? tr('edited') : tr('AI')} · {when(v.at)}</option>)}
          </select>
        )}
        {one?.design && canGenerate && !one.old && <button aria-pressed={panel === 'edit'} onClick={() => setPanel(panel === 'edit' ? '' : 'edit')}><Icon name="edit" /> Edit</button>}
        {shown && canGenerate && (
          <button className={shown.every((s) => s.design) && !changed.length ? '' : 'primary'} disabled={!ready || panel === 'generate'} onClick={() => setPanel('generate')}
            title={ready ? undefined : "Add your team's Claude API key first, in Settings."}>
            <Icon name="sparkle" /> {shown.some((s) => s.design) ? 'Generate a new version' : 'Generate with AI'}
          </button>
        )}
      </div>
      {chosen.length > 0 && (
        <div className="mind-chosen">
          {chosen.map((ref) => (
            <span key={ref} className="chip">
              <button className="link" onClick={() => onTicket(ref)} title="Open ticket"><span className="mono">{ref}</span> {shown?.find((s) => s.item.ref === ref)?.item.title}</button>
              <button className="ghost" aria-label={tr(`Remove ${ref}`)} onClick={() => onItems(chosen.filter((r) => r !== ref))}><Icon name="close" /></button>
            </span>
          ))}
        </div>
      )}
      {error && <p className="error">{error}</p>}
      {panel !== 'generate' && changed.map((s) => (
        <p key={s.item.ref} className="mind-changed">
          <Icon name="warn" />
          <span>{tr(`${s.item.ref} changed after version ${s.versions[0].version}`)}: {s.changes.map((c) => (c.what === 'wiki' ? `${tr('wiki page')} "${c.label}"` : CHANGED[c.what])).join(', ')}. Generate a new version when you are ready.</span>
        </p>
      ))}
      {one?.old && <p className="mind-changed"><Icon name="clock" /> <span>{tr(`This is version ${one.design!.version}, as it was. The newest is ${one.versions[0].version}.`)}</span> <button className="link" onClick={() => setVersion(undefined)}>Show the newest</button></p>}
      {!chosen.length && (
        <section className="tile mind-start">
          <h3>Pick one or more stories to see their map</h3>
          <p className="meta">Acceptance criteria become branches, with the tests that check each one. A criterion that no test checks says so.</p>
          <p className="meta">When you press Generate, AI first checks the wiki, the code, the app's flow and the tests there are. Then it adds the rules, what must never happen, and questions to ask.</p>
        </section>
      )}
      {panel === 'generate' && shown && <Generate api={api} stories={shown} onDone={reload} onClose={() => setPanel('')} />}
      {chosen.length > 0 && !shown && !error && <p className="meta">Loading…</p>}
      {shown && root && (
        <div className={panel === 'edit' && one?.design ? 'mind-beside' : ''}>
          <MindMap key={shown.map((s) => `${s.item.ref} ${s.design?.id ?? ''}`).join()} root={root}
            onOpen={(n) => (n.kind === 'draft' ? onDraft(shown.find((s) => s.drafts.some((d) => d.id === n.ref))!.item.ref) : onCase(n.ref!))}
            empty="No acceptance criteria and no tests yet." />
          {panel === 'edit' && one?.design && (
            <DesignEditor key={one.design.id} api={api} design={one.design} onTicket={() => onTicket(one.item.ref)} onClose={() => setPanel('')} onSaved={() => (setPanel(''), reload())} />
          )}
        </div>
      )}
      {one?.difference && one.difference.removed.length > 0 && (
        <details className="tile weighed">
          <summary><Icon name="minus" /> <b>{tr(`No longer in version ${one.design!.version}`)}</b> <span className="meta">{one.difference.removed.length}</span></summary>
          <ul className="mind-removed">{one.difference.removed.map((t) => <li key={t}>{t}</li>)}</ul>
        </details>
      )}
      {one?.design && <Weighed key={one.design.id} design={one.design} />}
    </div>
  );
}

const LOOKED = { wiki: tr('Wiki'), code: tr('Code base'), flow: tr('Existing flow'), tests: tr('Existing tests') };
const MISSING = {
  wiki: tr('No wiki pages yet'), code: tr('No code connected yet'), flow: tr('The app was not explored yet'), tests: tr('No test cases yet'),
};

/** Shows what AI will check for each story, and starts only when a person presses Generate. One story after another. */
function Generate({ api, stories, onDone, onClose }: { api: Api; stories: Story[]; onDone: () => void; onClose: () => void }) {
  const [plans, setPlans] = useState<Record<string, RequirementPreview | string>>({});
  const [state, setState] = useState<Record<string, 'waiting' | 'working' | 'done' | { failed: string }>>({});
  const [busy, setBusy] = useState(false);
  const refs = stories.map((s) => s.item.ref);
  const together = (ref: string) => refs.filter((r) => r !== ref);
  const key = refs.join(',');
  useEffect(() => {
    let gone = false;
    for (const ref of key.split(',')) {
      api.requirementSources(ref, {}).then((p) => !gone && setPlans((all) => ({ ...all, [ref]: p })), (e) => !gone && setPlans((all) => ({ ...all, [ref]: e.message })));
    }
    return () => void (gone = true);
  }, [api, key]);
  const left = refs.filter((r) => state[r] !== 'done');
  const start = async () => {
    setBusy(true);
    setState((s) => ({ ...s, ...Object.fromEntries(left.map((r) => [r, 'waiting' as const])) }));
    let failed = false;
    for (const ref of left) {
      setState((s) => ({ ...s, [ref]: 'working' }));
      try {
        await api.designTests(ref, { surfaces: stories.find((x) => x.item.ref === ref)?.design?.sources.surfaces ?? ['Web'], with: together(ref) });
        setState((s) => ({ ...s, [ref]: 'done' }));
      } catch (e) {
        failed = true;
        setState((s) => ({ ...s, [ref]: { failed: (e as Error).message } }));
      }
    }
    setBusy(false);
    onDone();
    if (!failed) onClose();
  };
  return (
    <section className="tile mind-generate" aria-label="Generate">
      <h3><Icon name="sparkle" /> AI checks these first, then generates</h3>
      <div className="mind-plans">
        {stories.map(({ item }) => {
          const plan = plans[item.ref];
          const now = state[item.ref];
          return (
            <div key={item.ref} className="mind-plan">
              <b><span className="mono">{item.ref}</span> {item.title}</b>
              {now && (
                <span className={`mind-state ${typeof now === 'object' ? 'error' : 'meta'}`} role="status">
                  {typeof now === 'object' ? now.failed : now === 'waiting' ? tr('Waiting for its turn') : now === 'working' ? tr('Checking and generating…') : tr('Done')}
                </span>
              )}
              {!plan ? <p className="meta">Looking…</p> : typeof plan === 'string' ? <p className="error">{plan}</p> : (
                <ul>
                  <li><Icon name="check" /> {tr('Requirement')} <span className="meta">{[tr(`${plan.criteria.length} criteria`), tr(`${plan.sources.filter((s) => ['ticket', 'parent', 'linked_item', 'page', 'notes'].includes(s.kind)).length} sources`)].join(', ')}</span></li>
                  {plan.checked.map((c) => (
                    <li key={c.kind} className={c.state === 'found' ? '' : 'none'} title={plan.sources.filter((s) => s.kind === c.kind).map((s) => s.label).join('\n') || undefined}>
                      <Icon name={c.state === 'found' ? 'check' : 'minus'} /> {LOOKED[c.kind]}{' '}
                      <span className="meta">{c.state === 'found' ? [tr(`${c.count} found`), ...(c.from?.length ? [c.from.join(', ')] : [])].join(' · ') : c.state === 'nothing' ? tr('nothing about this story') : MISSING[c.kind]}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </div>
      <p className="meta">Each story gets a new version. Older versions stay, accepted tests stay, and drafts nobody reviewed make room for the new ones.</p>
      <div className="actions">
        <button className="primary" disabled={busy || !left.length} onClick={() => void start()}>
          {busy ? tr('Generating…') : left.length === 1 ? tr('Generate') : tr(`Generate for ${left.length} stories`)}
        </button>
        <button disabled={busy} onClick={onClose}>Cancel</button>
      </div>
    </section>
  );
}
