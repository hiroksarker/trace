import { locale, tr } from '../i18n';
import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Api, Member, Project, ReleaseDetail, ReleaseEvent, ReleaseFields, ReleaseItem } from '../api';
import { Icon } from '../icons';
import { Markdown } from '../Markdown';
import { ago } from '../Notifications';
import { ReleaseDialog } from '../ReleaseList';
import { Avatar, copyText, Menu, personName, Section, type TicketEnv, useTicketHooks } from '../ticket/bits';
import { TextEditor } from '../ticket/TextEditor';
import '../ticket/ticket.css';
import { NotesDialog, ReleaseItDialog } from './Dialogs';
import { ReadinessTab } from './ReadinessTab';
import { RelatedWork } from './RelatedWork';
import { Approvers, DetailsCard, ProgressCard } from './Side';
import { WorkItems } from './WorkItems';
import './release.css';

type Tab = 'items' | 'history' | 'readiness';
const TABS: { id: Tab; label: string }[] = [{ id: 'items', label: tr('Work items') }, { id: 'history', label: tr('History') }, { id: 'readiness', label: tr('Readiness') }];

/**
 * One release, laid out as Jira's: its own section, related work and work items on the left; stage,
 * people, approvers and progress on the right. Trace's readiness score and brief have their own tab.
 */
