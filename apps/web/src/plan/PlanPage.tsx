import { locale, tr } from '../i18n';
import { useCallback, useEffect, useState } from 'react';
import { can, type Api, type PlanArea, type PlanDraft, type PlanProcess, type Project, type ProjectPlan, type RecordKind } from '../api';
import { Icon } from '../icons';
import type { View } from '../engine/pages';
import { Drafts } from './Drafts';
import { date, Dialog, plural } from './shared';

const AREAS: { id: PlanArea; label: string; icon: string }[] = [
  { id: 'work', label: tr('Work'), icon: 'board' }, { id: 'docs', label: tr('Wiki'), icon: 'doc' }, { id: 'tests', label: tr('Test Management'), icon: 'runs' },
];
const STATE = { done: tr('Done'), partly: tr('Started'), missing: tr('To do'), not_needed: tr('Not needed'), elsewhere: tr('Done elsewhere') } as const;
const STATE_ICON = { done: 'check', partly: 'progress', missing: 'open', not_needed: 'close', elsewhere: 'check' } as const;
const OPENS: Partial<Record<PlanProcess['view'], string>> = {
  registers: tr('Registers'), budget: tr('Budget'), backlog: tr('Backlog'), board: tr('Board'), roadmap: tr('Roadmap'), release: tr('Releases'), summary: tr('Summary'), flow: tr('Flow report'),
  runs: tr('Test runs'), cases: tr('Test cases'), plans: tr('Test plans'), reports: tr('Test reports'), docs: tr('Wiki'),
};

/**
 * The project plan: the PMBOK Guide's forty processes, where the project stands on each and what to do next.
 * Trace reads the state from the project's own tickets, pages and tests; nobody ticks a box.
 */
