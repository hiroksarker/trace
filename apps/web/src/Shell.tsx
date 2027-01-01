import { savedTheme, setTheme, THEMES } from './theme';
import { lazy, type ReactNode, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { type Api, type DashboardSummary, type FeatureSwitch, type Me, type MyWorkDue, type Project, type SavedQuery, type WorkItem } from './api';
import { localDay } from './MyWork';
import { CommandMenu } from './CommandMenu';
import { isGlobalView, isTestView, PAGES, pageOf, pagesFor, sectionsOf, type View } from './engine/pages';
import { Icon } from './icons';
import { tr } from './i18n';
import { LanguagePick } from './i18n/LanguagePick';
import { LogoMark } from './ui';
import { openSettings } from './settingsTab';
import { OfflineBadge, OfflinePanel, SignOutWarning } from './offline/OfflineStatus';
import { useOffline } from './offline/use';
import { NotificationBell, type NotificationsState } from './Notifications';

const CreateDialog = lazy(() => import('./create/CreateDialog').then((m) => ({ default: m.CreateDialog })));

const CreateProject = lazy(() => import('./projects/CreateProject').then((m) => ({ default: m.CreateProject })));
const DemoProject = lazy(() => import('./projects/DemoProject').then((m) => ({ default: m.DemoProject })));
const TwoStepDialog = lazy(() => import('./account/TwoStep').then((m) => ({ default: m.TwoStepDialog })));
const ChangePassword = lazy(() => import('./People').then((m) => ({ default: m.ChangePassword })));

const TIGHTER = ['tight-1', 'tight-2', 'tight-3', 'tight-4', 'tight-5'];
/** Leaves out as much of the top bar as it takes to fit, whatever the language makes of its words. */
function useFit() {
  const bar = useRef<HTMLElement>(null);
  const over = () => bar.current!.scrollWidth > bar.current!.clientWidth;
  const fit = () => {
    bar.current!.classList.remove(...TIGHTER);
    for (const step of TIGHTER) if (over()) bar.current!.classList.add(step);
  };
  // Something may have joined the bar since the last time, such as the settings menu.
  useLayoutEffect(() => {
    if (over()) fit();
  });
  useLayoutEffect(() => {
    // The words change width when their font arrives, and My work when its count does.
    const wide = new ResizeObserver(fit);
    wide.observe(bar.current!);
    // Says more while there is no connection, and gives the room back after.
    wide.observe(bar.current!.querySelector('.off-menu')!);
    const words = new ResizeObserver(() => over() && fit());
    words.observe(bar.current!.querySelector('.topnav')!);
    void document.fonts?.ready.then(() => bar.current && fit());
    return () => (wide.disconnect(), words.disconnect());
  }, []);
  return bar;
}

/** A menu that opens under its button and closes on a click outside or Escape. */
function Menu({ label, className, children }: { label: ReactNode; className?: string; children: (close: () => void) => ReactNode }) {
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
    <div className={`menu ${className ?? ''}`} ref={box}>
      <button className={`menu-button ${open ? 'open' : ''}`} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {label}
      </button>
      {open && <div className="menu-pop">{children(() => setOpen(false))}</div>}
    </div>
  );
}

const avatarColor = (s: string) => `hsl(${[...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 0)} 55% 45%)`;