export function ReleasePage({ api, project, id, onRelease, onProject, meId, canManage, canEditItems, onOpen, onOpenDoc, onChanged, refresh }: {
  api: Api; project: Project; id: string; onRelease: (id: string) => void; onProject: (key: string) => void; meId: string;
  canManage: boolean; canEditItems: boolean; onOpen: (ref: string) => void; onOpenDoc: (ref: string) => void;
  /** The project's own data changed, such as a release's name. */
  onChanged: () => void; refresh: number;
}) {
  const [release, setRelease] = useState<ReleaseDetail | null>(null);
  const [items, setItems] = useState<ReleaseItem[] | null>(null);
  const [history, setHistory] = useState<ReleaseEvent[] | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [aiReady, setAiReady] = useState(false);
  const [tab, setTab] = useState<Tab>('items');
  const [side, setSide] = useState(() => localStorage.getItem('trace.release.side') !== 'shut');
  const [categories, setCategories] = useState<string[]>([]);
  const [adding, setAdding] = useState(false);
  const [dialog, setDialog] = useState<'notes' | 'release' | 'edit' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');

  const load = useCallback(async () => {
    try {
      const [r, list] = await Promise.all([api.release(id), api.releaseItems(id)]);
      // A shared link can be to a release of another project than the one that was open.
      if (r.project.key !== project.key) return onProject(r.project.key);
      setRelease(r);
      setItems(list);
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }, [api, id, project.key, onProject]);
  useEffect(() => void load(), [load, refresh]);
  useEffect(() => {
    api.members().then(setMembers, () => setMembers([]));
    api.aiSettings().then((s) => setAiReady(!!s?.configured), () => setAiReady(false));
  }, [api]);
  // History is read when it is looked at, and again after each change.
  useEffect(() => {
    if (tab === 'history') api.releaseHistory(id).then(setHistory, (e) => setError((e as Error).message));
  }, [api, id, tab, release]);

  const run = useCallback(async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      await fn();
      await load();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }, [load]);
  const save = async (f: ReleaseFields) => {
    const ok = await run(() => api.updateRelease(project.key, id, f));
    if (ok && (f.name !== undefined || f.released !== undefined || f.archived !== undefined)) onChanged();
    return ok;
  };

  const words = useMemo(() => (release ? { refs: release.refs, links: release.targets } : null), [release]);
  const hooks = useTicketHooks(api, `${project.key}-0`, words, meId, onOpen, onOpenDoc);

  if (!release || !items) {
    return (
      <div className="rp">
        <Crumbs project={project} name="" onBack={() => onRelease('')} />
        {error ? <p className="error">{error}</p> : <p className="meta">Loading the release…</p>}
      </div>
    );
  }
  const say = (t: string) => (setNote(t), setTimeout(() => setNote(''), 2000));
  // The editor is the ticket's; a release holds no files, so it offers none.
  const env: TicketEnv = {
    api, itemRef: `${project.key}-0`, projectKey: project.key, meId, canEdit: false, canComment: false, canAdmin: false, members, hooks, aiReady, onOpenItem: onOpen, run, busy,
  };
  const showCategory = (c: string) => {
    setTab('items');
    setCategories([c]);
  };

  return (
    <div className={`rp${side ? '' : ' no-side'}`}>
      <div className="rp-main">
        <Crumbs project={project} name={release.name} onBack={() => onRelease('')} />
        <div className="rp-head">
          <Name name={release.name} canManage={canManage} onSave={(name) => save({ name })} />
          <span className="rp-head-actions">
            {note && <span className="tk-note" role="status">{note}</span>}
            {canManage && release.status === 'unreleased' && <button className="primary" onClick={() => setDialog('release')}>Release</button>}
            <button onClick={() => setDialog('notes')}>Release notes</button>
            <Menu label="More release actions" icon="more" right>
              {(close) => (
                <>
                  <button onClick={() => (close(), void copyText(window.location.href).then((ok) => ok && say(tr('Link copied'))))}>Copy link</button>
                  {canManage && <button onClick={() => (close(), setDialog('edit'))}>Edit</button>}
                  {canManage && release.status === 'released' && <button onClick={() => (close(), void save({ released: false }))}>Unrelease</button>}
                  {canManage && <button onClick={() => (close(), void save({ archived: !release.archived }))}>{release.archived ? 'Unarchive' : 'Archive'}</button>}
                </>
              )}
            </Menu>
            <button
              className="ghost icon-only" aria-label={side ? 'Hide details' : 'Show details'} title={side ? 'Hide details' : 'Show details'} aria-expanded={side}
              onClick={() => (localStorage.setItem('trace.release.side', side ? 'shut' : 'open'), setSide(!side))}
            >
              <Icon name="chevron" className={side ? 'rp-right' : 'rp-left'} />
            </button>
          </span>
        </div>
        {error && <p className="error" role="alert">{error}</p>}

        <OwnSection env={env} section={release.section} canManage={canManage} onSave={save} />
        <RelatedWork api={api} releaseId={id} links={release.links} canManage={canManage} busy={busy} run={run} />

        <div className="rp-tabs">
          <div role="tablist" aria-label="Release">
            {TABS.map((t) => <button key={t.id} role="tab" aria-selected={tab === t.id} className={tab === t.id ? 'on' : ''} onClick={() => setTab(t.id)}>{t.label}</button>)}
          </div>
          {canEditItems && tab === 'items' && <button className="ghost" onClick={() => setAdding(!adding)}><Icon name="plus" /> Add work items</button>}
        </div>
        {tab === 'items' && (
          <WorkItems
            api={api} projectKey={project.key} releaseId={id} items={items} canEdit={canEditItems} adding={adding} onAdding={setAdding}
            filter={categories} onFilter={setCategories} onOpen={onOpen} run={run}
          />
        )}
        {tab === 'history' && <History events={history} onOpen={onOpen} />}
        {tab === 'readiness' && <ReadinessTab api={api} projectKey={project.key} releaseId={id} canManage={canManage} onOpen={onOpen} />}
      </div>
      {side && (
        <aside className="rp-side" aria-label="Release details">
          <DetailsCard release={release} members={members} canManage={canManage} busy={busy} onSave={save} />
          <Approvers
            approvers={release.approvers} members={members} meId={meId} canManage={canManage} busy={busy}
            onAdd={(userId) => void run(() => api.addApprover(id, userId))} onRemove={(userId) => void run(() => api.removeApprover(id, userId))}
            onDecide={(status, text) => run(() => api.decideRelease(id, status, text))}
          />
          <ProgressCard release={release} aiReady={aiReady} hooks={hooks} onSummarize={(useAi) => api.summarizeRelease(id, useAi)} onPick={showCategory} />
        </aside>
      )}
      {dialog === 'notes' && (
        <NotesDialog api={api} project={project} release={release} items={items} canWriteDocs={canEditItems} onOpenDoc={onOpenDoc} onClose={() => setDialog(null)} />
      )}
      {dialog === 'release' && (
        <ReleaseItDialog project={project} release={release} busy={busy} onClose={() => setDialog(null)} onRelease={(f) => void save(f).then((ok) => ok && (setDialog(null), say(tr('Released'))))} />
      )}
      {dialog === 'edit' && (
        <ReleaseDialog
          api={api} projectKey={project.key} release={release} onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            void load();
            onChanged();
          }}
        />
      )}
    </div>
  );
}

