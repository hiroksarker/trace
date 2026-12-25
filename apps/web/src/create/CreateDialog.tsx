import { tr } from '../i18n';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type Api, can, type Component, type CreateForms, type IssueType, type Member, type PickUse, type Project, type WorkflowState, type WorkItem } from '../api';
import { fileSize, useHooks } from '../Docs';
import type { DocEditorHandle } from '../editor/DocEditor';
import { Icon } from '../icons';
import { Menu } from '../ticket/bits';
import { Field, type FormData, LinksField, nameOf } from './FieldControl';
import { type Draft, EMPTY, isDirty, missing, startStates, tempId, toItem, type Value, valueOf } from './form';
import { Pick } from './Pick';
import './create.css';

const DocEditor = lazy(() => import('../editor/DocEditor').then((m) => ({ default: m.DocEditor })));
const MAX_FILE = 25 * 1024 * 1024;
const NONE: never[] = [];
const nothing = () => undefined;

interface Waiting { id: string; file: File; url: string }
interface Loaded { project: Project; types: IssueType[]; workflow: WorkflowState[]; components: Component[]; members: Member[]; setup: CreateForms }

const lastType = (key: string) => `trace.create.type.${key}`;
const color = (s: string) => `hsl(${[...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 0)} 55% 45%)`;

