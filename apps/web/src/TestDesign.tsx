import { locale, tr } from './i18n';
import { useEffect, useState } from 'react';
import type { AiSettings, Api, DesignedDraft, RecentDesign, RequirementPreview, TestDesign as Design } from './api';
import { Icon } from './icons';
import { ItemSearch } from './ItemSearch';
import { Weighed } from './mindmap/Weighed';
import { RejectDraft, type RejectWhy } from './RejectDraft';

/**
 * Generate test cases from a ticket's requirements, the way qa_agent works: read every source
 * the requirement lives in (the ticket, its parent, linked items, its wiki pages, notes), write
 * down what the requirement says before writing any case, then let fixed checks decide whether
 * the cases are good enough. Nothing becomes a test case until a person accepts it.
 */

const SURFACES = ['Web', 'iOS', 'Android', 'API', 'Admin'];

const SOURCE_KIND: Record<string, string> = {
  ticket: tr('Ticket'),
  parent: tr('Parent'),
  linked_item: tr('Linked item'),
  page: tr('Wiki page'),
  notes: tr('Notes'),
  selected: tr('Chosen together'),
  wiki: tr('Wiki'),
  code: tr('Code base'),
  flow: tr('Existing flow'),
  tests: tr('Existing tests'),
};

const KIND: Record<DesignedDraft['kind'], string> = {
  happy_path: tr('Happy path'),
  negative: tr('Negative'),
  edge_case: tr('Edge case'),
  boundary: tr('Boundary'),
  never: tr('Must never happen'),
};

const ORACLE: Record<string, string> = {
  ac: tr('acceptance criterion'),
  br: tr('business rule'),
  never: tr('must-never item'),
  observed: tr('no source: confirm with the open question'),
};

