import { locale, tr } from './i18n';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Api, Member, Project, ReleaseRow } from './api';
import { Icon } from './icons';

type Group = ReleaseRow['status'];
const GROUPS: { status: Group; label: string }[] = [
  { status: 'unreleased', label: tr('Unreleased') },
  { status: 'released', label: tr('Released') },
  { status: 'archived', label: tr('Archived') },
];
const LABEL: Record<Group, string> = { unreleased: tr('Unreleased'), released: tr('Released'), archived: tr('Archived') };

/** "2026-12-22" as "December 22, 2026", read as a calendar day so no time zone moves it. */
export function longDate(iso: string | null) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(locale ?? 'en-US', { month: 'long', day: 'numeric', year: 'numeric' });
}

const avatarColor = (s: string) => `hsl(${[...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 0)} 55% 45%)`;
const initials = (s: string) =>
  s
    .split(/[\s@.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('');

/** Done, in progress and to do, as Jira's release progress bar shows them. */
export function ReleaseProgress({ progress }: { progress: ReleaseRow['progress'] }) {
  const { done, inProgress, todo, total } = progress;
  const pct = (n: number) => `${total ? (n / total) * 100 : 0}%`;
  const title = tr(total
    ? `${done} done, ${inProgress} in progress, ${todo} to do, of ${total} work item${total === 1 ? '' : 's'}`
    : 'No work items in this release');
  return (
    <div className="rel-progress" title={title} aria-label={title} role="img">
      <i className="done" style={{ width: pct(done) }} />
      <i className="doing" style={{ width: pct(inProgress) }} />
    </div>
  );
}

/** A "⋯" menu on a row: closes on a pick, a click outside or Escape. */
function RowMenu({ label, items }: { label: string; items: { label: string; run: () => void }[] }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  return (
    <div className="rel-menu" ref={box}>
      <button className="rel-more" aria-label={label} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
          <circle cx="3.5" cy="8" r="1.3" fill="currentColor" />
          <circle cx="8" cy="8" r="1.3" fill="currentColor" />
          <circle cx="12.5" cy="8" r="1.3" fill="currentColor" />
        </svg>
      </button>
      {open && (
        <div className="menu-pop rel-menu-pop" role="menu">
          {items.map((i) => (
            <button
              key={i.label}
              role="menuitem"
              onClick={() => {
                setOpen(false);
                i.run();
              }}
            >
              {i.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Adds a release, or edits one: name, dates, driver and description, as in Jira. */
export function ReleaseDialog({
  api, projectKey, release, onClose, onDone,
}: { api: Api; projectKey: string; release: ReleaseRow | null; onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState(release?.name ?? '');
  const [start, setStart] = useState(release?.start_date ?? '');
  const [date, setDate] = useState(release?.release_date ?? '');
  const [driver, setDriver] = useState(release?.driver?.id ?? '');
  const [description, setDescription] = useState(release?.description ?? '');
  const [members, setMembers] = useState<Member[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api.members().then(setMembers, () => setMembers([]));
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [api, onClose]);

  const save = async () => {
    setBusy(true);
    setError('');
    try {
      const body = { name: name.trim(), startDate: start || null, targetDate: date || null, driverId: driver || null, description: description.trim() };
      if (release) await api.updateRelease(projectKey, release.id, body);
      else await api.createRelease(projectKey, body);
      onDone();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="modal release-dialog" onSubmit={(e) => (e.preventDefault(), save())}>
        <h2>{release ? `Edit ${release.name}` : 'Create release'}</h2>
        <label>
          Name
          <input value={name} maxLength={120} required autoFocus onChange={(e) => setName(e.target.value)} placeholder="Release-v6.2.0" />
        </label>
        <div className="row">
          <label>
            Start date
            <input type="date" value={start} max={date || undefined} onChange={(e) => setStart(e.target.value)} />
          </label>
          <label>
            Release date
            <input type="date" value={date} min={start || undefined} onChange={(e) => setDate(e.target.value)} />
          </label>
        </div>
        <label>
          Driver
          <select value={driver} onChange={(e) => setDriver(e.target.value)}>
            <option value="">No driver</option>
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name || m.email}
              </option>
            ))}
          </select>
        </label>
        <label>
          Description
          <textarea value={description} rows={3} maxLength={2000} onChange={(e) => setDescription(e.target.value)} />
        </label>
        {error && <p className="error">{error}</p>}
        <div className="modal-actions">
          <span className="spacer" />
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="submit" disabled={busy || !name.trim()}>
            {busy ? 'Saving…' : release ? 'Save' : 'Create'}
          </button>
        </div>
      </form>
    </div>
  );
}

/**
 * Every release of the project laid out as Jira's Releases page: a table of release, status,
 * driver, progress, start date, release date and description, grouped by status with the
 * Unreleased group open. Opening a release shows its readiness, brief and gaps.
 */
export function ReleaseList({
  api, project, canManage, onPick, onChanged,
}: { api: Api; project: Project; canManage: boolean; onPick: (id: string) => void; onChanged: () => void }) {
  const [rows, setRows] = useState<ReleaseRow[] | null>(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [shown, setShown] = useState<Record<Group, boolean>>({ unreleased: true, released: true, archived: true });
  const [filterOpen, setFilterOpen] = useState(false);
  const [grouped, setGrouped] = useState(true);
  const [open, setOpen] = useState<Record<Group, boolean>>({ unreleased: true, released: false, archived: false });
  const [dialog, setDialog] = useState<{ release: ReleaseRow | null } | null>(null);
  const filterBox = useRef<HTMLDivElement>(null);

  const load = () =>
    api.releases(project.key).then(
      (r) => {
        setRows(r);
        setError('');
      },
      (e) => setError((e as Error).message),
    );
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, project.key]);

  useEffect(() => {
    if (!filterOpen) return;
    const away = (e: MouseEvent) => !filterBox.current?.contains(e.target as Node) && setFilterOpen(false);
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [filterOpen]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (rows ?? []).filter(
      (r) => shown[r.status] && (!q || r.name.toLowerCase().includes(q) || r.description.toLowerCase().includes(q)),
    );
  }, [rows, query, shown]);
  const filtered = Object.values(shown).some((v) => !v);

  const change = async (r: ReleaseRow, body: Parameters<Api['updateRelease']>[2]) => {
    try {
      await api.updateRelease(project.key, r.id, body);
      await load();
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const row = (r: ReleaseRow) => (
    <tr key={r.id}>
      <td className="rel-name">
        <button className="link" onClick={() => onPick(r.id)} title={r.name}>
          {r.name}
        </button>
      </td>
      <td>
        <span className={`rel-status ${r.status}`}>{LABEL[r.status]}</span>
      </td>
      <td className="rel-driver">
        {r.driver ? (
          <>
            <span className="avatar" style={{ background: avatarColor(r.driver.name || r.driver.email) }}>
              {initials(r.driver.name || r.driver.email)}
            </span>
            <span>{r.driver.name || r.driver.email}</span>
          </>
        ) : r.jira_driver ? (
          <span title="In Jira; not a member of this workspace yet">{r.jira_driver}</span>
        ) : (
          <span className="meta">—</span>
        )}
      </td>
      <td>
        <ReleaseProgress progress={r.progress} />
      </td>
      <td className="rel-date">{longDate(r.start_date)}</td>
      <td className={`rel-date ${r.overdue ? 'overdue' : ''}`} title={r.overdue ? 'The release date has passed' : undefined}>
        {r.overdue && <Icon name="warn" />} {longDate(r.release_date)}
      </td>
      <td className="rel-desc" title={r.description}>
        {r.description}
      </td>
      <td className="rel-actions">
        {canManage && (
          <RowMenu
            label={`Actions for ${r.name}`}
            items={[
              { label: tr('Edit'), run: () => setDialog({ release: r }) },
              ...(r.archived
                ? [{ label: tr('Unarchive'), run: () => change(r, { archived: false }) }]
                : [
                    r.released
                      ? { label: tr('Unrelease'), run: () => change(r, { released: false }) }
                      : { label: tr('Release'), run: () => change(r, { released: true }) },
                    { label: tr('Archive'), run: () => change(r, { archived: true }) },
                  ]),
            ]}
          />
        )}
      </td>
    </tr>
  );

  return (
    <section className="rel-page">
      <div className="rel-toolbar">
        <label className="rel-search">
          <Icon name="search" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search releases" aria-label="Search releases" />
        </label>
        <div className="rel-filter" ref={filterBox}>
          <button className={filtered ? 'on' : ''} aria-expanded={filterOpen} onClick={() => setFilterOpen((o) => !o)}>
            <Icon name="filter" /> Filter{filtered ? ` (${Object.values(shown).filter(Boolean).length})` : ''}
          </button>
          {filterOpen && (
            <div className="menu-pop rel-filter-pop">
              <div className="menu-title">Status</div>
              {GROUPS.map((g) => (
                <label key={g.status}>
                  <input
                    type="checkbox"
                    checked={shown[g.status]}
                    onChange={(e) => setShown((s) => ({ ...s, [g.status]: e.target.checked }))}
                  />
                  {g.label}
                </label>
              ))}
            </div>
          )}
        </div>
        <button className={grouped ? 'on' : ''} aria-pressed={grouped} onClick={() => setGrouped((g) => !g)}>
          <Icon name="list" /> Group: {grouped ? 'Status' : 'None'}
        </button>
        <span className="spacer" />
        {canManage && (
          <button className="primary" onClick={() => setDialog({ release: null })}>
            <Icon name="plus" /> Create release
          </button>
        )}
      </div>
      {error && <p className="error">{error}</p>}
      {rows && !rows.length ? (
        <p className="meta rel-empty">This project has no releases yet. A Jira sync brings in Jira's releases, or create one here.</p>
      ) : (
        <div className="rel-table-wrap">
          <table className="rel-table">
            <colgroup>
              <col className="c-name" />
              <col className="c-status" />
              <col className="c-driver" />
              <col className="c-progress" />
              <col className="c-date" />
              <col className="c-date" />
              <col />
              <col className="c-actions" />
            </colgroup>
            <thead>
              <tr>
                <th>Release</th>
                <th>Status</th>
                <th>Driver</th>
                <th>Progress</th>
                <th>Start date</th>
                <th>Release date</th>
                <th>Description</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            {!rows && (
              <tbody>
                <tr>
                  <td colSpan={8} className="meta">Loading releases…</td>
                </tr>
              </tbody>
            )}
            {rows && grouped &&
              GROUPS.filter((g) => shown[g.status]).map((g) => {
                const list = visible.filter((r) => r.status === g.status);
                return (
                  <tbody key={g.status} className="rel-group">
                    <tr className="rel-group-head">
                      <td colSpan={8}>
                        <button
                          className="rel-toggle"
                          aria-expanded={open[g.status]}
                          onClick={() => setOpen((o) => ({ ...o, [g.status]: !o[g.status] }))}
                        >
                          <Icon name="chevron" className={open[g.status] ? '' : 'closed'} />
                          <span className={`rel-status ${g.status}`}>{g.label}</span>
                          <span className="meta">{list.length}</span>
                        </button>
                      </td>
                    </tr>
                    {open[g.status] && list.map(row)}
                    {open[g.status] && !list.length && (
                      <tr>
                        <td colSpan={8} className="meta rel-none">
                          {query ? 'No release here matches the search.' : `No ${g.label.toLowerCase()} releases.`}
                        </td>
                      </tr>
                    )}
                  </tbody>
                );
              })}
            {rows && !grouped && (
              <tbody>
                {visible.map(row)}
                {!visible.length && (
                  <tr>
                    <td colSpan={8} className="meta rel-none">No release matches.</td>
                  </tr>
                )}
              </tbody>
            )}
          </table>
        </div>
      )}
      {dialog && (
        <ReleaseDialog
          api={api}
          projectKey={project.key}
          release={dialog.release}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            load();
            onChanged();
          }}
        />
      )}
    </section>
  );
}
