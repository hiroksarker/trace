import { tr } from '../i18n';
import { useMemo, useState } from 'react';
import type { Api, ReleaseItem } from '../api';
import { Icon } from '../icons';
import { ItemSearch } from '../ItemSearch';
import { Avatar, Menu, PriorityIcon } from '../ticket/bits';
import { type ItemFilter, pickItems, type SortBy } from './notes';

const PAGE = 100;
const SORTS: { id: SortBy; label: string }[] = [
  { id: 'created', label: tr('Date created') }, { id: 'updated', label: tr('Last updated') }, { id: 'key', label: tr('Key') },
  { id: 'priority', label: tr('Priority') }, { id: 'status', label: tr('Status') }, { id: 'assignee', label: tr('Assignee') },
];
export const CATEGORIES = [{ id: 'todo', label: tr('To do') }, { id: 'in_progress', label: tr('In progress') }, { id: 'done', label: tr('Done') }];
const NONE: ItemFilter = { text: '', epics: [], categories: [], people: [] };

const DEV: Record<string, { icon: string; one: string; many: string }> = {
  branch: { icon: 'branch', one: 'branch', many: 'branches' },
  commit: { icon: 'commit', one: 'commit', many: 'commits' },
  pull_request: { icon: 'pull', one: tr('pull request'), many: tr('pull requests') },
  build: { icon: 'build', one: 'build', many: 'builds' },
  deployment: { icon: 'deploy', one: 'deployment', many: 'deployments' },
};

/** A filter that ticks any number of choices, as Jira's Epic and Assignee filters do. */
function Pick({ label, options, value, onChange }: {
  label: string; options: { id: string; label: string }[]; value: string[]; onChange: (v: string[]) => void;
}) {
  const [text, setText] = useState('');
  const shown = options.filter((o) => o.label.toLowerCase().includes(text.trim().toLowerCase()));
  return (
    <span className={`rp-pick${value.length ? ' on' : ''}`}>
      <Menu label={`Filter by ${label.toLowerCase()}`} text={<>{label}{value.length > 0 && <b className="tk-count">{value.length}</b>} <Icon name="chevron" /></>}>
        {() => (
          <div className="rp-pick-list">
            {options.length > 8 && <input autoFocus value={text} placeholder="Search" aria-label={`Search ${label.toLowerCase()}`} onChange={(e) => setText(e.target.value)} />}
            {shown.map((o) => (
              <label key={o.id}>
                <input type="checkbox" checked={value.includes(o.id)} onChange={(e) => onChange(e.target.checked ? [...value, o.id] : value.filter((x) => x !== o.id))} />
                <span>{o.label}</span>
              </label>
            ))}
            {!shown.length && <p className="meta">Nothing to pick.</p>}
            {value.length > 0 && <button className="link" onClick={() => onChange([])}>Clear</button>}
          </div>
        )}
      </Menu>
    </span>
  );
}

