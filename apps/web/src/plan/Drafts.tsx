import { tr } from '../i18n';
import { useState } from 'react';
import type { Api, PlanArea, PlanDraft, RecordKind } from '../api';
import { Icon } from '../icons';
import { Markdown } from '../Markdown';
import { registerOf, say } from './registers';
import { plural } from './shared';

/** Drafts shown in each area before someone asks for the rest, so the plan below stays in reach. */
const SHOWN = 2;
const AREAS: [PlanArea, string][] = [['work', tr('Work')], ['docs', tr('Wiki')], ['tests', tr('Test Management')]];

const kindOf = (d: PlanDraft) =>
  d.kind === 'record' ? registerOf(d.payload.record).one : d.kind === 'item' ? d.payload.type : d.kind === 'page' ? tr('page') : tr('test case');

/** What the model drafted, for a person to accept or dismiss one by one. */
export function Drafts({ api, projectKey, drafts, notes, onOpen, onOpenDoc, onRegister, onDecided, onClear }: {
  api: Api;
  projectKey: string;
  drafts: PlanDraft[];
  notes: { questions: string[]; failed: string[] };
  onOpen: (ref: string) => void;
  onOpenDoc: (ref: string) => void;
  onRegister: (kind: RecordKind) => void;
  onDecided: (id: string) => void;
  onClear: () => void;
}) {
  const [made, setMade] = useState<{ kind: PlanDraft['kind']; result: string; record?: RecordKind }[]>([]);
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const act = async (d: PlanDraft, accept: boolean) => {
    setBusy(d.id);
    setError('');
    try {
      if (accept) {
        const r = await api.acceptPlanDraft(projectKey, d.id);
        setMade((before) => [...before, { ...r, record: d.kind === 'record' ? d.payload.record : undefined }]);
      } else await api.rejectPlanDraft(projectKey, d.id);
      onDecided(d.id);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy('');
    }
  };
  const show = (m: (typeof made)[number]) => {
    if (m.kind === 'item') onOpen(m.result);
    else if (m.kind === 'page') onOpenDoc(m.result);
    else if (m.record) onRegister(m.record);
  };
  return (
    <section className="tile plan-drafts" aria-label="AI drafts">
      <h3><Icon name="sparkle" /> {drafts.length ? `${plural(drafts.length, 'AI draft')} to review` : 'AI drafts'}</h3>
      {made.length > 0 && (
        <p className="plan-made">
          Added {made.map((m) => (m.kind === 'case' ? <span key={m.result} className="mono">{m.result}</span> : <button key={m.result} className="link mono" onClick={() => show(m)}>{m.result}</button>))}
        </p>
      )}
      {error && <p className="error">{error}</p>}
      {notes.failed.map((f) => <p key={f} className="warn-box">{f}</p>)}
      {notes.questions.length > 0 && (
        <div className="warn-box">
          <b>The model could not tell</b>
          <ul>{notes.questions.map((q) => <li key={q}>{q}</li>)}</ul>
          <button type="button" className="link" onClick={onClear}>Hide</button>
        </div>
      )}
      <div className="plan-draft-cols">
        {AREAS.map(([area, label]) => {
          const list = drafts.filter((d) => d.area === area);
          return list.length > 0 && (
            <div key={area}>
              <h4>{label} <span className="meta">{list.length}</span></h4>
              {(all ? list : list.slice(0, SHOWN)).map((d) => (
                <article key={d.id} className="plan-draft">
                  <span className="plan-draft-kind">{kindOf(d)}</span>
                  <b>{d.payload.title}</b>
                  {d.payload.why && <p className="meta">{d.payload.why}</p>}
                  <details><summary>See the draft</summary><Body d={d} /></details>
                  <div className="plan-draft-actions">
                    <button className="primary" disabled={!!busy || !d.canAccept} title={d.canAccept ? undefined : 'Your role in this project can’t add this'} onClick={() => act(d, true)}>Accept</button>
                    <button disabled={!!busy} onClick={() => act(d, false)}>Dismiss</button>
                  </div>
                </article>
              ))}
            </div>
          );
        })}
      </div>
      {AREAS.some(([a]) => drafts.filter((d) => d.area === a).length > SHOWN) && (
        <button className="link" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${drafts.length} drafts`}</button>
      )}
    </section>
  );
}

function Body({ d }: { d: PlanDraft }) {
  if (d.kind === 'record') {
    const { record, details, description } = d.payload;
    return (
      <>
        {description && <p>{description}</p>}
        <dl>
          {registerOf(record).fields.filter((f) => details[f.name] !== undefined).map((f) => (
            <div key={f.name}><dt>{f.label}</dt><dd>{say(record, details, f.name)}</dd></div>
          ))}
        </dl>
      </>
    );
  }
  if (d.kind === 'item') {
    return (
      <>
        {d.payload.parent && <p className="meta">Under {d.payload.parent}</p>}
        {d.payload.description && <p>{d.payload.description}</p>}
        {d.payload.criteria.length > 0 && <ul>{d.payload.criteria.map((c) => <li key={c}>{c}</li>)}</ul>}
      </>
    );
  }
  if (d.kind === 'page') return <Markdown source={d.payload.markdown} className="plan-draft-page" />;
  const { risk, item, preconditions, steps } = d.payload;
  return (
    <>
      {(risk || item) && <p className="meta">For {[risk, item].filter(Boolean).join(' and ')}</p>}
      {preconditions && <p>Before: {preconditions}</p>}
      <ol>{steps.map((s, n) => <li key={n}>{s.action}<br /><span className="meta">Expect: {s.expected}</span></li>)}</ol>
    </>
  );
}
