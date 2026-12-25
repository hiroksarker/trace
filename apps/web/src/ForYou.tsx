import { locale, tr } from './i18n';
import { useEffect, useState } from 'react';
import { STATUSES, type Api, type DashboardSummary, type HomeItem, type HomeSummary, type HomeTab } from './api';
import { Icon } from './icons';

const avatarColor = (s: string) => `hsl(${[...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 0)} 55% 45%)`;
const initials = (name: string) =>
  name.split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');

const TABS: { id: HomeTab; label: string; empty: string }[] = [
  { id: 'worked', label: tr('Worked on'), empty: tr('Work items you create, edit, move or comment on in the last 90 days show here.') },
  { id: 'viewed', label: tr('Viewed'), empty: tr('Work items you open show here, most recent first.') },
  { id: 'assigned', label: tr('Assigned to me'), empty: tr('Nothing open is assigned to you. Nice.') },
  { id: 'starred', label: tr('Starred'), empty: tr('Star a work item from its panel to keep it here.') },
];

const DAY = 86_400_000;

/** Jira's groups: today, yesterday, in the last week, in the last month, then the rest. */
function groupOf(at: string, now: Date): string {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const t = new Date(at).getTime();
  if (t >= start) return tr('Today');
  if (t >= start - DAY) return tr('Yesterday');
  if (t >= start - 7 * DAY) return tr('In the last week');
  if (t >= start - 30 * DAY) return tr('In the last month');
  return tr('Earlier');
}

function ago(at: string, now: Date): string {
  const s = Math.max(0, (now.getTime() - new Date(at).getTime()) / 1000);
  if (s < 60) return tr('just now');
  if (s < 3600) return tr(`${Math.floor(s / 60)} min ago`);
  if (s < DAY / 1000) return tr(`${Math.floor(s / 3600)} h ago`);
  const d = Math.floor(s / (DAY / 1000));
  if (d === 1) return 'yesterday';
  if (d < 30) return tr(`${d} days ago`);
  return new Date(at).toLocaleDateString(locale, { month: 'short', day: 'numeric', year: d > 300 ? 'numeric' : undefined });
}

const stageLabel = (s: string) => STATUSES.find((x) => x.id === s)?.label ?? s;

/**
 * The page everyone lands on, like Jira's "For you": your work items across every project,
 * worked on, viewed, assigned to you and starred.
 */