/** The release's work items, filtered and sorted in place, as Jira lists them. */
export function WorkItems({ api, projectKey, releaseId, items, canEdit, adding, onAdding, filter, onFilter, onOpen, run }: {
  api: Api; projectKey: string; releaseId: string; items: ReleaseItem[]; canEdit: boolean;
  adding: boolean; onAdding: (on: boolean) => void;
  /** The status categories picked from the progress panel. */
  filter: string[]; onFilter: (categories: string[]) => void;
  onOpen: (ref: string) => void; run: (fn: () => Promise<unknown>) => Promise<boolean>;
}) {
  const [f, setF] = useState(NONE);
  const [sort, setSort] = useState<SortBy>('created');
  const [descending, setDescending] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const full = useMemo(() => ({ ...f, categories: filter }), [f, filter]);
  const shown = useMemo(() => pickItems(items, full, sort, descending), [items, full, sort, descending]);
  const epics = useMemo(() => {
    const all = new Map(items.flatMap((i) => (i.epic ? [[i.epic.ref, `${i.epic.ref} ${i.epic.title}`] as const] : [])));
    return [...[...all].map(([id, label]) => ({ id, label })), ...(items.some((i) => !i.epic) ? [{ id: 'none', label: tr('No epic') }] : [])];
  }, [items]);
  const people = useMemo(() => {
    const all = new Map(items.flatMap((i) => (i.assignee_id ? [[i.assignee_id, i.assignee ?? ''] as const] : [])));
    return [
      ...[...all].map(([id, label]) => ({ id, label })).sort((a, b) => a.label.localeCompare(b.label)),
      ...(items.some((i) => !i.assignee_id) ? [{ id: 'none', label: tr('Unassigned') }] : []),
    ];
  }, [items]);
  const filtered = !!f.text.trim() || !!f.epics.length || !!f.people.length || !!filter.length;

  return (
    <>
      <div className="rp-filters">
        <label className="rel-search">
          <Icon name="search" />
          <input value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} placeholder="Search" aria-label="Search work items" />
        </label>
        <Pick label="Epic" options={epics} value={f.epics} onChange={(v) => setF({ ...f, epics: v })} />
        <Pick label="Status category" options={CATEGORIES} value={filter} onChange={onFilter} />
        <Pick label="Assignee" options={people} value={f.people} onChange={(v) => setF({ ...f, people: v })} />
        {filtered && <button className="link" onClick={() => (setF(NONE), onFilter([]))}>Clear filters</button>}
        <span className="spacer" />
        <span className="rp-sort">
        <Menu label="Sort by" right text={<>Sort by: {SORTS.find((s) => s.id === sort)!.label}</>}>
          {(close) => SORTS.map((s) => (
            <button key={s.id} className={s.id === sort ? 'on' : ''} onClick={() => (setSort(s.id), close())}>{s.label}</button>
          ))}
        </Menu>
        <button className="ghost icon-only" aria-label={descending ? 'Sorted down; sort up' : 'Sorted up; sort down'} title={descending ? 'Descending' : 'Ascending'} onClick={() => setDescending(!descending)}>
          <Icon name={descending ? 'down' : 'up'} />
        </button>
        </span>
      </div>
      {adding && (
        <div className="rp-add">
          <ItemSearch
            api={api} projectKey={projectKey} clearOnPick label="Add work items" placeholder="Type a title or key, then pick it to add it"
            exclude={items.map((i) => i.ref)} onPick={(ref) => ref && void run(() => api.patchItem(ref, { releaseId }))}
          />
          <button onClick={() => onAdding(false)}>Done</button>
        </div>
      )}
      <ul className="rp-items">
        {shown.slice(0, limit).map((i) => (
          <li key={i.ref}>
            <button className="rp-open" onClick={() => onOpen(i.ref)} aria-label={`Open ${i.ref} ${i.title}`}>
              <span className={`type-badge ${i.type}`} title={tr(i.issue_type)}><Icon name={i.subtask ? 'subtask' : i.type} /></span>
              <span className="rp-ref">{i.ref}</span>
              <span className="rp-title" title={i.title}>{i.title}</span>
            </button>
            <PriorityIcon id={i.priority} />
            <span className={`rp-state ${i.category}`} title={tr(i.state)}>{tr(i.state)}</span>
            <Avatar name={i.assignee} />
            <span className="rp-dev">
              {i.dev.map((d) => {
                const k = DEV[d.kind];
                const says = tr(`${d.count} ${d.count === 1 ? k.one : k.many}${d.kind === 'commit' || d.kind === 'branch' ? '' : `, ${d.count === 1 ? '' : 'the latest '}${d.state.replace(/_/g, ' ')}`}`);
                return <span key={d.kind} className={`rp-dev-${d.kind} ${d.state}`} title={says} role="img" aria-label={says}><Icon name={k.icon} /></span>;
              })}
            </span>
            {canEdit && (
              <Menu label={`Actions for ${i.ref}`} icon="more" right>
                {(close) => <button onClick={() => (close(), void run(() => api.patchItem(i.ref, { releaseId: null })))}>Remove from release</button>}
              </Menu>
            )}
          </li>
        ))}
        {!shown.length && (
          <li className="rp-none meta">{items.length ? 'No work item matches these filters.' : 'No work items yet. Add some, or set a ticket\'s fix version to this release.'}</li>
        )}
      </ul>
      <p className="meta rp-count">
        {filtered ? `${shown.length} of ${items.length}` : items.length} work item{items.length === 1 ? '' : 's'}
        {shown.length > limit && <button className="link" onClick={() => setLimit(limit + PAGE)}>Show {Math.min(PAGE, shown.length - limit)} more</button>}
      </p>
    </>
  );
}
