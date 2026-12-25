import { locale, tr } from '../i18n';
import { type ReactNode, useEffect, useState } from 'react';
import type { Member, ReleaseApprover, ReleaseDetail, ReleaseFields, ReleaseStage } from '../api';
import { Icon } from '../icons';
import { Markdown, type MarkdownHooks } from '../Markdown';
import { longDate } from '../ReleaseList';
import { Avatar, Menu } from '../ticket/bits';

const STAGES: { id: ReleaseStage; label: string }[] = [
  { id: 'planned', label: tr('Planned') }, { id: 'in_progress', label: tr('In progress') }, { id: 'testing', label: tr('Testing') }, { id: 'ready', label: tr('Ready to release') },
];
const STATUS = { unreleased: tr('Unreleased'), released: tr('Released'), archived: tr('Archived') };
const FACES = 4;

const Field = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="rp-field"><span className="rp-label">{label}</span>{children}</div>
);

/** A day that reads as words and becomes a date box when clicked. */
function Day({ label, value, none, min, max, late, disabled, onSave }: {
  label: string; value: string | null; none: string; min?: string | null; max?: string | null; late?: boolean; disabled: boolean; onSave: (v: string | null) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  if (draft === null) {
    return (
      <button className={`rp-value${value ? '' : ' none'}${late ? ' late' : ''}`} disabled={disabled} aria-label={`${label}: ${value ? longDate(value) : none}`} title={late ? 'The release date has passed' : undefined} onClick={() => setDraft(value ?? '')}>
        {value ? longDate(value) : none}
      </button>
    );
  }
  const save = () => {
    setDraft(null);
    if (draft !== (value ?? '')) onSave(draft || null);
  };
  return (
    <input
      type="date" autoFocus aria-label={label} value={draft} min={min ?? undefined} max={max ?? undefined} onChange={(e) => setDraft(e.target.value)} onBlur={save}
      onKeyDown={(e) => (e.key === 'Enter' ? save() : e.key === 'Escape' && setDraft(null))}
    />
  );
}

/** Stage, status, dates, driver, contributors and description, each edited where it stands. */
export function DetailsCard({ release: r, members, canManage, busy, onSave }: {
  release: ReleaseDetail; members: Member[]; canManage: boolean; busy: boolean; onSave: (f: ReleaseFields) => Promise<boolean>;
}) {
  const off = !canManage || busy;
  const [text, setText] = useState<string | null>(null);
  const [everyone, setEveryone] = useState(false);
  const faces = everyone ? r.contributors : r.contributors.slice(0, FACES);
  return (
    <section className="rp-card" aria-label="Details">
      <Field label="Stage">
        <select aria-label="Stage" value={r.status === 'unreleased' ? r.stage : 'over'} disabled={off || r.status !== 'unreleased'} onChange={(e) => void onSave({ stage: e.target.value as ReleaseStage })}>
          {r.status !== 'unreleased' && <option value="over">{STATUS[r.status]}</option>}
          {STAGES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
        </select>
      </Field>
      <Field label="Status"><span><span className={`rel-status ${r.status}`}>{STATUS[r.status]}</span></span></Field>
      <div className="rp-pair">
        <Field label="Start date"><Day label="Start date" value={r.start_date} none="Start date not set" max={r.release_date} disabled={off} onSave={(v) => void onSave({ startDate: v })} /></Field>
        <Field label="Release date"><Day label="Release date" value={r.release_date} none="Release date not set" min={r.start_date} late={r.overdue} disabled={off} onSave={(v) => void onSave({ targetDate: v })} /></Field>
      </div>
      <div className="rp-pair">
        <Field label="Driver">
          <span className="rp-driver">
            <Avatar name={r.driver?.name || r.driver?.email || r.jira_driver} />
            <select aria-label="Driver" value={r.driver?.id ?? ''} disabled={off} title={!r.driver && r.jira_driver ? `${r.jira_driver} drives it in Jira and isn't a member here yet` : undefined} onChange={(e) => void onSave({ driverId: e.target.value || null })}>
              <option value="">{r.jira_driver ?? 'No driver'}</option>
              {members.map((m) => <option key={m.id} value={m.id}>{m.name || m.email}</option>)}
            </select>
          </span>
        </Field>
        <Field label="Contributors">
          <span className="rp-faces">
            {faces.map((c) => <span key={c.id} title={`${c.name}, ${c.items} item${c.items === 1 ? '' : 's'}`}><Avatar name={c.name} /></span>)}
            {!r.contributors.length && <span className="meta">Nobody assigned</span>}
            {r.contributors.length > FACES && (
              <button className="tk-count" aria-expanded={everyone} title={r.contributors.slice(FACES).map((c) => c.name).join(', ')} onClick={() => setEveryone(!everyone)}>
                {everyone ? 'Less' : `+${r.contributors.length - FACES}`}
              </button>
            )}
          </span>
        </Field>
      </div>
      <Field label="Description">
        {text === null ? (
          <button className={`rp-value text${r.description ? '' : ' none'}`} disabled={off} onClick={() => setText(r.description)}>{r.description || 'No description added yet.'}</button>
        ) : (
          <form onSubmit={(e) => (e.preventDefault(), void onSave({ description: text }).then((ok) => ok && setText(null)))}>
            <textarea autoFocus rows={4} maxLength={2000} aria-label="Description" value={text} onChange={(e) => setText(e.target.value)} />
            <div className="rp-buttons">
              <button className="primary" disabled={busy}>Save</button>
              <button type="button" onClick={() => setText(null)}>Cancel</button>
            </div>
          </form>
        )}
      </Field>
    </section>
  );
}

const ANSWER: Record<ReleaseApprover['status'], string> = { pending: tr('Pending'), approved: tr('Approved'), declined: tr('Declined') };

/** Who must agree before it ships. Each answers for themselves. */
export function Approvers({ approvers, members, meId, canManage, busy, onAdd, onRemove, onDecide }: {
  approvers: ReleaseApprover[]; members: Member[]; meId: string; canManage: boolean; busy: boolean;
  onAdd: (id: string) => void; onRemove: (id: string) => void; onDecide: (status: ReleaseApprover['status'], note?: string) => Promise<boolean>;
}) {
  const [adding, setAdding] = useState(false);
  const [asking, setAsking] = useState<'approved' | 'declined' | null>(null);
  const [note, setNote] = useState('');
  const left = members.filter((m) => !approvers.some((a) => a.id === m.id));
  const me = approvers.find((a) => a.id === meId);
  return (
    <section className="rp-card" aria-label="Approvers">
      <div className="rp-card-head">
        <h3>Approvers</h3>
        {canManage && <button className="ghost icon-only" aria-label="Add approver" title="Add approver" onClick={() => setAdding(!adding)}><Icon name="plus" /></button>}
      </div>
      {adding && (
        <select autoFocus aria-label="Pick an approver" value="" disabled={busy} onChange={(e) => e.target.value && (setAdding(false), onAdd(e.target.value))}>
          <option value="">{left.length ? 'Pick a person…' : 'Everyone is an approver already'}</option>
          {left.map((m) => <option key={m.id} value={m.id}>{m.name || m.email}</option>)}
        </select>
      )}
      {!approvers.length && !adding && <p className="meta">Nobody has been asked to approve this release.</p>}
      <ul className="rp-approvers">
        {approvers.map((a) => (
          <li key={a.id}>
            <Avatar name={a.name} size={28} />
            <span className="rp-who">
              <span>{a.name}{a.id === meId && <span className="meta"> (you)</span>}</span>
              {a.note && <span className="meta">{a.note}</span>}
            </span>
            <span className={`rp-answer ${a.status}`} title={a.decided_at ? new Date(a.decided_at).toLocaleString(locale) : undefined}>{ANSWER[a.status]}</span>
            {(canManage || (a.id === meId && a.status !== 'pending')) && (
              <Menu label={`Actions for ${a.name}`} icon="chevron" right>
                {(close) => (
                  <>
                    {a.id === meId && a.status !== 'pending' && <button onClick={() => (close(), void onDecide('pending'))}>Take back my answer</button>}
                    {canManage && <button onClick={() => (close(), onRemove(a.id))}>Remove approver</button>}
                  </>
                )}
              </Menu>
            )}
          </li>
        ))}
      </ul>
      {me?.status === 'pending' && !asking && (
        <div className="rp-buttons">
          <button className="primary" disabled={busy} onClick={() => setAsking('approved')}>Approve</button>
          <button disabled={busy} onClick={() => setAsking('declined')}>Decline</button>
        </div>
      )}
      {me && asking && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void onDecide(asking, note).then((ok) => ok && (setAsking(null), setNote('')));
          }}
        >
          <textarea autoFocus rows={2} maxLength={1000} aria-label="Note" placeholder={asking === 'approved' ? 'Add a note (optional)' : 'What needs to change? (optional)'} value={note} onChange={(e) => setNote(e.target.value)} />
          <div className="rp-buttons">
            <button className="primary" disabled={busy}>{asking === 'approved' ? 'Approve release' : 'Decline release'}</button>
            <button type="button" onClick={() => setAsking(null)}>Cancel</button>
          </div>
        </form>
      )}
    </section>
  );
}