const when = (d: string) => new Date(d).toLocaleString(locale, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

type Props = { api: Api; projectKey: string; /** The ticket to start with. */ start?: string; /** Shows a ticket as a mind map. */ onMap: (ref: string) => void; onOpen: (ref: string) => void; canGenerate: boolean };

export function TestDesignPage({ api, projectKey, start = '', onMap, onOpen, canGenerate }: Props) {
  const [ai, setAi] = useState<AiSettings | null>(null);
  const [recent, setRecent] = useState<RecentDesign[]>([]);
  const [ref, setRef] = useState('');
  const [surfaces, setSurfaces] = useState<string[]>(['Web']);
  const [pages, setPages] = useState('');
  const [notes, setNotes] = useState('');
  const [preview, setPreview] = useState<RequirementPreview | null>(null);
  const [design, setDesign] = useState<Design | null>(null);
  const [drafts, setDrafts] = useState<DesignedDraft[]>([]);
  const [titles, setTitles] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<'' | 'read' | 'generate' | 'decide'>('');
  const [error, setError] = useState('');

  useEffect(() => {
    api.aiSettings().then(setAi, () => setAi(null));
    api.recentDesigns(projectKey).then(setRecent, () => setRecent([]));
  }, [api, projectKey]);

  const request = () => ({
    pages: pages.split(/\s+/).map((p) => p.trim()).filter(Boolean),
    notes: notes.trim() || undefined,
    surfaces,
  });

  const pick = (r: string) => {
    setRef(r);
    setPreview(null);
    setDesign(null);
    setDrafts([]);
    setError('');
    if (!r) return;
    api.testDesign(r).then((d) => {
      setDesign(d.design);
      setDrafts(d.drafts);
      if (d.design?.sources.surfaces?.length) setSurfaces(d.design.sources.surfaces);
    }, () => undefined);
    if (canGenerate) read(r);
  };

  useEffect(() => {
    if (start) pick(start);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [start]);

  const read = (r = ref) => {
    setBusy('read');
    setError('');
    api
      .requirementSources(r, request())
      .then(setPreview, (e) => setError(e.message))
      .finally(() => setBusy(''));
  };

  const generate = () => {
    setBusy('generate');
    setError('');
    api
      .designTests(ref, request())
      .then((d) => {
        setDesign(d.design);
        setDrafts(d.drafts);
        // What was read is summed up on the result; the full preview is one click away.
        setPreview(null);
        api.recentDesigns(projectKey).then(setRecent, () => undefined);
      }, (e) => setError(e.message))
      .finally(() => setBusy(''));
  };

  const reload = () =>
    api.testDesign(ref).then((d) => {
      setDesign(d.design);
      setDrafts(d.drafts);
    });

  const decide = async (ids: string[], accept: boolean, why?: RejectWhy) => {
    setBusy('decide');
    setError('');
    try {
      for (const id of ids) {
        const d = drafts.find((x) => x.id === id)!;
        if (accept) await api.acceptDraft(id, titles[id] ?? d.title);
        else await api.rejectDraft(id, why);
      }
    } catch (e) {
      setError((e as Error).message);
    }
    await reload().catch(() => undefined);
    api.recentDesigns(projectKey).then(setRecent, () => undefined);
    setBusy('');
  };

  const toggleSurface = (s: string) =>
    setSurfaces((now) => (now.includes(s) ? (now.length > 1 ? now.filter((x) => x !== s) : now) : [...now, s]));

  const aiReady = ai?.serverReady && ai.configured;
  const pending = drafts.filter((d) => d.status === 'pending');

  return (
    <div className="tm-page td-page">
      <section className="tile td-intro">
        <div>
          <h3>
            <Icon name="sparkle" /> Generate test cases from a ticket's requirements
          </h3>
          <p className="meta">
            Pick a ticket. Trace reads its description and acceptance criteria, its parent, the items linked to it, its
            requirement pages, and what the project's wiki, code, app and tests already say about it. AI weighs each one, writes down what the requirement says and what must never happen, then drafts cases
            acceptance criteria first. Fixed checks mark any criterion left without a case and any check that would pass
            whatever the app does. Nothing becomes a test case until you accept it.
          </p>
        </div>
      </section>

      {ai && !ai.serverReady && <p className="error">AI is off on this server. The host needs to set TRACE_SECRET_KEY.</p>}
      {ai?.serverReady && !ai.configured && (
        <p className="error">Add your team's Claude API key first: open any ticket and use "AI test drafts", or ask a workspace admin.</p>
      )}

      <div className="td-cols">
        <div className="td-main">
          <section className="tile td-setup">
            <label className="td-field">
              <span>Ticket</span>
              <ItemSearch api={api} projectKey={projectKey} value={ref} onPick={pick} placeholder="Search a story, task or bug by key or title…" />
            </label>
            <div className="td-field">
              <span>Where the tests run</span>
              <div className="chips">
                {SURFACES.map((s) => (
                  <button
                    key={s}
                    type="button"
                    className={`chip-btn ${surfaces.includes(s) ? 'on' : ''}`}
                    aria-pressed={surfaces.includes(s)}
                    onClick={() => toggleSurface(s)}
                  >
                    {s}
                    {surfaces[0] === s && surfaces.length > 1 ? ' · main' : ''}
                  </button>
                ))}
              </div>
            </div>
            <details className="td-more" open={!!(pages || notes)}>
              <summary>Add requirement pages or notes</summary>
              <label className="td-field">
                <span>Requirement page links</span>
                <textarea
                  rows={2}
                  value={pages}
                  onChange={(e) => setPages(e.target.value)}
                  placeholder="https://your-site.atlassian.net/wiki/spaces/…/pages/…  (one per line)"
                />
                <small className="meta">
                  Pages the ticket links to in Jira, or in its description, are read already. Trace reads Confluence pages on
                  the Jira site connected in Project settings, and nothing else.
                </small>
              </label>
              <label className="td-field">
                <span>Notes</span>
                <textarea
                  rows={3}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Decisions from a meeting, a spec that lives somewhere else…"
                />
              </label>
            </details>
            <div className="actions">
              <button disabled={!ref || !canGenerate || !!busy} onClick={() => read()}>
                {busy === 'read' ? 'Reading…' : 'Read requirements'}
              </button>
              <button className="primary" disabled={!ref || !aiReady || !canGenerate || !!busy} onClick={generate}>
                <Icon name="sparkle" /> {busy === 'generate' ? 'Reading and writing cases…' : design ? 'Generate again' : 'Generate test cases'}
              </button>
              {ref && <button onClick={() => onMap(ref)}><Icon name="subtask" /> Mind map</button>}
              {!canGenerate && <span className="meta">You need "Manage test cases" in this project to generate.</span>}
            </div>
            {error && <p className="error">{error}</p>}
          </section>

          {preview && <Sources preview={preview} onOpen={onOpen} />}

          {design && (
            <Result
              design={design}
              drafts={drafts}
              titles={titles}
              setTitles={setTitles}
              busy={!!busy || !canGenerate}
              onDecide={decide}
              onOpen={onOpen}
              pending={pending.length}
            />
          )}
        </div>

        <aside className="tile td-recent">
          <h3>Recently generated</h3>
          {!recent.length && <p className="meta">No ticket has cases generated from its requirements yet.</p>}
          <ul>
            {recent.map((r) => (
              <li key={r.item}>
                <button className={`link ${r.item === ref ? 'on' : ''}`} onClick={() => pick(r.item)}>
                  <span className="mono">{r.item}</span> {r.title}
                </button>
                <div className="meta">
                  <span className={`td-verdict small ${r.verdict === 'PASS' ? 'pass' : 'fail'}`}>{r.verdict}</span> {r.accepted} accepted
                  {r.pending ? `, ${r.pending} to review` : ''} · {when(r.at)}
                </div>
              </li>
            ))}
          </ul>
        </aside>
      </div>
    </div>
  );
}

function Sources({ preview, onOpen }: { preview: RequirementPreview; onOpen: (ref: string) => void }) {
  return (
    <section className="tile td-sources">
      <h3>
        <Icon name="list" /> What will be read for{' '}
        <button className="link mono" onClick={() => onOpen(preview.item)}>
          {preview.item}
        </button>
        {preview.jiraKey && <span className="meta"> · from Jira {preview.jiraKey}</span>}
      </h3>
      <div className="td-ac">
        <b>Acceptance criteria on the ticket</b>
        {preview.criteria.length ? (
          <ol>
            {preview.criteria.map((c, i) => (
              <li key={i}>{c}</li>
            ))}
          </ol>
        ) : (
          <p className="meta">None yet. The model will derive them from the description and mark each one as derived.</p>
        )}
      </div>
      <ul className="td-source-list">
        {preview.sources.map((s, i) => (
          <li key={i}>
            <details>
              <summary>
                <span className={`td-kind ${s.kind}`}>{SOURCE_KIND[s.kind]}</span> <b>{s.label}</b>{' '}
                <span className="meta">{s.chars ? `${s.chars.toLocaleString(locale)} characters` : 'empty'}</span>
                {s.kind === 'page' && s.ref && (
                  <a className="meta" href={s.ref} target="_blank" rel="noreferrer">
                    {' '}
                    open
                  </a>
                )}
              </summary>
              <pre className="td-snippet">{s.text || '(empty)'}</pre>
            </details>
          </li>
        ))}
      </ul>
      {preview.skipped.length > 0 && (
        <div className="td-skipped">
          <b>Not read</b>
          <ul>
            {preview.skipped.map((s, i) => (
              <li key={i}>
                {s.label}: <span className="meta">{s.reason}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function Result({
  design, drafts, titles, setTitles, busy, onDecide, onOpen, pending,
}: {
  design: Design;
  drafts: DesignedDraft[];
  titles: Record<string, string>;
  setTitles: (f: (t: Record<string, string>) => Record<string, string>) => void;
  busy: boolean;
  onDecide: (ids: string[], accept: boolean, why?: RejectWhy) => void;
  onOpen: (ref: string) => void;
  pending: number;
}) {
  const a = design.analysis;
  const g = design.gate;
  const acs = g.coverage.filter((c) => c.kind === 'ac');
  const covered = acs.filter((c) => c.cases).length;
  const fails = g.findings.filter((f) => f.level === 'fail').length;
  const warns = g.findings.filter((f) => f.level === 'warn').length;
  const cases = (id: string) => g.coverage.find((c) => c.id === id)?.cases ?? 0;
  const designFindings = g.findings.filter((f) => f.case === undefined);
  return (
    <>
      <section className="tile qa-numbers wide td-numbers">
        <div className={g.verdict === 'PASS' ? 'good' : 'bad'}>
          <b>{g.verdict}</b>
          <span>checks</span>
          <span className="meta">{g.verdict === 'PASS' ? 'every criterion has a case' : `${fails} to fix`}</span>
        </div>
        <div className={covered < acs.length ? 'bad' : ''}>
          <b>
            {covered}/{acs.length}
          </b>
          <span>criteria covered</span>
        </div>
        <div>
          <b>{drafts.length}</b>
          <span>cases drafted</span>
          <span className="meta">{pending} to review</span>
        </div>
        <div className={warns ? 'warn' : ''}>
          <b>{warns}</b>
          <span>warnings</span>
          <span className="meta">weak checks, missing risks</span>
        </div>
        <div className={a.open_questions.length ? 'warn' : ''}>
          <b>{a.open_questions.length}</b>
          <span>open questions</span>
        </div>
        <p className="meta note">
          Version {design.version} · {design.sources.editedFrom ? `edited by ${design.createdBy}` : design.model} · {when(design.createdAt)} · read {design.sources.read.length} source{design.sources.read.length === 1 ? '' : 's'}
          {design.sources.skipped.length ? `, ${design.sources.skipped.length} not read` : ''}
        </p>
      </section>

      <section className="tile td-analysis">
        <h3>
          <Icon name="readiness" /> The requirement as understood
        </h3>
        <p>
          {a.summary} <span className="meta">Who: {a.actor}</span>
        </p>
        <div className="td-grid">
          <div>
            <h4>Acceptance criteria</h4>
            <ul className="td-items">
              {a.acceptance_criteria.map((c) => (
                <li key={c.id} className={cases(c.id) ? '' : 'missing'}>
                  <span className="mono td-id">{c.id}</span>
                  <span>
                    {c.text}
                    {c.derived && <span className="chip small">derived from {c.source}</span>}
                  </span>
                  <span className="td-count">{cases(c.id) ? `${cases(c.id)} case${cases(c.id) > 1 ? 's' : ''}` : 'no case'}</span>
                </li>
              ))}
            </ul>
            {a.business_rules.length > 0 && (
              <>
                <h4>Business rules</h4>
                <ul className="td-items">
                  {a.business_rules.map((b) => (
                    <li key={b.id} className={cases(b.id) ? '' : 'thin'}>
                      <span className="mono td-id">{b.id}</span>
                      <span>
                        {b.text} <span className="meta">· {b.source}</span>
                      </span>
                      <span className="td-count">{cases(b.id) ? `${cases(b.id)} case${cases(b.id) > 1 ? 's' : ''}` : 'no case'}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
            <h4>Must never happen</h4>
            <ul className="td-items">
              {a.must_never_happen.map((n) => (
                <li key={n.id} className={cases(n.id) ? '' : 'thin'}>
                  <span className="mono td-id">{n.id}</span>
                  <span>
                    {n.text} <span className="meta">· {n.why}</span>
                  </span>
                  <span className="td-count">{cases(n.id) ? `${cases(n.id)} case${cases(n.id) > 1 ? 's' : ''}` : 'no case'}</span>
                </li>
              ))}
              {!a.must_never_happen.length && <li className="meta">None named.</li>}
            </ul>
          </div>
          <div>
            <h4>Open questions</h4>
            {a.open_questions.length ? (
              <ul className="td-questions">
                {a.open_questions.map((q, i) => (
                  <li key={i}>{q}</li>
                ))}
              </ul>
            ) : (
              <p className="meta">None.</p>
            )}
            {a.assumptions.length > 0 && (
              <>
                <h4>Assumptions</h4>
                <ul className="td-questions plain">
                  {a.assumptions.map((q, i) => (
                    <li key={i}>{q}</li>
                  ))}
                </ul>
              </>
            )}
            {designFindings.length > 0 && (
              <>
                <h4>Checks</h4>
                {designFindings.map((f, i) => (
                  <div key={i} className={`finding ${f.level === 'fail' ? 'error' : 'warning'}`}>
                    <span className="finding-tag">{f.level === 'fail' ? 'Fix' : 'Look'}</span> {f.message}
                  </div>
                ))}
              </>
            )}
          </div>
        </div>
      </section>

      <Weighed design={design} />

      <section className="tile td-cases">
        <div className="tm-title">
          <h3>
            <Icon name="folder" /> Drafted cases
          </h3>
          {pending > 0 && (
            <button disabled={busy} onClick={() => onDecide(drafts.filter((d) => d.status === 'pending').map((d) => d.id), true)}>
              Accept all {pending}
            </button>
          )}
        </div>
        {drafts.map((d, i) => (
          <article key={d.id} className={`td-case ${d.status}`}>
            <header>
              <span className="mono td-num">{String(i + 1).padStart(2, '0')}</span>
              <span className={`td-priority ${d.priority}`}>{d.priority}</span>
              <span className="chip">{KIND[d.kind] ?? d.kind}</span>
              {d.tracesTo.map((t) => (
                <span key={t} className="chip small">
                  {t}
                </span>
              ))}
              <span className="td-status meta">
                {d.status === 'accepted' && d.caseRef ? (
                  <>
                    Accepted as{' '}
                    <span className="mono">{d.caseRef}</span>
                  </>
                ) : d.status === 'pending' ? (
                  'To review'
                ) : (
                  'Rejected'
                )}
              </span>
            </header>
            {d.status === 'pending' ? (
              <input
                className="td-title"
                value={titles[d.id] ?? d.title}
                onChange={(e) => setTitles((t) => ({ ...t, [d.id]: e.target.value }))}
                aria-label="Test case title"
              />
            ) : (
              <b className="td-title">{d.title}</b>
            )}
            {d.preconditions && (
              <p className="meta">
                <b>Preconditions:</b> {d.preconditions}
              </p>
            )}
            <table className="td-steps">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Step</th>
                  <th>Expected result</th>
                </tr>
              </thead>
              <tbody>
                {d.steps.map((s, n) => (
                  <tr key={n}>
                    <td className="mono">{n + 1}</td>
                    <td>{s.action}</td>
                    <td>{s.expected}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="meta td-why">
              Expected result from the {ORACLE[d.oracle.kind] ?? d.oracle.kind}
              {d.oracle.ref ? ` ${d.oracle.ref}` : ''}
              {d.oracle.question ? `: ${d.oracle.question}` : ''}
              {d.motivatingRisk && (
                <>
                  <br />
                  <b>Risk it guards against:</b> {d.motivatingRisk}
                </>
              )}
            </p>
            {d.findings.map((f, n) => (
              <div key={n} className={`finding ${f.level === 'fail' ? 'error' : 'warning'}`}>
                <span className="finding-tag">{f.level === 'fail' ? 'Fix' : 'Look'}</span> {f.message}
              </div>
            ))}
            {d.status === 'pending' && (
              <div className="actions">
                <button className="primary" disabled={busy} onClick={() => onDecide([d.id], true)}>
                  Accept as test case
                </button>
                <RejectDraft busy={busy} onReject={(why) => onDecide([d.id], false, why)} />
              </div>
            )}
          </article>
        ))}
        {!drafts.length && <p className="meta">The model drafted no cases. Check the open questions and generate again.</p>}
        <p className="meta">
          Accepted cases land in <button className="link" onClick={() => onOpen(design.item)}>{design.item}</button>'s
          coverage and in Test cases, tagged ai-drafted, with the risk they guard against as their objective.
        </p>
      </section>
    </>
  );
}
