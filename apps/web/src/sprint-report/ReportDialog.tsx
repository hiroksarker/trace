import { tr } from '../i18n';
import { useEffect, useState } from 'react';
import type { Api, Member, ReportColumn, ReportSettings, SprintReportPage, SprintTeam } from '../api';
import { MultiPick } from '../Pickers';
import { COLUMN_LABELS, SECTION_LABELS } from './model';

const BLANK = { name: '', members: [] as string[], matchBy: 'assignee' as SprintTeam['matchBy'], query: '', capacity: '', setAside: false };
type Draft = typeof BLANK & { id?: string };
const draftOf = (t: SprintTeam): Draft => ({
  id: t.id, name: t.name, members: t.members.map((m) => m.id), matchBy: t.matchBy, query: t.query, capacity: t.capacity === null ? '' : String(t.capacity), setAside: t.setAside,
});

/** Who the teams are, and what every report shows. */
export function ReportDialog({ api, projectKey, page, tab, onTab, onClose }: {
  api: Api;
  projectKey: string;
  page: SprintReportPage;
  tab: 'teams' | 'report';
  onTab: (t: 'teams' | 'report') => void;
  onClose: () => void;
}) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [onClose]);
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal sr-dialog" role="dialog" aria-label="Teams and layout">
        <h2>Teams and layout</h2>
        <div className="seg" role="tablist">
          <button role="tab" aria-selected={tab === 'teams'} className={tab === 'teams' ? 'on' : ''} onClick={() => onTab('teams')}>Teams</button>
          <button role="tab" aria-selected={tab === 'report'} className={tab === 'report' ? 'on' : ''} onClick={() => onTab('report')}>What the report shows</button>
        </div>
        {tab === 'teams' ? <Teams api={api} projectKey={projectKey} page={page} onClose={onClose} /> : <Layout api={api} projectKey={projectKey} page={page} onClose={onClose} />}
      </div>
    </div>
  );
}

