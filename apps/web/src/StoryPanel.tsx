import { tr } from './i18n';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AiSettings, AiText, Api, Component, CustomField, IssueType, ItemDetail, ItemTransition, Member, Project, TestDraft, TicketActivity, WorkflowState,
} from './api';
import { can } from './api';
import { CodeSection } from './Code';
import { DevelopmentSection } from './Development';
import { ItemDocs } from './Docs';
import { Icon } from './icons';
import { BugsFound, ChildWork, LinkedItems } from './ItemLinks';
import { ItemChecklists, MoveForm } from './ItemWorkflow';
import { RejectDraft } from './RejectDraft';
import { ItemTestsSection } from './TestRun';
import { Activity } from './ticket/Activity';
import { Attachments } from './ticket/Attachments';
import { copyText, Menu, projectOf, Section, type TicketEnv, useTicketHooks } from './ticket/bits';
import { Description, Title } from './ticket/Description';
import { Details } from './ticket/Details';
import { Subtasks } from './ticket/Subtasks';
import './ticket/ticket.css';

const KIND: Record<TestDraft['kind'], string> = {
  happy_path: tr('Happy path'),
  negative: tr('Negative'),
  edge_case: tr('Edge case'),
  boundary: tr('Boundary'),
  never: tr('Must never happen'),
};

/** How much of the page a ticket takes: a side panel, two columns over the page, or all of it. */
type Size = 'narrow' | 'wide' | 'full';
const SIZES: { id: Size; label: string; icon: string }[] = [
  { id: 'narrow', label: tr('Side panel'), icon: 'list' },
  { id: 'wide', label: tr('Two columns'), icon: 'board' },
  { id: 'full', label: tr('Full page'), icon: 'width' },
];
const savedSize = (): Size => {
  const s = localStorage.getItem('trace.ticket.size') as Size;
  return SIZES.some((x) => x.id === s) ? s : 'wide';
};

/**
 * One ticket, laid out as Jira's: the work and the talk about it on the left, its fields on the
 * right. Its tests, code and AI test drafts, which Jira keeps elsewhere, sit under the description.
 */