const Crumbs = ({ project, name, onBack }: { project: Project; name: string; onBack: () => void }) => (
  <nav className="rp-crumbs" aria-label="Breadcrumb">
    <span>{project.name}</span> / <button className="link" onClick={onBack}>Releases</button>{name && <> / <span>{name}</span></>}
  </nav>
);

/** The release's name, renamed by clicking it. */
function Name({ name, canManage, onSave }: { name: string; canManage: boolean; onSave: (name: string) => Promise<boolean> }) {
  const [draft, setDraft] = useState<string | null>(null);
  if (draft === null) return <h1>{canManage ? <button title="Rename" onClick={() => setDraft(name)}>{name}</button> : name}</h1>;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const next = draft.trim();
    if (!next || next === name) return setDraft(null);
    void onSave(next).then((ok) => ok && setDraft(null));
  };
  return (
    <form className="rp-rename" onSubmit={submit}>
      <input autoFocus aria-label="Release name" value={draft} maxLength={120} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setDraft(null)} />
      <button className="primary">Save</button>
      <button type="button" onClick={() => setDraft(null)}>Cancel</button>
    </form>
  );
}

/** The page's own part: a heading and text of the team's choosing. */
function OwnSection({ env, section, canManage, onSave }: {
  env: TicketEnv; section: ReleaseDetail['section']; canManage: boolean; onSave: (f: ReleaseFields) => Promise<boolean>;
}) {
  const [editing, setEditing] = useState(false);
  const title = useRef<HTMLInputElement>(null);
  if (!canManage && !section.title && !section.body) return null;
  if (editing) {
    return (
      <section className="rp-own editing" aria-label="Section">
        <input ref={title} defaultValue={section.title} maxLength={120} aria-label="Section name" placeholder="Give this section a name" />
        <TextEditor
          env={env} initial={section.body} placeholder="Add your own text here! You can use rich text, hyperlinks, dates, emojis, and more." saveLabel="Save"
          onCancel={() => setEditing(false)}
          onSave={async (body) => {
            const ok = await onSave({ sectionTitle: title.current?.value.trim() ?? '', sectionBody: body });
            if (ok) setEditing(false);
            return ok;
          }}
        />
      </section>
    );
  }
  return (
    <Section
      id="rp-own" title={section.title || (section.body ? 'About this release' : 'Give this section a name')} className="rp-own"
      actions={canManage && <button className="ghost icon-only" aria-label="Edit section" title="Edit section" onClick={() => setEditing(true)}><Icon name="edit" /></button>}
    >
      {section.body ? <Markdown source={section.body} hooks={env.hooks} />
        : canManage ? <button className="rp-own-empty" onClick={() => setEditing(true)}>Add your own text here! You can use rich text, hyperlinks, dates, emojis, and more.</button> : null}
    </Section>
  );
}

function History({ events, onOpen }: { events: ReleaseEvent[] | null; onOpen: (ref: string) => void }) {
  if (!events) return <p className="meta">Loading the history…</p>;
  if (!events.length) return <p className="meta">Nothing has changed since this release was made.</p>;
  return (
    <ul className="rp-history">
      {events.map((e) => (
        <li key={e.id}>
          <Avatar name={e.actor} size={28} />
          <div>
            <p>
              <b>{personName(e.actor)}</b>{' '}
              {e.ref ? <>{e.text} <button className="link" onClick={() => onOpen(e.ref!)}>{e.ref}</button> {e.title}</> : e.text || `changed the ${e.changes.map((c) => c.field.toLowerCase()).join(', ')}`}
              <span className="meta" title={new Date(e.at).toLocaleString(locale)}> · {ago(e.at)}</span>
            </p>
            {e.changes.filter((c) => c.from || c.to).map((c) => (
              <p key={c.field} className="meta">{c.field}: {c.from ?? 'None'} <Icon name="arrow" /> {c.to ?? 'None'}</p>
            ))}
          </div>
        </li>
      ))}
    </ul>
  );
}