function Teams({ api, projectKey, page, onClose }: { api: Api; projectKey: string; page: SprintReportPage; onClose: () => void }) {
  const [teams, setTeams] = useState(page.teams);
  const [members, setMembers] = useState<Member[]>([]);
  const [draft, setDraft] = useState<Draft | null>(page.teams.length ? null : BLANK);
  const [removing, setRemoving] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.members().then(setMembers, (e) => setError((e as Error).message));
  }, [api]);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  };
  const save = () => run(async () => {
    if (!draft) return;
    const { id, capacity, ...rest } = draft;
    const body = { ...rest, capacity: capacity.trim() === '' ? null : Number(capacity) };
    const saved = id ? await api.updateTeam(projectKey, id, body) : await api.createTeam(projectKey, body);
    setTeams((all) => (id ? all.map((t) => (t.id === id ? saved : t)) : [...all, saved]));
    setDraft(null);
  });
  const remove = (t: SprintTeam) => run(async () => {
    await api.removeTeam(projectKey, t.id);
    setTeams((all) => all.filter((x) => x.id !== t.id));
    setRemoving('');
  });

  return (
    <>
      <p className="meta">A ticket is a team's when one of its people has it, or when the team's filter finds it.</p>
      {teams.length > 0 && (
        <ul className="sr-team-list">
          {teams.map((t) => (
            <li key={t.id}>
              <div>
                <b>{t.name}</b>
                <span className="meta">
                  {[t.members.length ? t.members.map((m) => m.name).join(', ') : '', t.query, tr(t.capacity === null ? 'capacity from velocity' : `${t.capacity} points a sprint`)].filter(Boolean).join(' · ')}
                </span>
              </div>
              {removing === t.id ? (
                <>
                  <button className="danger-link" disabled={busy} onClick={() => void remove(t)}>Remove {t.name}</button>
                  <button className="link" onClick={() => setRemoving('')}>Keep</button>
                </>
              ) : (
                <>
                  <button className="link" onClick={() => setDraft(draftOf(t))}>Edit</button>
                  <button className="link" onClick={() => setRemoving(t.id)}>Remove</button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {draft && (
        <form className="sr-team-form" onSubmit={(e) => (e.preventDefault(), void save())}>
          <label>
            Team name
            <input value={draft.name} maxLength={60} required autoFocus placeholder="Full stack" onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
          </label>
          <div className="sr-field">
            <span>People</span>
            <MultiPick label="People" none="Nobody" options={members.map((m) => ({ id: m.id, name: m.name }))} value={draft.members} onChange={(members) => setDraft({ ...draft, members })} />
          </div>
          <label>
            Their work is
            <select value={draft.matchBy} onChange={(e) => setDraft({ ...draft, matchBy: e.target.value as SprintTeam['matchBy'] })}>
              <option value="assignee">the tickets they are assigned</option>
              <option value="qa">the tickets they test (QA assignee)</option>
            </select>
          </label>
          <label>
            <span>Also tickets matching <span className="meta">(optional)</span></span>
            <input className="mono" value={draft.query} maxLength={2000} placeholder="component = Payments" onChange={(e) => setDraft({ ...draft, query: e.target.value })} />
          </label>
          <label>
            <span>Points it can take in a sprint <span className="meta">(empty: its velocity)</span></span>
            <input type="number" min={0} max={9999} step={0.5} value={draft.capacity} onChange={(e) => setDraft({ ...draft, capacity: e.target.value })} />
          </label>
          <label className="sr-check">
            <input type="checkbox" checked={draft.setAside} onChange={(e) => setDraft({ ...draft, setAside: e.target.checked })} />
            Set aside {page.settings.bugTarget}% for production bugs and {page.settings.unplannedTarget}% for unplanned work
          </label>
          <div className="sr-form-actions">
            <button className="primary" disabled={busy || !draft.name.trim()}>{draft.id ? 'Save team' : 'Add team'}</button>
            <button type="button" onClick={() => setDraft(null)}>Cancel</button>
          </div>
        </form>
      )}
      {!draft && <button className="sr-add" onClick={() => setDraft(BLANK)}>Add a team</button>}
      {error && <p className="error">{error}</p>}
      <div className="modal-actions"><span className="spacer" /><button className="primary" onClick={onClose}>Done</button></div>
    </>
  );
}

function Layout({ api, projectKey, page, onClose }: { api: Api; projectKey: string; page: SprintReportPage; onClose: () => void }) {
  const [s, setS] = useState<ReportSettings>(page.settings);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const swap = (i: number, j: number) => {
    const sections = [...s.sections];
    [sections[i], sections[j]] = [sections[j], sections[i]];
    setS({ ...s, sections });
  };
  const save = async () => {
    setBusy(true);
    setError('');
    try {
      await api.saveReportSettings(projectKey, s);
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  const percent = (key: 'bugTarget' | 'unplannedTarget', label: string) => (
    <label>
      {label}
      <input type="number" min={0} max={100} required value={s[key]} onChange={(e) => setS({ ...s, [key]: Number(e.target.value) })} />
    </label>
  );
  return (
    <form className="sr-layout" onSubmit={(e) => (e.preventDefault(), void save())}>
      <div className="sr-field">
        <span>Sections, in order</span>
        <ul className="sr-sections">
          {s.sections.map((x, i) => (
            <li key={x.id}>
              <label className="sr-check">
                <input type="checkbox" checked={x.on} onChange={() => setS({ ...s, sections: s.sections.map((y) => (y.id === x.id ? { ...y, on: !y.on } : y)) })} />
                {SECTION_LABELS[x.id]}
              </label>
              <button type="button" className="icon-btn" disabled={i === 0} aria-label={`Move ${SECTION_LABELS[x.id]} up`} onClick={() => swap(i, i - 1)}>↑</button>
              <button type="button" className="icon-btn" disabled={i === s.sections.length - 1} aria-label={`Move ${SECTION_LABELS[x.id]} down`} onClick={() => swap(i, i + 1)}>↓</button>
            </li>
          ))}
        </ul>
      </div>
      <div className="sr-field">
        <span>Ticket columns</span>
        <div className="sr-columns">
          {(Object.keys(COLUMN_LABELS) as ReportColumn[]).map((c) => (
            <label key={c} className="sr-check">
              <input type="checkbox" checked={s.columns.includes(c)} onChange={() => setS({ ...s, columns: s.columns.includes(c) ? s.columns.filter((x) => x !== c) : [...s.columns, c] })} />
              {COLUMN_LABELS[c]}
            </label>
          ))}
        </div>
      </div>
      <div className="sr-three">
        <label>
          Velocity averages
          <select value={s.velocityWindow} onChange={(e) => setS({ ...s, velocityWindow: Number(e.target.value) })}>
            {[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n === 1 ? 'the last sprint' : `the last ${n} sprints`}</option>)}
          </select>
        </label>
        {percent('bugTarget', tr('Production bugs under (%)'))}
        {percent('unplannedTarget', tr('Unplanned work under (%)'))}
      </div>
      <label>
        A production bug is
        <input className="mono" value={s.bugQuery} maxLength={2000} placeholder="type = bug AND label = production" onChange={(e) => setS({ ...s, bugQuery: e.target.value })} />
        <span className="hint">A search over {projectKey}'s work. Every other bug counts as planned or unplanned work.</span>
      </label>
      {error && <p className="error">{error}</p>}
      <div className="modal-actions">
        <span className="spacer" />
        <button type="button" onClick={onClose}>Cancel</button>
        <button className="primary" disabled={busy}>Save</button>
      </div>
    </form>
  );
}