export function StoryPanel({ api, itemRef, meId = '', viewer = false, pulse = 0, onClose, onOpenItem, onOpenDoc, onMap }: {
  api: Api; itemRef: string;
  /** The caller's id in this workspace. */
  meId?: string;
  /** A workspace viewer reads only. */
  viewer?: boolean;
  /** Goes up when someone changed this ticket, so it reads again. */
  pulse?: number;
  onClose: () => void;
  onOpenItem: (ref: string) => void;
  onOpenDoc?: (ref: string) => void;
  /** Shows the ticket and its tests as a mind map. */
  onMap?: () => void;
}) {
  const key = projectOf(itemRef);
  const [item, setItem] = useState<ItemDetail | null>(null);
  const [activity, setActivity] = useState<TicketActivity | null>(null);
  const [ai, setAi] = useState<AiSettings | null>(null);
  const [drafts, setDrafts] = useState<TestDraft[]>([]);
  const [titles, setTitles] = useState<Record<string, string>>({});
  const [questions, setQuestions] = useState<string[]>([]);
  const [aiKey, setAiKey] = useState('');
  const [cases, setCases] = useState<{ ref: string; title: string }[]>([]);
  const [project, setProject] = useState<Project | null>(null);
  const [workflow, setWorkflow] = useState<WorkflowState[]>([]);
  // Where the item can move now, under the project's transitions; empty until loaded.
  const [moves, setMoves] = useState<ItemTransition[]>([]);
  const [components, setComponents] = useState<Component[]>([]);
  const [types, setTypes] = useState<IssueType[]>([]);
  const [fields, setFields] = useState<CustomField[]>([]);
  // A move that needs a note or fields first, waiting on its form.
  const [pendingMove, setPendingMove] = useState<ItemTransition | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [size, setSize] = useState<Size>(savedSize);
  const [adding, setAdding] = useState<'' | 'subtask' | 'link'>('');
  const [improved, setImproved] = useState<AiText | null>(null);
  const [improving, setImproving] = useState(false);
  const [uploading, setUploading] = useState(0);
  const [dropping, setDropping] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const picker = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      const [detail, happened] = await Promise.all([api.item(itemRef), api.activity(itemRef)]);
      setItem(detail);
      setActivity(happened);
      api.itemTransitions(itemRef).then(setMoves, () => setMoves([]));
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    }
  }, [api, itemRef]);

  const loadDrafts = useCallback(() => api.drafts(itemRef).then(setDrafts, () => setDrafts([])), [api, itemRef]);

  // The project's own lists don't change while a ticket is open, so they are read once.
  useEffect(() => {
    void loadDrafts();
    api.aiSettings().then(setAi, () => setAi(null));
    api.project(key).then(setProject, () => setProject(null));
    api.cases(key).then(setCases, () => setCases([]));
    api.workflow(key).then(setWorkflow, () => setWorkflow([]));
    api.components(key).then(setComponents, () => setComponents([]));
    api.issueTypes(key).then(setTypes, () => setTypes([]));
    api.fields(key).then(setFields, () => setFields([]));
    api.members().then((m) => setMembers([...m].sort((a, b) => (a.name || a.email).localeCompare(b.name || b.email))), () => setMembers([]));
  }, [api, key, loadDrafts]);

  useEffect(() => void load(), [load, pulse]);

  // Text being written: leaving asks first, so a stray click or Escape loses nothing.
  const unsaved = useRef(new Set<string>());
  const [leaving, setLeaving] = useState<(() => void) | null>(null);
  const onDirty = useCallback((what: string, dirty: boolean) => void (dirty ? unsaved.current.add(what) : unsaved.current.delete(what)), []);
  const leave = useCallback((go: () => void) => (unsaved.current.size ? setLeaving(() => go) : go()), []);
  const openItem = useCallback((ref: string) => ref !== itemRef && leave(() => onOpenItem(ref)), [itemRef, leave, onOpenItem]);
  const openDoc = useMemo(() => (onOpenDoc ? (ref: string) => leave(() => onOpenDoc(ref)) : undefined), [leave, onOpenDoc]);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('.modal-back, .palette-back, .dx-menu') && leave(onClose);
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [onClose, leave]);

  const run = async (fn: () => Promise<unknown>) => {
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
  };

  const upload = async (files: File[]) => {
    setUploading((n) => n + files.length);
    const failed: string[] = [];
    for (const file of files) {
      try {
        if (file.size > 25 * 1024 * 1024) throw new Error(tr('larger than 25 MB'));
        await api.attach(itemRef, file);
      } catch (e) {
        failed.push(`${file.name}: ${(e as Error).message}`);
      }
      setUploading((n) => n - 1);
    }
    await load();
    setError(failed.join('. '));
  };

  const aiReady = !!(ai?.serverReady && ai.configured) && !viewer;
  const canEdit = !viewer && can(project, 'edit_items');
  const hooks = useTicketHooks(api, itemRef, activity, meId, openItem, openDoc);
  const env: TicketEnv = {
    api, itemRef, projectKey: key, meId, canEdit, canComment: !viewer, canAdmin: !viewer && !!project?.permissions?.includes('administer'),
    members, hooks, aiReady, onOpenItem: openItem, run, busy,
  };
  const improve = async () => {
    setImproving(true);
    setError('');
    try {
      setImproved(await api.assist(itemRef, 'improve'));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setImproving(false);
    }
  };
  const say = (text: string) => (setNote(text), setTimeout(() => setNote(''), 2500));
  const clone = async () => {
    if (!item) return;
    let made = '';
    await run(async () => {
      const copy = await api.createItem(key, {
        ...(item.item_type_id ? { issueType: item.item_type_id } : { type: item.type }),
        title: `CLONE - ${item.title}`.slice(0, 300), description: item.description, priority: item.priority,
        ...(item.severity ? { severity: item.severity } : {}), ...(item.parent_ref ? { parentRef: item.parent_ref } : {}),
        labels: item.labels ?? [], components: item.components ?? [], criteria: item.criteria.map((c) => c.text),
        ...(item.story_points != null ? { storyPoints: item.story_points } : {}), ...(item.release_id ? { releaseId: item.release_id } : {}),
        ...(item.assignee_id ? { assigneeId: item.assignee_id } : {}),
      });
      made = copy.ref;
      // Pictures and files in the text belong to this ticket, so the copy gets its own.
      let text = item.description;
      for (const f of activity?.attachments.filter((x) => text.includes(`attachment:${x.id}`)) ?? []) {
        const url = await api.ticketFile(itemRef, f.id);
        const saved = await api.attach(copy.ref, new File([await (await fetch(url)).blob()], f.file_name, { type: f.mime }));
        URL.revokeObjectURL(url);
        text = text.replaceAll(`attachment:${f.id}`, `attachment:${saved.id}`);
      }
      if (text !== item.description) await api.patchItem(copy.ref, { description: text });
      await api.addLink(copy.ref, 'clones', itemRef);
    });
    if (made) openItem(made);
  };
  const resize = (s: Size) => (localStorage.setItem('trace.ticket.size', s), setSize(s));
  const blocked = moves.filter((m) => !m.allowed && m.reason && m.for_type !== false && !m.reason.startsWith('the workflow has no move'));

  const status = item && workflow.length > 0 && (
    <div className="tk-actions">
      <select
        className={`tk-status big stage-${item.status}`}
        aria-label="Status"
        value={item.state_id ?? ''}
        disabled={busy || viewer}
        onChange={(e) => {
          const move = moves.find((m) => m.id === e.target.value);
          // A status that wants a note or fields opens the move form first.
          if (move && (move.asks?.note || move.asks?.fields.length)) setPendingMove(move);
          else void run(() => api.setState(itemRef, e.target.value));
        }}
      >
        {!item.state_id && <option value="">{tr(item.status)}</option>}
        {workflow
          // Statuses kept for other issue types don't apply to this item.
          .filter((s) => s.id === item.state_id || moves.find((m) => m.id === s.id)?.for_type !== false)
          .map((s) => {
            const move = moves.find((m) => m.id === s.id);
            const off = !!move && !move.allowed;
            return (
              <option key={s.id} value={s.id} disabled={off} title={move?.reason ?? undefined}>
                {tr(s.name)}
                {move?.back ? ' (back)' : s.side && s.id !== item.state_id ? ' (side)' : ''}
                {off ? ' (not allowed)' : ''}
              </option>
            );
          })}
      </select>
      {item.resolution && <span className="resolution-chip" title="Resolution">{item.resolution}</span>}
      {aiReady && canEdit && (
        <button disabled={improving} onClick={() => void improve()}>
          <Icon name="sparkle" /> {improving ? 'Improving…' : `Improve ${tr((item.issue_type ?? item.type).toLowerCase())}`}
        </button>
      )}
    </div>
  );

  return (
    <aside
      className={`panel ticket ${size}`}
      aria-label={`Ticket ${itemRef}`}
      onDragOver={(e) => {
        if (!canEdit || !e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        setDropping(true);
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setDropping(false)}
      onDrop={(e) => {
        setDropping(false);
        // The editor takes files dropped into its text.
        if (e.defaultPrevented || !canEdit || !e.dataTransfer.files.length) return;
        e.preventDefault();
        void upload([...e.dataTransfer.files]);
      }}
    >
      <div className="panel-head">
        <nav className="tk-crumbs" aria-label="Where this ticket is">
          <span className="meta">{project?.name ?? key}</span>
          {item?.parent_ref && <><span className="meta">/</span><button className="link" onClick={() => openItem(item.parent_ref!)}>{item.parent_ref}</button></>}
          <span className="meta">/</span>
          {item && (
            <span className={`type-badge ${item.type}`} title={tr(item.issue_type ?? item.type)}>
              <Icon name={item.subtask ? 'subtask' : item.type} />
            </span>
          )}
          <button className="tk-key" title="Copy the link" onClick={() => void copyText(`${location.origin}${location.pathname}?item=${itemRef}`).then((ok) => say(tr(ok ? 'Link copied' : 'The link could not be copied')))}>{itemRef}</button>
        </nav>
        <span className="spacer" />
        <span className="tk-note" role="status">{note}</span>
        {activity && (
          <Menu label={`Watchers: ${activity.watchers.length}`} icon="eye" text={activity.watchers.length || ''} right>
            {(close) => (
              <>
                {!viewer && <button onClick={() => (close(), void run(() => api.watch(itemRef, !activity.watching)))}><Icon name="eye" /> {activity.watching ? 'Stop watching' : 'Start watching'}</button>}
                <p className="meta">{activity.watchers.length ? activity.watchers.map((w) => w.name).join(', ') : 'Nobody is watching. Watchers hear about comments and changes.'}</p>
              </>
            )}
          </Menu>
        )}
        {item && (
          <button
            className={`ghost icon-only star-button${item.starred ? ' on' : ''}`}
            aria-pressed={!!item.starred}
            aria-label={item.starred ? 'Unstar' : 'Star'}
            title={item.starred ? 'Starred: listed under For you. Click to unstar' : 'Star to find it under For you'}
            onClick={() => {
              const on = !item.starred;
              setItem({ ...item, starred: on });
              api.star(itemRef, on).catch((e) => (setItem((i) => (i ? { ...i, starred: !on } : i)), setError((e as Error).message)));
            }}
          >
            <Icon name="star" />
          </button>
        )}
        <Menu label="More actions" icon="more" right>
          {(close) => (
            <>
              <button onClick={() => (close(), void copyText(`${location.origin}${location.pathname}?item=${itemRef}`).then((ok) => say(tr(ok ? 'Link copied' : 'The link could not be copied'))))}><Icon name="copy" /> Copy link</button>
              <button onClick={() => (close(), void copyText(itemRef).then((ok) => say(tr(ok ? 'Key copied' : 'The key could not be copied'))))}><Icon name="copy" /> Copy key</button>
              {canEdit && can(project, 'create_items') && item && <button disabled={busy} onClick={() => (close(), void clone())}><Icon name="plus" /> Clone</button>}
              <hr />
              {SIZES.map((s) => <button key={s.id} aria-pressed={size === s.id} className={size === s.id ? 'on' : ''} onClick={() => (close(), resize(s.id))}><Icon name={s.icon} /> {s.label}</button>)}
            </>
          )}
        </Menu>
        <button className="ghost icon-only tk-size" aria-label={size === 'narrow' ? 'Open wide' : 'Shrink to the side'} title={size === 'narrow' ? 'Open wide' : 'Shrink to the side'} onClick={() => resize(size === 'narrow' ? 'wide' : 'narrow')}>
          <Icon name="width" />
        </button>
        <button className="ghost icon-only" onClick={() => leave(onClose)} aria-label="Close" title="Close (Esc)">
          <Icon name="close" />
        </button>
      </div>
      {leaving && (
        <div className="tk-confirm" role="alertdialog" aria-label="Leave without saving?">
          <span>You have text here that isn't saved.</span>
          <button className="primary" autoFocus onClick={() => setLeaving(null)}>Keep writing</button>
          <button onClick={() => (unsaved.current.clear(), setLeaving(null), leaving())}>Leave without saving</button>
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      {dropping && <div className="tk-drop">Drop files to attach them to {itemRef}</div>}
      <input ref={picker} type="file" multiple hidden aria-label="Files to attach" onChange={(e) => (void upload([...(e.target.files ?? [])]), (e.target.value = ''))} />
      {item && activity && (
        <div className="tk-cols">
          <div className="tk-main">
            <Title env={env} item={item} onDirty={onDirty} />
            {canEdit && (
              <div className="tk-add">
                <Menu label="Add to this ticket" icon="plus" text="Add">
                  {(close) => (
                    <>
                      <button onClick={() => (close(), picker.current?.click())}><Icon name="doc" /> Attachment</button>
                      {!item.subtask && item.type !== 'epic' && types.some((t) => t.subtask) && <button onClick={() => (close(), setAdding('subtask'))}><Icon name="subtask" /> Subtask</button>}
                      <button onClick={() => (close(), setAdding('link'))}><Icon name="plug" /> Linked work item</button>
                    </>
                  )}
                </Menu>
              </div>
            )}
            <Description env={env} item={item} onDirty={onDirty} improved={improved} onImproved={setImproved} />
            <Attachments env={env} files={activity.attachments} uploading={uploading} onAdd={() => picker.current?.click()} />
            <ItemChecklists api={api} item={item} onChange={load} />
            <Subtasks env={env} item={item} types={types} workflow={workflow} adding={adding === 'subtask'} setAdding={(on) => setAdding(on ? 'subtask' : '')} />
            <ChildWork item={item} onOpen={openItem} />
            <BugsFound item={item} onOpen={openItem} />
            <LinkedItems api={api} item={item} canEdit={canEdit} adding={adding === 'link'} setAdding={(on) => setAdding(on ? 'link' : '')} onOpen={openItem} onChanged={load} />
            <ItemDocs api={api} itemRef={itemRef} onOpenDoc={openDoc} />
            <Section id="criteria" title="Acceptance criteria" count={item.criteria.length || undefined}>
            {item.criteria.length === 0 && <p className="meta">None yet.</p>}
            <ol className="criteria">
              {item.criteria.map((c) => (
                <li key={c.id}>
                  {c.text}
                  <div className={c.covered_by.length ? 'meta covered' : 'meta uncovered'}>
                    {c.covered_by.length ? c.covered_by.map((t) => t.ref).join(', ') : 'No test covers this yet'}
                  </div>
                  {cases.length > 0 && (
                    <select
                      className="cover"
                      value=""
                      aria-label="Link a test case to this criterion"
                      onChange={(e) => e.target.value && run(() => api.cover(c.id, e.target.value))}
                    >
                      <option value="">+ Link a test…</option>
                      {cases
                        .filter((t) => !c.covered_by.some((x) => x.ref === t.ref))
                        .map((t) => (
                          <option key={t.ref} value={t.ref}>
                            {t.ref} {t.title}
                          </option>
                        ))}
                    </select>
                  )}
                </li>
              ))}
            </ol>
            </Section>

            <ItemTestsSection key={`${itemRef}-${item.criteria.length}`} api={api} itemRef={itemRef} onMap={onMap && (() => leave(onMap))} />
            <CodeSection api={api} itemRef={itemRef} links={item.links} ai={ai} />
            <Section id="drafts" title="AI test drafts" count={drafts.length || undefined} open={drafts.length > 0}>
            {!ai?.serverReady && <p className="meta">AI is off on this server. The host needs to set TRACE_SECRET_KEY.</p>}
            {ai?.serverReady && !ai.configured && (
              <form
                className="ai-key"
                onSubmit={(e) => {
                  e.preventDefault();
                  run(async () => {
                    await api.setAiKey(aiKey.trim());
                    setAiKey('');
                    setAi(await api.aiSettings());
                  });
                }}
              >
                <p className="meta">
                  Add your team's Claude API key to turn this on. Only workspace admins can save it, and Trace stores it
                  encrypted and never shows it again.
                </p>
                <input type="password" placeholder="sk-ant-…" value={aiKey} onChange={(e) => setAiKey(e.target.value)} autoComplete="off" />
                <button disabled={busy || aiKey.trim().length < 20}>Save key</button>
              </form>
            )}
            {aiReady && (
              <button disabled={busy} onClick={() => run(async () => (setQuestions((await api.draftTests(itemRef)).questions), await loadDrafts()))}>
                {busy ? 'Working…' : 'Draft tests with AI'}
              </button>
            )}
            {questions.length > 0 && (
              <div className="questions">
                <strong>Questions the story leaves open</strong>
                <ul>
                  {questions.map((q) => (
                    <li key={q}>{q}</li>
                  ))}
                </ul>
              </div>
            )}
            {drafts.map((d) => (
              <div key={d.id} className="draft">
                <div className="meta">
                  {KIND[d.kind]} · covers {d.criteria.length ? d.criteria.map((n) => `#${n}`).join(', ') : 'no criterion'} ·{' '}
                  {d.model}
                </div>
                <input
                  value={titles[d.id] ?? d.title}
                  onChange={(e) => setTitles((t) => ({ ...t, [d.id]: e.target.value }))}
                  aria-label="Test case title"
                />
                {d.preconditions && <div className="meta">Before: {d.preconditions}</div>}
                <ol>
                  {d.steps.map((s, i) => (
                    <li key={i}>
                      {s.action}
                      {s.expected && <div className="meta">Expect: {s.expected}</div>}
                    </li>
                  ))}
                </ol>
                <div className="actions">
                  <button disabled={busy} onClick={() => run(() => api.acceptDraft(d.id, titles[d.id] ?? d.title).then(loadDrafts))}>
                    Accept as test case
                  </button>
                  <RejectDraft busy={busy} onReject={(why) => void run(() => api.rejectDraft(d.id, why).then(loadDrafts))} />
                </div>
              </div>
            ))}
            </Section>
            <Activity env={env} activity={activity} onDirty={onDirty} />
          </div>
          <div className="tk-side">
            {status}
            {pendingMove && (
              <MoveForm
                api={api}
                itemRef={itemRef}
                move={pendingMove}
                fields={fields}
                members={members}
                onCancel={() => setPendingMove(null)}
                onDone={() => (setPendingMove(null), void load())}
              />
            )}
            {blocked.length > 0 && (
              <ul className="move-blocks">
                {blocked.map((m) => (
                  <li key={m.id}>
                    <b>{m.name}:</b> {m.reason!.replace(/^it can't move to "[^"]+" yet: /, '')}
                  </li>
                ))}
              </ul>
            )}
            <Details
              env={env} item={item} activity={activity} project={project} fields={fields} types={types} components={components}
              development={<DevelopmentSection api={api} itemRef={itemRef} item={item} onChanged={load} />}
            />
          </div>
        </div>
      )}
    </aside>
  );
}