export function PlanPage({ api, project, onOpen, onOpenDoc, onView, onRegister, refresh }: {
  api: Api;
  project: Project;
  onOpen: (ref: string) => void;
  onOpenDoc: (ref: string) => void;
  onView: (v: View) => void;
  onRegister: (kind: RecordKind) => void;
  refresh: number;
}) {
  const key = project.key;
  const canEdit = can(project, 'edit_items');
  const canManage = can(project, 'manage_plan');
  const [plan, setPlan] = useState<ProjectPlan | null>(null);
  const [drafts, setDrafts] = useState<PlanDraft[]>([]);
  const [notes, setNotes] = useState<{ questions: string[]; failed: string[] }>({ questions: [], failed: [] });
  const [area, setArea] = useState<PlanArea | ''>('');
  const [group, setGroup] = useState<'domain' | 'focus'>('domain');
  const [todo, setTodo] = useState(false);
  const [dialog, setDialog] = useState<'baseline' | 'draft' | PlanProcess | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(() => {
    api.projectPlan(key).then(setPlan, (e) => setError((e as Error).message));
    if (canEdit) api.planDrafts(key).then((r) => setDrafts(r.drafts), () => {});
  }, [api, key, canEdit]);
  // The project is read again after every live change in it, so the plan is too.
  useEffect(load, [load, project, refresh]);

  if (!plan) return error ? <p className="error">{error}</p> : <p className="meta">Loading…</p>;

  const open = (p: PlanProcess) => {
    const page = p.view === 'docs' && plan.pages.find((x) => x.kind === p.doc)?.page;
    if (page) onOpenDoc(page.ref);
    else if (p.view === 'registers') onRegister(p.register ?? 'risk');
    else onView(p.view);
  };
  const write = async (kind: string) => {
    setBusy(kind);
    setError('');
    try {
      onOpenDoc((await api.writePlanPage(key, kind)).ref);
    } catch (e) {
      setError((e as Error).message);
      setBusy('');
    }
  };
  const missingPage = (p: PlanProcess) => (p.doc && !plan.pages.find((x) => x.kind === p.doc)?.page ? plan.pages.find((x) => x.kind === p.doc) : undefined);

  const shown = plan.processes.filter((p) => (!area || p.area === area) && (!todo || p.state === 'missing' || p.state === 'partly'));
  const groups = group === 'domain'
    ? plan.domains.map((d) => ({ ...d, list: shown.filter((p) => p.domain === d.id) }))
    : plan.focusAreas.map((f) => ({ ...f, id: f.name, about: '', list: shown.filter((p) => p.focus === f.name) }));
  const order = plan.focusAreas.map((f) => f.name);
  // One page can serve several processes, so each step shows once.
  const next = shown.filter((p) => p.next.length && (p.view !== 'budget' || canManage)).sort((a, b) => order.indexOf(a.focus) - order.indexOf(b.focus))
    .filter((p, n, all) => all.findIndex((x) => x.next[0] === p.next[0]) === n).slice(0, 5);
  const start = (p: PlanProcess) => {
    const page = missingPage(p);
    if (page && canEdit && p.next[0].startsWith('Write the ')) void write(page.kind);
    else open(p);
  };
  const t = plan.total;

  return (
    <div className="tm-page plan">
      <div className="plan-head">
        <p className="meta">
          The 40 processes of the PMBOK Guide (8th edition), and what this project has for each. Trace works it out from your tickets, pages and tests.
        </p>
        <div className="plan-actions">
          {canManage && <button onClick={() => setDialog('baseline')}>Save baseline</button>}
          {canEdit && <button className="primary" onClick={() => setDialog('draft')}><Icon name="sparkle" /> Draft with AI</button>}
        </div>
      </div>
      {error && <p className="error">{error}</p>}

      <section className="tile plan-total" aria-label="Where the plan stands">
        <b>{t.percent}%</b>
        <div>
          <div className="plan-bar" role="img" aria-label={`${t.done} done, ${t.partly} started, ${t.missing} to do, ${t.leftOut} not needed`}>
            <i className="done" style={{ flex: t.done }} /><i className="partly" style={{ flex: t.partly }} /><i className="missing" style={{ flex: t.missing }} />
          </div>
          <p>
            <span className="plan-key done" /> {t.done} done <span className="plan-key partly" /> {t.partly} started <span className="plan-key missing" /> {t.missing} to do
            {t.leftOut > 0 && <span className="meta">{t.leftOut} not needed here</span>}
          </p>
        </div>
      </section>

      {canEdit && (drafts.length > 0 || notes.questions.length > 0 || notes.failed.length > 0) && (
        <Drafts
          api={api} projectKey={key} drafts={drafts} notes={notes} onOpen={onOpen} onOpenDoc={onOpenDoc} onRegister={onRegister}
          onDecided={(id) => (setDrafts((all) => all.filter((d) => d.id !== id)), load())} onClear={() => setNotes({ questions: [], failed: [] })}
        />
      )}

      <div className="plan-filter">
        <div className="seg" role="group" aria-label="Where it is done">
          <button className={area ? '' : 'on'} aria-pressed={!area} onClick={() => setArea('')}>All</button>
          {AREAS.map((a) => (
            <button key={a.id} className={area === a.id ? 'on' : ''} aria-pressed={area === a.id} onClick={() => setArea(a.id)}>{a.label}</button>
          ))}
        </div>
        <label className="plan-check"><input type="checkbox" checked={todo} onChange={(e) => setTodo(e.target.checked)} /> Only what is left</label>
        <span className="spacer" />
        <label className="meta">
          Group by{' '}
          <select value={group} onChange={(e) => setGroup(e.target.value as 'domain')}>
            <option value="domain">Domain</option>
            <option value="focus">Focus area</option>
          </select>
        </label>
      </div>

      <div className="tm-cols">
        <div>
          {groups.filter((g) => g.list.length).map((g) => (
            <section key={g.id} className="tile plan-group">
              <h3>
                {tr(g.name)} <span className="meta">{g.done} of {g.total - g.leftOut} done</span>
              </h3>
              {g.about && <p className="meta">{g.about}</p>}
              <ul>
                {g.list.map((p) => {
                  const page = missingPage(p);
                  const where = AREAS.find((a) => a.id === p.area)!;
                  return (
                    <li key={p.id} className={`plan-process ${p.state}`}>
                      <span className={`plan-state ${p.state}`} title={STATE[p.state]}><Icon name={STATE_ICON[p.state]} /></span>
                      <div>
                        <b>{p.name}</b> <span className="plan-area"><Icon name={where.icon} /> {where.label}</span>
                        <p>{p.about}</p>
                        {p.tailoring && <p className="plan-have">{STATE[p.state]}: {p.tailoring.reason}</p>}
                        {!p.tailoring && p.have.length > 0 && <p className="plan-have">{p.have.join(' · ')}</p>}
                        {p.next.length > 0 && <p className="plan-next">{p.next.join(' · ')}</p>}
                      </div>
                      <div className="plan-row-actions">
                        {canEdit && page && !p.tailoring && (
                          <button disabled={!!busy} title={`Fills in "${page.name}" from this project's data`} onClick={() => write(page.kind)}>
                            {busy === page.kind ? 'Writing…' : 'Write the page'}
                          </button>
                        )}
                        {!(p.view === 'docs' && page) && (p.view !== 'budget' || canManage) && (
                          <button onClick={() => open(p)}>Open {OPENS[p.view]}</button>
                        )}
                        {canManage && <button className="link" onClick={() => setDialog(p)}>{p.tailoring ? 'Change' : 'Not needed?'}</button>}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
          {!shown.length && <section className="tile"><p className="meta">Nothing is left here.</p></section>}
        </div>

        <div>
          {next.length > 0 && (
            <section className="tile">
              <h3>Do next</h3>
              <ol className="plan-todo">
                {next.map((p) => (
                  <li key={p.id}>
                    <button className="link" disabled={!!busy} onClick={() => start(p)}>{p.next[0]}</button>
                    <span className="meta">{p.name}</span>
                  </li>
                ))}
              </ol>
            </section>
          )}
          <section className="tile">
            <h3>Plan pages</h3>
            <ul className="plan-pages">
              {plan.pages.map((p) => (
                <li key={p.kind}>
                  <div>
                    {p.page ? <button className="link" onClick={() => onOpenDoc(p.page!.ref)}>{p.page.title}</button> : <b>{p.name}</b>}
                    <span className="meta">{p.page ? `Updated ${date(p.page.updatedAt)}` : p.about}</span>
                  </div>
                  {!p.page && canEdit && <button disabled={!!busy} aria-label={`Write the ${p.name}`} onClick={() => write(p.kind)}>{busy === p.kind ? 'Writing…' : 'Write'}</button>}
                </li>
              ))}
            </ul>
          </section>
          <Baseline plan={plan} onOpen={onOpen} />
        </div>
      </div>

      {dialog === 'baseline' && (
        <BaselineDialog onClose={() => setDialog(null)} onSave={async (note) => (setPlan(await api.saveBaseline(key, note)), setDialog(null))} />
      )}
      {dialog === 'draft' && (
        <DraftDialog
          api={api} projectKey={key} only={area}
          onClose={() => setDialog(null)}
          onDone={(r) => {
            setDrafts(r.drafts);
            setNotes({ questions: r.questions, failed: r.failed.map((f) => `${AREAS.find((a) => a.id === f.area)!.label}: ${f.message}`) });
            setDialog(null);
          }}
        />
      )}
      {dialog && typeof dialog === 'object' && (
        <TailorDialog process={dialog} onClose={() => setDialog(null)} onSave={async (choice, reason) => (setPlan(await api.tailorProcess(key, dialog.id, choice, reason)), setDialog(null))} />
      )}
    </div>
  );
}

function Baseline({ plan, onOpen }: { plan: ProjectPlan; onOpen: (ref: string) => void }) {
  const b = plan.baseline;
  if (!b) {
    return (
      <section className="tile">
        <h3>Baseline</h3>
        <p className="meta">Once the plan is agreed, save it. This then shows the work, dates and points that moved since.</p>
      </section>
    );
  }
  const s = b.since;
  const same = !s.added.count && !s.removed.count && !s.points && !s.dates.length && !s.endsOn && !s.budget;
  const refs = (list: string[]) => list.slice(0, 6).map((r) => <button key={r} className="link mono" onClick={() => onOpen(r)}>{r}</button>);
  return (
    <section className="tile plan-baseline">
      <h3>Since baseline {b.number}</h3>
      <p className="meta">Saved {date(b.created_at)} with {plural(b.items, 'work item')}{b.note ? `: ${b.note}` : ''}</p>
      {same && <p>Nothing has moved.</p>}
      <ul>
        {s.added.count > 0 && <li><b>{s.added.count} added</b> {refs(s.added.refs)}{s.added.count > 6 && <span className="meta">and {s.added.count - 6} more</span>}</li>}
        {/* A deleted ticket has no page to open. */}
        {s.removed.count > 0 && <li><b>{s.removed.count} removed</b> <span className="mono meta">{s.removed.refs.slice(0, 6).join(' ')}</span></li>}
        {s.points !== 0 && <li><b>{s.points > 0 ? '+' : ''}{plural(s.points, 'point')}</b></li>}
        {s.dates.map((d) => <li key={d.name}><b>{d.name}</b> moved from {date(d.from) || 'no date'} to {date(d.to) || 'no date'}</li>)}
        {s.endsOn && <li><b>Project end</b> moved from {date(s.endsOn.from) || 'no date'} to {date(s.endsOn.to) || 'no date'}</li>}
        {s.budget && <li><b>Budget</b> went from {s.budget.from.toLocaleString(locale)} to {s.budget.to.toLocaleString(locale)}</li>}
      </ul>
    </section>
  );
}

/** Runs a dialog's save, showing what went wrong and keeping it open when it did. */
function useSave() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return { busy, error, save };
}

function BaselineDialog({ onClose, onSave }: { onClose: () => void; onSave: (note: string) => Promise<unknown> }) {
  const [note, setNote] = useState('');
  const { busy, error, save } = useSave();
  return (
    <Dialog title="Save a baseline" onClose={onClose} onSubmit={() => save(() => onSave(note.trim()))}>
      <p className="meta">Keeps today’s work items, points, release dates and budget. Later changes are compared with it.</p>
      <label>
        Note (optional)
        <input autoFocus value={note} maxLength={500} placeholder="Agreed with the sponsor" onChange={(e) => setNote(e.target.value)} />
      </label>
      {error && <p className="error">{error}</p>}
      <div className="modal-actions"><span className="spacer" /><button type="button" onClick={onClose}>Cancel</button><button className="primary" disabled={busy}>Save baseline</button></div>
    </Dialog>
  );
}

function TailorDialog({ process, onClose, onSave }: {
  process: PlanProcess;
  onClose: () => void;
  onSave: (choice: 'not_needed' | 'elsewhere' | 'needed', reason?: string) => Promise<unknown>;
}) {
  const [choice, setChoice] = useState<'not_needed' | 'elsewhere'>(process.state === 'elsewhere' ? 'elsewhere' : 'not_needed');
  const [reason, setReason] = useState(process.tailoring?.reason ?? '');
  const { busy, error, save } = useSave();
  return (
    <Dialog title={process.name} onClose={onClose} onSubmit={() => save(() => onSave(choice, reason.trim()))}>
      <p className="meta">Not every project needs every process. Say why, so the next person doesn’t have to ask.</p>
      <div className="plan-choice" role="radiogroup" aria-label="Does this project need it?">
        <label><input type="radio" name="choice" checked={choice === 'not_needed'} onChange={() => setChoice('not_needed')} /> We don’t need it</label>
        <label><input type="radio" name="choice" checked={choice === 'elsewhere'} onChange={() => setChoice('elsewhere')} /> We do it outside Trace</label>
      </div>
      <label>
        {choice === 'elsewhere' ? 'Where' : 'Why'}
        <input autoFocus required value={reason} maxLength={500} placeholder={choice === 'elsewhere' ? 'The finance team’s system' : 'We buy nothing'} onChange={(e) => setReason(e.target.value)} />
      </label>
      {error && <p className="error">{error}</p>}
      <div className="modal-actions">
        {process.tailoring && <button type="button" disabled={busy} onClick={() => save(() => onSave('needed'))}>We need it after all</button>}
        <span className="spacer" />
        <button type="button" onClick={onClose}>Cancel</button>
        <button className="primary" disabled={busy || !reason.trim()}>Save</button>
      </div>
    </Dialog>
  );
}

function DraftDialog({ api, projectKey, only, onClose, onDone }: {
  api: Api;
  projectKey: string;
  only: PlanArea | '';
  onClose: () => void;
  onDone: (r: Awaited<ReturnType<Api['draftPlan']>>) => void;
}) {
  const [areas, setAreas] = useState<PlanArea[]>(only ? [only] : ['work', 'docs', 'tests']);
  const [notes, setNotes] = useState('');
  const { busy, error, save } = useSave();
  const about: Record<PlanArea, string> = {
    work: tr('Risks, stakeholders, assumptions and the tickets that are missing'),
    docs: tr('The plan pages nobody has written yet'),
    tests: tr('Test cases for open risks and untested stories'),
  };
  return (
    <Dialog title="Draft with AI" onClose={onClose} onSubmit={() => save(async () => onDone(await api.draftPlan(projectKey, { areas, notes: notes.trim() })))}>
      <p className="meta">The model reads this project’s tickets, risks, releases and test titles, and drafts what the plan lacks. Nothing is added until you accept it.</p>
      <div className="plan-choice">
        {AREAS.map((a) => (
          <label key={a.id}>
            <input type="checkbox" checked={areas.includes(a.id)} onChange={() => setAreas((v) => (v.includes(a.id) ? v.filter((x) => x !== a.id) : [...v, a.id]))} />
            <span><b>{a.label}</b><span className="meta">{about[a.id]}</span></span>
          </label>
        ))}
      </div>
      <label>
        What should it know that isn’t in Trace? (optional)
        <textarea rows={3} maxLength={4000} value={notes} placeholder="We must go live before the summer sale" onChange={(e) => setNotes(e.target.value)} />
      </label>
      <p className="meta">Budgets and stakeholders are never sent.</p>
      {error && <p className="error">{error}</p>}
      <div className="modal-actions">
        <span className="spacer" />
        <button type="button" onClick={onClose}>Cancel</button>
        <button className="primary" disabled={busy || !areas.length}>{busy ? 'Reading and drafting…' : 'Draft'}</button>
      </div>
    </Dialog>
  );
}