export function Shell({
  api,
  me,
  workspace,
  onWorkspace,
  project,
  projectKey,
  onProject,
  view,
  onView,
  onQuery,
  onOpenDashboard,
  onCreated,
  onSignOut,
  onOpenItem,
  onOpenRelease,
  live,
  notes,
  features,
  ownerOfServer,
  asking,
  title,
  children,
}: {
  api: Api;
  me: Me | null;
  workspace: string;
  onWorkspace: (id: string) => void;
  project: Project | null;
  projectKey: string;
  onProject: (key: string) => void;
  view: View;
  onView: (v: View) => void;
  onQuery: (q: string) => void;
  onOpenDashboard: (id: string) => void;
  /** A new item; `open` says whether to show it. */
  onCreated: (item: WorkItem, open: boolean) => void;
  onSignOut: () => void;
  onOpenItem: (ref: string) => void;
  onOpenRelease: (id: string) => void;
  live: boolean;
  /** The unread count and live pushes for the bell. */
  notes: NotificationsState;
  /** What the workspace turned on and off, so the pages of an off feature aren't listed. */
  features: FeatureSwitch[];
  /** Whether they approve sign-ups on this server. */
  ownerOfServer: boolean;
  /** How many people wait for that. */
  asking: number;
  /** Overrides the page title, such as the open board's name. */
  title?: string;
  children: ReactNode;
}) {
  const [projects, setProjects] = useState<{ key: string; name: string }[]>([]);
  // Until the list has been read, nobody knows whether this is someone's first look at Trace.
  const [noProjects, setNoProjects] = useState(false);
  // On a phone the sidebar opens over the page.
  const [drawer, setDrawer] = useState(false);
  useEffect(() => setDrawer(false), [view, projectKey]);
  const [queries, setQueries] = useState<SavedQuery[]>([]);
  const [boards, setBoards] = useState<DashboardSummary[]>([]);
  const [creating, setCreating] = useState(false);
  const [newProject, setNewProject] = useState(false);
  const [palette, setPalette] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [twoStepOpen, setTwoStepOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const waiting = useOffline().changes.length;
  const [text, setText] = useState('');
  const bar = useFit();
  const searchBox = useRef<HTMLInputElement>(null);
  // What is overdue or due today on My work, for the badge beside it. Read again on each page change.
  const [due, setDue] = useState<MyWorkDue | null>(null);
  useEffect(() => {
    if (!workspace) return;
    api.myWorkDue(localDay()).then(setDue, () => setDue(null));
  }, [api, workspace, view]);
  const dueBadge = due && (due.overdue || due.today) ? (
    <span
      className={`nav-badge${due.overdue ? '' : ' today'}`}
      title={`${due.overdue} overdue, ${due.today} due today, ${due.soon} due in the next 7 days`}
      aria-label={due.overdue ? `${due.overdue} overdue` : `${due.today} due today`}
    >
      {due.overdue || due.today}
    </span>
  ) : null;
  useEffect(() => {
    // Cmd/Ctrl+K opens the command menu, "/" jumps to search and "c" creates, as in Linear and Jira.
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && e.target.closest('input, textarea, select, [contenteditable]');
      const dialog = document.querySelector('.modal-back, .palette-back');
      if (e.key.toLowerCase() === 'k' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setPalette((o) => !o);
      } else if (!typing && !dialog && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if (e.key === '/') {
          e.preventDefault();
          searchBox.current?.focus();
        } else if (e.key === 'c' && project && (!project.permissions || project.permissions.includes('create_items'))) {
          e.preventDefault();
          setCreating(true);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [project]);
  const testing = isTestView(view);
  const docs = view === 'docs';
  const ws = me?.workspaces.find((w) => w.id === workspace);
  const admin = ws?.role === 'admin' || ws?.role === 'owner';
  const makesProjects = !!ws && ws.role !== 'viewer';
  const pages = pagesFor(PAGES, { project, admin, features, ownerOfServer });
  const sections = sectionsOf(pages, testing ? 'tests' : 'work');
  const page = pageOf(view);
  // Project admins (the Administrator role) run their project's settings without being workspace admins.
  const projectAdmin = admin || !!project?.permissions?.includes('administer');
  const canCreate = !project?.permissions || project.permissions.includes('create_items');

  useEffect(() => {
    if (!workspace) return;
    setNoProjects(false);
    api.projects().then((list) => (setProjects(list), setNoProjects(!list.length)), () => setProjects([]));
  }, [api, workspace]);
  const projectMade = (key: string) => {
    setNewProject(false);
    setNoProjects(false);
    api.projects().then(setProjects, () => {});
    onProject(key);
    onView('board');
  };

  const name = me?.account.name || me?.account.email || '';
  const initials = name.split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');

  return (
    <div className="shell">
      <header className="topbar" ref={bar}>
        <button className="nav-toggle" aria-label={drawer ? 'Close the menu' : 'Open the menu'} aria-expanded={drawer} onClick={() => setDrawer((o) => !o)}>
          <Icon name={drawer ? 'close' : 'list'} />
        </button>
        <button className="logo logo-home" title="For you" aria-label="Trace: go to For you" onClick={() => onView('home')}>
          <LogoMark /> Trace
        </button>
        <div className="app-switch" role="tablist" aria-label="Switch between Work, Wiki and Test Management">
          <button role="tab" aria-selected={!testing && !docs} className={!testing && !docs ? 'on' : ''} onClick={() => (testing || docs) && onView('board')}>
            <Icon name="board" /> Work
          </button>
          <button role="tab" aria-selected={docs} className={docs ? 'on' : ''} onClick={() => !docs && onView('docs')}>
            <Icon name="doc" /> Wiki
          </button>
          <button role="tab" aria-selected={testing} className={testing ? 'on' : ''} onClick={() => !testing && onView('tests')}>
            <Icon name="runs" /> Test Management
          </button>
        </div>
        <nav className="topnav">
          <button className={view === 'home' ? 'menu-button open' : 'menu-button'} onClick={() => onView('home')}>
            For you
          </button>
          <button className={view === 'mywork' ? 'menu-button open' : 'menu-button'} onClick={() => onView('mywork')}>
            My work
            {dueBadge}
          </button>
          <Menu label={<>Projects <Icon name="chevron" /></>}>
            {(close) => (
              <>
                <div className="menu-title">Projects in {ws?.name}</div>
                {projects.map((p) => (
                  <button key={p.key} className={p.key === projectKey ? 'current' : ''} onClick={() => (onProject(p.key), close())}>
                    <span className="proj-avatar small" style={{ background: avatarColor(p.key) }}>{p.key[0]}</span>
                    {p.name} <span className="meta">({p.key})</span>
                  </button>
                ))}
                {!projects.length && <p className="meta pad">No projects yet.</p>}
                {makesProjects && <div className="menu-sep" />}
                {makesProjects && <button onClick={() => (close(), setNewProject(true))}><Icon name="plus" /> Create project</button>}
              </>
            )}
          </Menu>
          <Menu label={<span onClick={() => api.savedQueries().then(setQueries, () => {})}>Filters <Icon name="chevron" /></span>}>
            {(close) => (
              <>
                <button onClick={() => (onQuery(projectKey ? `project = ${projectKey}` : ''), close())}>
                  <Icon name="search" /> Search work with TQL
                </button>
                {queries.length > 0 && <div className="menu-title">Saved filters</div>}
                {queries.map((q) => (
                  <button key={q.id} onClick={() => (onQuery(q.query), close())}>
                    <Icon name="filter" /> {q.name}
                  </button>
                ))}
              </>
            )}
          </Menu>
          <Menu label={<span onClick={() => api.dashboards().then(setBoards, () => {})}>Dashboards <Icon name="chevron" /></span>}>
            {(close) => (
              <>
                {boards.length > 0 && <div className="menu-title">Dashboards</div>}
                {boards.map((d) => (
                  <button key={d.id} onClick={() => (onOpenDashboard(d.id), close())}>
                    <Icon name="grid" /> {d.name}
                    {d.shared && <span className="meta"> · shared</span>}
                  </button>
                ))}
                <div className="menu-sep" />
                <button onClick={() => (onView('dashboards'), close())}>View all dashboards</button>
              </>
            )}
          </Menu>
          <button className={`menu-button nav-extra${view === 'automation' ? ' open' : ''}`} onClick={() => onView('automation')}>
            Automation
          </button>
          <button className={`menu-button nav-extra${view === 'apps' ? ' open' : ''}`} onClick={() => onView('apps')}>
            Apps
          </button>
        </nav>
        <button
          className="create-button"
          disabled={project ? !canCreate : !!projects.length || !makesProjects}
          title={project && !canCreate ? `Your role in ${project.key} (${project.role}) can't create work items` : undefined}
          // A work item needs a project, so the first thing to make in an empty workspace is one.
          onClick={() => (project ? setCreating(true) : setNewProject(true))}
        >
          <Icon name="plus" /> Create
        </button>
        <span className="spacer" />
        <form
          className="topsearch"
          onSubmit={(e) => {
            e.preventDefault();
            const t = text.trim();
            if (t) onQuery(/[=~<>]|\b(AND|OR|ORDER BY)\b/.test(t) ? t : `text ~ "${t.replace(/"/g, '')}"`);
          }}
        >
          <Icon name="search" />
          <input ref={searchBox} placeholder="Search work" value={text} onChange={(e) => setText(e.target.value)} aria-label="Search work" />
          <button type="button" className="kbd-button" title="Command menu" aria-label="Open command menu" onClick={() => setPalette(true)}>
            <kbd>{/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl'} K</kbd>
          </button>
        </form>
        {ownerOfServer && asking > 0 && view !== 'access-requests' && (
          <button className="menu-button asking" onClick={() => onView('access-requests')}>
            Approve <span className="nav-badge">{asking}</span>
          </button>
        )}
        <NotificationBell api={api} notes={notes} onOpenItem={onOpenItem} onOpenRelease={onOpenRelease} onSeeAll={() => onView('notifications')} />
        <Menu label={<OfflineBadge live={live} />} className="icon-menu right off-menu">
          {() => <OfflinePanel live={live} workspace={workspace} projectKey={projectKey} projectName={project?.name ?? projectKey} />}
        </Menu>
        {admin && (
          <Menu label={<Icon name="gear" />} className="icon-menu right">
            {(close) => (
              <>
                <div className="menu-title">Settings</div>
                {PAGES.filter((p) => p.settings && (!p.ownerOfServer || ownerOfServer)).sort((a, b) => a.settings!.order - b.settings!.order).map((p) => (
                  <button key={p.id} disabled={p.scope === 'project' && !project} onClick={() => (onView(p.id), close())}>
                    <Icon name={p.id === 'integrations' ? 'plug' : p.icon} /> {p.settings!.label}
                  </button>
                ))}
              </>
            )}
          </Menu>
        )}
        <Menu label={<span className="avatar" style={{ background: avatarColor(name) }}>{initials}</span>} className="icon-menu right">
          {(close) => (
            <>
              <div className="account">
                <b>{me?.account.name}</b>
                <span className="meta">{me?.account.email}</span>
              </div>
              <div className="menu-title">Workspace</div>
              {me?.workspaces.map((w) => (
                <button key={w.id} className={w.id === workspace ? 'current' : ''} onClick={() => (onWorkspace(w.id), close())}>
                  {w.name} <span className="meta">{tr(w.role)}</span>
                </button>
              ))}
              <div className="menu-title" id="theme-title">Theme</div>
              <ThemePick />
              <label className="menu-title" htmlFor="language">Language</label>
              <LanguagePick id="language" />
              <div className="menu-sep" />
              {me?.authMethod === 'password' && <button onClick={() => (close(), setPasswordOpen(true))}>Change password</button>}
              {me?.authMethod === 'password' && <button onClick={() => (close(), setTwoStepOpen(true))}>Two-step sign-in</button>}
              <button onClick={() => (close(), waiting ? setSigningOut(true) : onSignOut())}>Sign out</button>
            </>
          )}
        </Menu>
      </header>

      <div
        className={`frame${drawer ? ' drawer-open' : ''}`}
        onClick={(e) => {
          // A choice in the menu closes it, also one that stays on this page, such as another Wiki page; so does a click beside it.
          const at = e.target as HTMLElement;
          if (drawer && (at.matches('.drawer-back') || at.closest('.sidebar .side-section button, .docs-side-link, .docs-node-title'))) setDrawer(false);
        }}
      >
        {drawer && <div className="drawer-back" />}
        {(view === 'home' || view === 'mywork' || view === 'notifications') && (
          <aside className="sidebar home">
            <div className="side-section">
              <button className={view === 'home' ? 'active' : ''} onClick={() => onView('home')}>
                <Icon name="user" /> For you
              </button>
              <button className={view === 'mywork' ? 'active' : ''} onClick={() => onView('mywork')}>
                <Icon name="check" /> My work
                {dueBadge}
              </button>
              <button className={view === 'notifications' ? 'active' : ''} onClick={() => onView('notifications')}>
                <Icon name="bell" /> Notifications
                {notes.unread > 0 && <span className="nav-badge info">{notes.unread > 99 ? '99+' : notes.unread}</span>}
              </button>
              <button onClick={() => onView('dashboards')} disabled={!project}>
                <Icon name="grid" /> Dashboards
              </button>
              <button onClick={() => onQuery('')}>
                <Icon name="filter" /> Filters
              </button>
            </div>
            <div className="side-section">
              <div className="side-title">Projects</div>
              {projects.map((p) => (
                <button key={p.key} className="side-project" onClick={() => onProject(p.key)} title={`${p.name} (${p.key})`}>
                  <span className="proj-avatar small" style={{ background: avatarColor(p.key) }}>{p.key[0]}</span>
                  <span>{p.name}</span>
                </button>
              ))}
              {!projects.length && <p className="meta pad">No projects yet.</p>}
              {makesProjects && <button onClick={() => setNewProject(true)}><Icon name="plus" /> Create project</button>}
            </div>
          </aside>
        )}
        {project && view !== 'home' && view !== 'mywork' && view !== 'notifications' && (
          <aside className={`sidebar ${testing ? 'tm' : ''} ${docs ? 'with-docs' : ''}`}>
            <div className="proj-head">
              <span className="proj-avatar" style={{ background: avatarColor(project.key) }}>{project.key[0]}</span>
              <div>
                <b>{project.name}</b>
                <span className="meta">{testing ? 'Test Management' : docs ? 'Wiki' : 'Software project'}</span>
                {project.role && <span className="meta role">{tr(project.role)}</span>}
              </div>
            </div>
            {/* In the Wiki, its own navigation (For you, spaces, a space's pages) takes Planning's place. */}
            {docs && <div id="docs-nav" className="side-docs" />}
            {!docs && sections.map((s) => (
              <div key={s.title} className="side-section">
                <div className="side-title">{s.title}</div>
                {s.items.map((i) => (
                  <button key={i.id} className={view === i.id ? 'active' : ''} onClick={() => onView(i.id)}>
                    <Icon name={i.icon} /> {i.title}
                  </button>
                ))}
              </div>
            ))}
            <div className="side-section phone-only">
              <button onClick={() => onView('home')}><Icon name="user" /> For you</button>
              <button onClick={() => onView('dashboards')}><Icon name="grid" /> Dashboards</button>
              <button onClick={() => onView('automation')}><Icon name="bolt" /> Automation</button>
              <button onClick={() => onView('apps')}><Icon name="apps" /> Apps</button>
            </div>
            <div className="side-section bottom">
              {!testing && (
                <button onClick={() => onView('mywork')}>
                  <Icon name="check" /> My work
                  {dueBadge}
                </button>
              )}
              {!testing && (
                <button className={view === 'search' ? 'active' : ''} onClick={() => onQuery(`project = ${project.key}`)}>
                  <Icon name="filter" /> All work
                </button>
              )}
              {projectAdmin && (
                <button className={view === 'integrations' ? 'active' : ''} onClick={() => onView('integrations')}>
                  <Icon name="gear" /> Project settings
                </button>
              )}
            </div>
          </aside>
        )}
        <main className="content">
          {!page?.bare && title !== '' && <div className="crumbs">
            {project && !isGlobalView(view) ? (
              <>
                {testing ? 'Test Management' : 'Projects'} <span>/</span> {project.name} <span>/</span> <b>{title ?? page?.title}</b>
              </>
            ) : (
              <b>{title ?? page?.title}</b>
            )}
          </div>}
          {view === 'home' && noProjects && makesProjects && (
            <section className="first-steps">
              <h2>Start with a project</h2>
              <p className="meta">
                A project holds tickets, tests and a Wiki. Make your own, or look around first in a demo: an online shop with tickets,
                test cases, a test run and a Wiki. You can delete it later.
              </p>
              <div className="first-steps-actions">
                <button className="primary" onClick={() => setNewProject(true)}>Create project</button>
                <Suspense fallback={null}>
                  <DemoProject api={api} me={ws?.user_id ?? ''} taken={[]} onCreated={projectMade} />
                </Suspense>
              </div>
            </section>
          )}
          {!project && !isGlobalView(view) && (
            <div className="empty-state">
              <span className="empty-icon"><Icon name="board" /></span>
              <h3>No project open</h3>
              {projects.length > 0 && <p className="meta">Pick a project from the Projects menu, or press {/Mac/.test(navigator.platform) ? '⌘' : 'Ctrl'} K to jump to one.</p>}
              {!projects.length && makesProjects && <button className="primary" onClick={() => setNewProject(true)}>Create project</button>}
            </div>
          )}
          {children}
        </main>
      </div>

      {palette && (
        <CommandMenu
          api={api}
          projects={projects}
          projectKey={project ? projectKey : ''}
          pages={pages}
          onClose={() => setPalette(false)}
          onProject={onProject}
          onView={onView}
          onQuery={onQuery}
          onCreate={() => setCreating(true)}
          onCreateProject={makesProjects ? () => setNewProject(true) : undefined}
          onOpenItem={onOpenItem}
        />
      )}
      {newProject && (
        <Suspense fallback={null}>
          <CreateProject
            api={api}
            taken={projects.map((p) => p.key)}
            onClose={() => setNewProject(false)}
            me={ws?.user_id ?? ''}
            onCreated={projectMade}
          />
        </Suspense>
      )}
      {twoStepOpen && me && (
        <Suspense fallback={null}>
          <TwoStepDialog api={api} email={me.account.email} onClose={() => setTwoStepOpen(false)} />
        </Suspense>
      )}
      {signingOut && <SignOutWarning count={waiting} onStay={() => setSigningOut(false)} onSignOut={onSignOut} />}
      {passwordOpen && (
        <Suspense fallback={null}>
          <ChangePassword api={api} onClose={() => setPasswordOpen(false)} />
        </Suspense>
      )}
      {creating && project && (
        <Suspense fallback={null}>
          <CreateDialog
            api={api}
            me={me?.account.email ?? ''}
            project={project}
            projects={projects}
            onClose={() => setCreating(false)}
            onCreated={(item, open) => {
              if (open) setCreating(false);
              onCreated(item, open);
            }}
            onEditForm={(key) => {
              setCreating(false);
              if (key !== projectKey) onProject(key);
              openSettings('fields');
              onView('integrations');
            }}
          />
        </Suspense>
      )}
    </div>
  );
}

function ThemePick() {
  const [theme, pick] = useState(savedTheme);
  return (
    <div className="theme-pick" role="radiogroup" aria-labelledby="theme-title">
      {THEMES.map((t) => (
        <button key={t.id} role="radio" aria-checked={theme === t.id} title={t.id === 'auto' ? 'Follow this device' : undefined} onClick={() => (setTheme(t.id), pick(t.id))}>{tr(t.label)}</button>
      ))}
    </div>
  );
}