export function ForYou({
  api,
  name,
  onOpen,
  onOpenDashboard,
  refresh,
}: {
  api: Api;
  name: string;
  onOpen: (ref: string) => void;
  onOpenDashboard: (id: string) => void;
  /** Changes when an item panel closes, so stars and views made there show. */
  refresh: number;
}) {
  const [summary, setSummary] = useState<HomeSummary | null>(null);
  const [tab, setTab] = useState<HomeTab>(() => (localStorage.getItem('trace.home.tab') as HomeTab) || 'worked');
  const [items, setItems] = useState<HomeItem[] | null>(null);
  const [dashboards, setDashboards] = useState<DashboardSummary[]>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    api.home().then(setSummary, (e) => setError(e.message));
    api.dashboards().then(setDashboards, () => setDashboards([]));
  }, [api, refresh]);

  useEffect(() => {
    let live = true;
    api.homeItems(tab).then((l) => live && setItems(l), (e) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [api, tab, refresh]);

  const pick = (t: HomeTab) => {
    localStorage.setItem('trace.home.tab', t);
    setItems(null);
    setTab(t);
  };

  const star = async (item: HomeItem) => {
    const on = !item.starred;
    setItems((l) => l && (tab === 'starred' && !on ? l.filter((i) => i.ref !== item.ref) : l.map((i) => (i.ref === item.ref ? { ...i, starred: on } : i))));
    setSummary((s) => s && { ...s, counts: { ...s.counts, starred: s.counts.starred + (on ? 1 : -1) } });
    try {
      await api.star(item.ref, on);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const setLanding = async (id: string) => {
    try {
      const { landing } = await api.setLanding(id || null);
      setSummary((s) => s && { ...s, landing });
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const now = new Date();
  const groups: [string, HomeItem[]][] = [];
  for (const i of items ?? []) {
    // Assigned and starred lists have no "when" a person would group by; they read as one list.
    const g = tab === 'assigned' || tab === 'starred' ? '' : groupOf(i.at, now);
    const last = groups[groups.length - 1];
    if (last && last[0] === g) last[1].push(i);
    else groups.push([g, [i]]);
  }
  const first = name.split(/[\s@]/)[0];

  return (
    <div className="for-you">
      <header className="fy-head">
        <div>
          <h1>For you</h1>
          <p className="meta">{first ? `Welcome back, ${first}. ` : ''}Your work across every project, in one place.</p>
        </div>
        <span className="spacer" />
        <label className="fy-landing" title="The page you see first when you sign in">
          <Icon name="enter" />
          Start page
          <select value={summary?.landing ?? ''} onChange={(e) => setLanding(e.target.value)} aria-label="Start page after signing in">
            <option value="">For you</option>
            {dashboards.map((d) => (
              <option key={d.id} value={d.id}>
                Dashboard: {d.name}
              </option>
            ))}
          </select>
        </label>
      </header>
      {error && <p className="error">{error}</p>}

      <section className="fy-section">
        <div className="fy-section-head">
          <h2>Your work</h2>
          <nav className="fy-tabs" role="tablist" aria-label="Your work">
            {TABS.map((t) => {
              const count = t.id === 'assigned' ? summary?.counts.assigned : t.id === 'starred' ? summary?.counts.starred : undefined;
              return (
                <button key={t.id} role="tab" aria-selected={tab === t.id} className={tab === t.id ? 'on' : ''} onClick={() => pick(t.id)}>
                  {t.label}
                  {!!count && <span className="fy-count">{count}</span>}
                </button>
              );
            })}
          </nav>
        </div>

        {items === null && <div className="fy-list"><p className="meta fy-empty">Loading…</p></div>}
        {items?.length === 0 && (
          <div className="fy-list fy-blank">
            <span className="empty-icon"><Icon name={tab === 'starred' ? 'star' : tab === 'viewed' ? 'eye' : tab === 'assigned' ? 'user' : 'clock'} /></span>
            <p className="meta">{TABS.find((t) => t.id === tab)!.empty}</p>
          </div>
        )}
        {groups.map(([g, list]) => (
          <div key={g || 'all'} className="fy-group">
            {g && <h3>{g}</h3>}
            <ul className="fy-list">
              {list.map((i) => (
                <li key={i.ref} className="fy-row">
                  <button className="fy-open" onClick={() => onOpen(i.ref)}>
                    <span className={`type-badge ${i.type}`} title={i.issue_type ?? i.type}>
                      <Icon name={['story', 'bug', 'task', 'epic'].includes(i.type) ? i.type : 'task'} />
                    </span>
                    <span className="fy-text">
                      <span className="fy-title">{i.title}</span>
                      <span className="fy-meta">
                        {tr(i.issue_type ?? i.type[0]!.toUpperCase() + i.type.slice(1))} <i>•</i> {i.ref} <i>•</i> {i.project_name}
                      </span>
                    </span>
                  </button>
                  <span className={`fy-status stage-${i.status}`}>{tr(i.state ?? stageLabel(i.status))}</span>
                  <span className="fy-people" aria-label={`${i.people_total} people worked on it`}>
                    {i.people.map((p) => (
                      <span key={p} className="avatar xs" title={p} style={{ background: avatarColor(p) }}>
                        {initials(p)}
                      </span>
                    ))}
                    {i.people_total > i.people.length && <span className="avatar xs more">+{i.people_total - i.people.length}</span>}
                  </span>
                  <span className="fy-when" title={new Date(i.at).toLocaleString(locale)}>
                    {ago(i.at, now)}
                  </span>
                  <button
                    className={`ghost icon-only star-button${i.starred ? ' on' : ''}`}
                    aria-pressed={i.starred}
                    aria-label={i.starred ? `Unstar ${i.ref}` : `Star ${i.ref}`}
                    title={i.starred ? 'Unstar' : 'Star'}
                    onClick={() => star(i)}
                  >
                    <Icon name="star" />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))}
        {summary?.landing && (
          <p className="meta fy-foot">
            You start on a dashboard when you sign in.{' '}
            <button className="link" onClick={() => onOpenDashboard(summary.landing!)}>
              Open it
            </button>
          </p>
        )}
      </section>
    </div>
  );
}