/** Done, in progress and to do as one bar. */
function Bar({ done, doing, total, label }: { done: number; doing: number; total: number; label: string }) {
  const pct = (n: number) => `${total ? (n / total) * 100 : 0}%`;
  return <div className="rel-progress" role="img" aria-label={label}><i className="done" style={{ width: pct(done) }} /><i className="doing" style={{ width: pct(doing) }} /></div>;
}

export function ProgressCard({ release: r, aiReady, hooks, onSummarize, onPick }: {
  release: ReleaseDetail; aiReady: boolean; hooks: MarkdownHooks; onSummarize: (useAi: boolean) => Promise<{ text: string; model: string | null }>;
  /** Shows the items of one status category. */
  onPick: (category: string) => void;
}) {
  const [open, setOpen] = useState(true);
  const [summary, setSummary] = useState<{ text: string; model: string | null } | null>(null);
  const [writing, setWriting] = useState(false);
  const [error, setError] = useState('');
  const { done, inProgress, todo, total } = r.progress;
  const linked = r.links.filter((l) => l.status === 'done').length;
  // A summary is of the release as it was; once the counts move it no longer holds.
  useEffect(() => setSummary(null), [done, inProgress, todo]);
  const write = async () => {
    setWriting(true);
    setError('');
    try {
      setSummary(await onSummarize(aiReady));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setWriting(false);
    }
  };
  const rows = [
    { id: 'done', label: tr('Done'), n: done }, { id: 'in_progress', label: tr('In progress'), n: inProgress }, { id: 'todo', label: tr('To do'), n: todo },
  ];
  return (
    <section className="rp-card" aria-label="Progress">
      <div className="rp-card-head">
        <h3>Progress</h3>
        <button disabled={writing} title={aiReady ? 'Claude writes it from the release\'s work items' : 'From the numbers alone; an admin can add a Claude key under AI settings'} onClick={() => void write()}>
          <Icon name="sparkle" /> {writing ? 'Summarizing…' : 'Summarize release'}
        </button>
      </div>
      {error && <p className="error">{error}</p>}
      {summary && (
        <div className="rp-summary">
          <Markdown source={summary.text} hooks={hooks} />
          <div className="rp-summary-foot meta">
            <span>{summary.model ? 'Written by AI; check it before you share it' : 'Written from the numbers'}</span>
            <button className="link" onClick={() => setSummary(null)}>Hide</button>
          </div>
        </div>
      )}
      <div className="rp-line"><b>Related work</b><span className="meta">{r.links.length ? `${linked} of ${r.links.length} done` : 'None added'}</span></div>
      <Bar done={linked} doing={r.links.filter((l) => l.status === 'in_progress').length} total={r.links.length} label={`${linked} of ${r.links.length} related work done`} />
      <div className="rp-line">
        <b>Work items</b>
        <button className="rp-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>{total ? `${done} of ${total} done` : 'None added'} <Icon name="chevron" className={open ? '' : 'closed'} /></button>
      </div>
      <Bar done={done} doing={inProgress} total={total} label={`${done} done, ${inProgress} in progress, ${todo} to do`} />
      {open && total > 0 && (
        <ul className="rp-legend">
          {rows.map((x) => (
            <li key={x.id}><button onClick={() => onPick(x.id)} title={`Show the ${x.label.toLowerCase()} items`}><i className={x.id} /><b>{x.label}:</b> {x.n} work item{x.n === 1 ? '' : 's'}</button></li>
          ))}
        </ul>
      )}
    </section>
  );
}