/** Jira's Create window: what each kind of work item asks for, in the project's own order. */
export function CreateDialog({ api, me, project: start, projects, onClose, onCreated, onEditForm }: {
  api: Api;
  /** The caller's email, to find them among the members. */
  me: string;
  project: Project;
  projects: { key: string; name: string }[];
  onClose: () => void;
  /** A new item; `open` is false when the window stays for another. */
  onCreated: (item: WorkItem, open: boolean) => void;
  onEditForm: (project: string) => void;
}) {
  const [key, setKey] = useState(start.key);
  const [data, setData] = useState<Loaded | null>(null);
  const [typeId, setTypeId] = useState('');
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [files, setFiles] = useState<Waiting[]>([]);
  const [more, setMore] = useState(false);
  const [full, setFull] = useState(() => localStorage.getItem('trace.create.full') === 'yes');
  const [another, setAnother] = useState(false);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [leaving, setLeaving] = useState(false);
  /** The last item made here, and what of it could not be saved. */
  const [made, setMade] = useState<{ item: WorkItem; problems: string[] } | null>(null);
  // A new editor for each item, since it keeps its own text.
  const [round, setRound] = useState(0);
  const editor = useRef<DocEditorHandle>(null);
  const body = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    const [project, types, workflow, components, members, setup] = await Promise.all([
      api.project(key), api.issueTypes(key), api.workflow(key), api.components(key), api.members(), api.createForms(key),
    ]);
    setData({ project, types, workflow, components, members: [...members].sort((a, b) => (a.name || a.email).localeCompare(b.name || b.email)), setup });
    setTypeId((now) => {
      const wanted = [now, localStorage.getItem(lastType(key))].find((id) => types.some((t) => t.id === id));
      return wanted ?? types.find((t) => t.base === 'story' && !t.subtask)?.id ?? types[0]?.id ?? '';
    });
  }, [api, key]);
  useEffect(() => {
    setData(null);
    setError('');
    load().catch((e) => setError((e as Error).message));
  }, [load]);

  const dirty = isDirty(draft, files.length);
  const close = useCallback(() => (busy ? undefined : dirty ? setLeaving(true) : onClose()), [busy, dirty, onClose]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (leaving) setLeaving(false);
      else close();
    };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [close, leaving]);
  const urls = useRef<string[]>([]);
  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), []);

  const type = data?.types.find((t) => t.id === typeId);
  const form = useMemo(() => {
    const own = data?.setup.forms.find((f) => f.typeId === typeId);
    // A project with no components yet can't be asked for one.
    return own && !data?.components.length ? { ...own, fields: own.fields.map((f) => (f.id === 'components' ? { ...f, required: false } : f)) } : own;
  }, [data, typeId]);
  const meId = data?.members.find((m) => m.email.toLowerCase() === me.toLowerCase())?.id ?? '';
  const states = useMemo(() => (data ? startStates(data.workflow, typeId) : []), [data, typeId]);
  const env: FormData | null = data && { api, project: data.project, members: data.members, components: data.components, states, custom: data.setup.fields, meId };
  const lacking = form ? missing(form, draft, files.length) : [];
  const admin = !!data && !!data.project.permissions?.includes('administer');
  const allowed = !data || can(data.project, 'create_items');

  const set = (change: Partial<Draft>) => (setDraft((d) => ({ ...d, ...change })), setError(''));
  const setValue = (id: string, v: Value) => (setDraft((d) => ({ ...d, values: { ...d.values, [id]: v } })), setError(''));

  const addFiles = (list: File[], inText: boolean) => {
    setError('');
    for (const file of list) {
      if (file.size > MAX_FILE) {
        setError(tr(`${file.name} is larger than 25 MB.`));
        continue;
      }
      const w = { id: tempId(), file, url: URL.createObjectURL(file) };
      urls.current.push(w.url);
      setFiles((f) => [...f, w]);
      if (inText) editor.current?.insertFile(w.id, file.name || 'picture.png', file.type.startsWith('image/'));
    }
  };

  // The text's own pictures show from memory until the item exists.
  const base = useHooks(api, key, NONE, NONE, nothing, nothing);
  const hooks = useMemo(() => ({
    ...base,
    renderAttachment: (id: string, label: string, image: boolean, k: React.Key) => {
      const f = files.find((x) => x.id === id);
      return image && f ? <span key={k} className="doc-img"><img src={f.url} alt={label} /></span> : <span key={k} className="doc-file-link">{label}</span>;
    },
    renderMention: (_id: string, name: string, k: React.Key) => <span key={k} className="dx-mention">@{name}</span>,
  }), [base, files]);
  const people = useMemo(() => (data?.members ?? []).map((m) => ({ id: m.id, name: m.name || m.email, email: m.email })), [data]);

  const submit = async () => {
    if (!form || !type || !data || busy) return;
    const now = { ...draft, description: editor.current?.markdown() ?? draft.description };
    const gaps = missing(form, now, files.length);
    if (gaps.length) {
      setTried(true);
      if (form.fields.some((f) => f.place === 'more' && gaps.includes(f.id))) setMore(true);
      setTimeout(() => {
        const first = body.current?.querySelector<HTMLElement>(`[data-field="${gaps[0]}"]`);
        first?.scrollIntoView({ block: 'center' });
        first?.querySelector<HTMLElement>('input, button, textarea, [contenteditable]')?.focus();
      }, 0);
      return;
    }
    setBusy(tr('Creating…'));
    setError('');
    let item: WorkItem;
    try {
      item = await api.createItem(key, toItem(form, type, now, data.setup.fields, states));
    } catch (e) {
      setError((e as Error).message);
      setBusy('');
      return;
    }
    localStorage.setItem(lastType(key), type.id);
    // From here the item exists, so what fails is said and never tried twice.
    const problems: string[] = [];
    let text = now.description;
    for (const [n, f] of files.entries()) {
      setBusy(tr(`Uploading ${n + 1} of ${files.length}…`));
      try {
        const saved = await api.attach(item.ref, f.file);
        text = text.replaceAll(`attachment:${f.id}`, `attachment:${saved.id}`);
      } catch (e) {
        problems.push(tr(`${f.file.name} was not attached: ${(e as Error).message}`));
      }
    }
    if (text !== now.description) await api.patchItem(item.ref, { description: text.trim() }).catch((e) => problems.push(tr(`The pictures in the description may not show: ${e.message}`)));
    if (form.fields.some((f) => f.id === 'links' && f.place !== 'hidden')) {
      for (const l of now.links) await api.addLink(item.ref, l.label, l.ref).catch((e) => problems.push(tr(`Not linked to ${l.ref}: ${e.message}`)));
    }
    setBusy('');
    if (!another && !problems.length) return onCreated(item, true);
    onCreated(item, false);
    setMade({ item, problems });
    // The next one starts with the same fields, but its own words.
    setDraft({ ...EMPTY, values: Object.fromEntries(Object.entries(draft.values).filter(([id]) => id !== 'criteria')) });
    setFiles([]);
    setTried(false);
    setRound((r) => r + 1);
    body.current?.scrollTo({ top: 0 });
    title.current?.focus();
  };

  const field = (f: NonNullable<typeof form>['fields'][number]) => {
    if (!env || !type) return null;
    const invalid = tried && lacking.includes(f.id);
    const star = f.required && <span className="ci-star" aria-hidden="true">*</span>;
    if (f.id === 'description') {
      return (
        <div key={`${key}-${round}`} className={`ci-field ci-description${invalid ? ' bad' : ''}`} data-field="description">
          <span className="ci-label">Description{star}</span>
          <Suspense fallback={<p className="meta">Opening the editor…</p>}>
            <DocEditor
              compact takeFocus={false} handle={editor} initial={draft.description} projectKey={key} hooks={hooks} pages={NONE} people={people}
              findItems={(q) => api.pickItems(key, q, 8)} placeholder="Add a description, or type / for blocks and @ for people"
              onFiles={(list) => addFiles(list, true)} onChange={(md) => set({ description: md })} onSave={() => void submit()}
            />
          </Suspense>
          {invalid && <span className="ci-error" role="alert">Description is required</span>}
        </div>
      );
    }
    if (f.id === 'links') return <LinksField key={f.id} data={env} links={draft.links} required={f.required} invalid={invalid} onChange={(links) => set({ links })} />;
    if (f.id === 'attachments') {
      return (
        <div
          key={f.id} className={`ci-field${invalid ? ' bad' : ''}`} data-field="attachments"
          onDragOver={(e) => e.preventDefault()} onDrop={(e) => (e.preventDefault(), addFiles([...e.dataTransfer.files], false))}
        >
          <span className="ci-label">Attachments{star}</span>
          {files.length > 0 && (
            <ul className="ci-files">
              {files.map((w) => (
                <li key={w.id}><Icon name="doc" /><span>{w.file.name}</span><span className="meta">{fileSize(w.file.size)}</span>
                  {!draft.description.includes(w.id) && <button type="button" className="ghost icon-only" aria-label={`Remove ${w.file.name}`} onClick={() => setFiles(files.filter((x) => x !== w))}><Icon name="close" /></button>}
                </li>
              ))}
            </ul>
          )}
          <button type="button" className="ci-drop" aria-invalid={invalid || undefined} onClick={() => picker.current?.click()}><Icon name="clip" /> Drop files here, or <u>browse</u></button>
          <input ref={picker} type="file" multiple hidden onChange={(e) => (addFiles([...(e.target.files ?? [])], false), (e.target.value = ''))} />
          {invalid && <span className="ci-error" role="alert">Attach at least one file</span>}
        </div>
      );
    }
    return <Field key={`${key}-${round}-${f.id}`} id={f.id} data={env} value={valueOf(draft, f)} required={f.required} use={type.subtask ? 'subtask' : type.base as PickUse} invalid={invalid} onChange={(v) => setValue(f.id, v)} />;
  };
  const folded = form?.fields.filter((f) => f.place === 'more') ?? [];

  return (
    <div className={`modal-back ci-back${full ? ' full' : ''}`} onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <form className="ci" role="dialog" aria-modal="true" aria-label="Create a work item" onSubmit={(e) => (e.preventDefault(), void submit())}>
        <header className="ci-head">
          <Pick
            className="ci-project" label="Project" value={key} icon={null}
            options={(projects.length ? projects : [start]).map((p) => ({ id: p.key, label: p.key, hint: p.name, icon: <span className="proj-avatar small" style={{ background: color(p.key) }}>{p.key[0]}</span> }))}
            // What one project's fields hold means nothing in another; the words stay.
            onChange={(v) => v !== key && (setKey(v as string), setTried(false), setDraft((d) => ({ ...d, values: Object.fromEntries(Object.entries(d.values).filter(([id]) => id === 'priority')) })))}
          />
          <span className="ci-bar" aria-hidden="true" />
          {data && (
            <Pick
              className="ci-type" label="Work type" value={typeId} onChange={(v) => (setTypeId(v as string), setTried(false))}
              options={data.types.map((t) => ({ id: t.id, label: t.name, icon: <span className={`type-badge ${t.base}`}><Icon name={t.subtask ? 'subtask' : t.base} /></span> }))}
            />
          )}
          <span className="spacer" />
          <button type="button" className="ghost icon-only" aria-pressed={full} aria-label={full ? 'Make the window smaller' : 'Make the window larger'} title={full ? 'Smaller' : 'Larger'} onClick={() => (localStorage.setItem('trace.create.full', full ? 'no' : 'yes'), setFull(!full))}><Icon name={full ? 'shrink' : 'expand'} /></button>
          {admin && (
            <Menu label="More" icon="more" right>
              {(shut) => <button type="button" onClick={() => (shut(), dirty ? setLeaving(true) : onEditForm(key))}><Icon name="gear" /> Change this form</button>}
            </Menu>
          )}
          <button type="button" className="ghost icon-only" aria-label="Close" title="Close" onClick={close}><Icon name="close" /></button>
        </header>

        <div className="ci-body" ref={body}>
          {made && (
            <div className={`ci-made${made.problems.length ? ' warn' : ''}`} role="status">
              <Icon name={made.problems.length ? 'warn' : 'check'} />
              <span>
                <button type="button" className="link mono" onClick={() => onCreated(made.item, true)}>{made.item.ref}</button> {made.item.title} was created.
                {made.problems.map((p) => <span key={p} className="ci-problem">{p}</span>)}
              </span>
            </div>
          )}
          <div className={`ci-field ci-summary${tried && lacking.includes('title') ? ' bad' : ''}`} data-field="title">
            <label className="ci-label" htmlFor="ci-title">Summary<span className="ci-star" aria-hidden="true">*</span></label>
            <textarea
              id="ci-title" ref={title} autoFocus rows={1} maxLength={300} value={draft.title} placeholder="Add work item summary" aria-required="true" aria-invalid={(tried && lacking.includes('title')) || undefined}
              onChange={(e) => set({ title: e.target.value.replace(/\n/g, ' ') })}
              onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), (e.metaKey || e.ctrlKey) && void submit())}
            />
            {tried && lacking.includes('title') && <span className="ci-error" role="alert">Summary is required</span>}
          </div>
          {!data && !error && <p className="meta">Loading the form…</p>}
          {!allowed && <p className="error">Your role in {key} ({data?.project.role}) can't create work items.</p>}
          {allowed && form?.fields.filter((f) => f.place === 'main').map(field)}
          {allowed && folded.length > 0 && (
            <section className={`ci-more${more ? ' open' : ''}`}>
              <button type="button" className="ci-more-head" aria-expanded={more} onClick={() => setMore(!more)}><Icon name="chevron" /> More fields ({folded.length})</button>
              {more && <div className="ci-more-body">{folded.map(field)}</div>}
            </section>
          )}
        </div>

        <footer className="ci-foot">
          {leaving ? (
            <>
              <span className="ci-leave" role="alert">Close and lose what you wrote?</span>
              <button type="button" onClick={() => setLeaving(false)} autoFocus>Keep writing</button>
              <button type="button" className="danger" onClick={onClose}>Discard</button>
            </>
          ) : (
            <>
              <span className="error" role="alert">
                {error || (tried && lacking.length > 0 && data ? `Still needed: ${lacking.map((id) => (tr(id === 'title' ? 'Summary' : nameOf(id, data.setup.fields)))).join(', ')}` : '')}
              </span>
              <label className="ci-another"><input type="checkbox" checked={another} onChange={(e) => setAnother(e.target.checked)} /> Create another</label>
              <button className="primary" disabled={!!busy || !form || !allowed}>{busy || 'Create'}</button>
            </>
          )}
        </footer>
      </form>
    </div>
  );
}
