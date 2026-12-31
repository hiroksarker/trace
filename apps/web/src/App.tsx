import { tr } from './i18n';
import type { MqttClient } from 'mqtt';
import { lazy, type ReactNode, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Boundary } from './engine/Boundary';
import type { PageContext, ProjectPageContext, View } from './engine/define';
import { isGlobalView, lockedBy, pageOf, turnedOff } from './engine/pages';
import { EndsSoon, Upgrade } from './features/Upgrade';
import * as offline from './offline/client';
import { bring } from './offline/download';
import { useNotifications } from './Notifications';
import { Icon } from './icons';
import { LanguagePick } from './i18n/LanguagePick';
import { LogoMark, Priority } from './ui';
import { CodeInput } from './account/CodeInput';
import { FinishSignUp, SignUp } from './signup/SignUp';
import { Waiting } from './signup/Waiting';
import { Shell } from './Shell';
import { CompleteSprintDialog, SprintDialog, SprintHeader } from './Backlog';
import { boardRows, GROUPINGS, isGrouping, rowChange, type BoardRow, type Grouping } from './board/rows';
import './board/rows.css';
import { acceptInvite, activeSprints, Api, can, forgotPassword, linkOwner, login, needsCode, passwordEmail, registerOpen, ssoExchange, ssoProviders, STATUSES, type Me, type Project, type Component, type Status, type WorkflowState, type WorkItem, type Board as BoardDef, type BoardState, type WipReport, type FeatureSwitch } from './api';

// Every other page is in a *.pages.tsx file, found by engine/pages.
const StoryPanel = lazy(() => import('./StoryPanel').then((m) => ({ default: m.StoryPanel })));
const TwoStep = lazy(() => import('./account/TwoStep').then((m) => ({ default: m.TwoStep })));
const BoardSettings = lazy(() => import('./BoardSettings').then((m) => ({ default: m.BoardSettings })));

/** How long live changes are gathered before one reload, so an import's many events don't each fetch the board. */
const LIVE_WAIT = 1000;

const saved = (k: string) => localStorage.getItem(`trace.${k}`) ?? '';

/** The logo marks drawn simply in each brand's colors, for the sign-in buttons. */
function BrandMark({ id }: { id: string }) {
  if (id === 'saml') return <Icon name="key" />;
  if (id === 'microsoft')
    return (
      <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
        <rect x="1" y="1" width="7.5" height="7.5" fill="#f25022" />
        <rect x="9.5" y="1" width="7.5" height="7.5" fill="#7fba00" />
        <rect x="1" y="9.5" width="7.5" height="7.5" fill="#00a4ef" />
        <rect x="9.5" y="9.5" width="7.5" height="7.5" fill="#ffb900" />
      </svg>
    );
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
      <circle cx="9" cy="9" r="7.5" fill="none" stroke="#4285f4" strokeWidth="3" strokeDasharray="12 4 12 19" />
    </svg>
  );
}

/** The sign-in screens' frame: the picture on the left, a form on the right. */
function LoginPage({ children }: { children: ReactNode }) {
  return (
    <div className="login-page">
      <section className="login-hero" aria-hidden="true">
        <span className="logo"><LogoMark /> Trace</span>
        <div>
          <h2>Plan the work. Prove it works. Ship with confidence.</h2>
          <ol className="trace-demo">
            <li>
              <span className="trace-node"><Icon name="story" /></span>
              <div>
                <b>SHOP-2 Pay by card at checkout</b>
                <span>3 acceptance criteria</span>
              </div>
            </li>
            <li>
              <span className="trace-node"><Icon name="runs" /></span>
              <div>
                <b>12 test cases linked</b>
                <span className="trace-results"><i className="pass" style={{ flex: 11 }} /><i className="fail" style={{ flex: 1 }} /></span>
              </div>
            </li>
            <li>
              <span className="trace-node"><Icon name="readiness" /></span>
              <div>
                <b>Release 2.0 scores 92</b>
                <span>Ready to ship, with the evidence behind it</span>
              </div>
            </li>
          </ol>
        </div>
        <span className="meta">Project and test management in one place</span>
      </section>
      {children}
      <LanguagePick />
    </div>
  );
}

function Login({ onToken }: { onToken: (token: string) => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [providers, setProviders] = useState<{ id: string; name: string }[]>([]);
  const [forgot, setForgot] = useState(false);
  const [canRegister, setCanRegister] = useState(false);
  const [joining, setJoining] = useState(false);
  // Set once the password was right and the account wants a second step.
  const [asking, setAsking] = useState(false);
  const [code, setCode] = useState('');
  const [recovery, setRecovery] = useState(false);
  // A session whose sign-in ended the password the account had before. The person reads that first.
  const [ended, setEnded] = useState<string | null>(null);

  useEffect(() => {
    ssoProviders().then(setProviders, () => setProviders([]));
    registerOpen().then(setCanRegister, () => setCanRegister(false));
    // Back from Google, Microsoft or a SAML provider: the address ends with #sso_code=... or #sso_error=...
    const hash = new URLSearchParams(window.location.hash.slice(1));
    const code = hash.get('sso_code');
    const failed = hash.get('sso_error');
    if (code || failed) history.replaceState(null, '', window.location.pathname + window.location.search);
    if (failed) setError(failed);
    if (code) {
      setBusy(true);
      ssoExchange(code).then(hash.get('sso_password_ended') ? setEnded : onToken, (e) => {
        setError((e as Error).message);
        setBusy(false);
      });
    }
  }, []);

  return (
    <LoginPage>
      {ended ? (
        <div className="login">
          <h1>Your old password no longer works</h1>
          <p className="meta login-sub">This is the first time you showed that this email is yours. In case someone else made the account, Trace ended its password, two-step sign-in, sessions and tokens. Sign in this way from now on, and make new tokens for your scripts and CI.</p>
          <button onClick={() => onToken(ended)}>Continue</button>
        </div>
      ) : forgot ? <Forgot email={email} onBack={() => setForgot(false)} /> : joining ? <SignUp email={email} onBack={() => setJoining(false)} /> : (
      <form
        className="login"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            onToken(await login(email, password, asking ? code : undefined));
          } catch (err) {
            setError(needsCode(err) && !asking ? '' : (err as Error).message);
            setAsking(needsCode(err));
            setCode('');
          } finally {
            setBusy(false);
          }
        }}
      >
        {asking ? (
          <>
            <h1>Check your phone</h1>
            <p className="meta login-sub">{recovery ? 'Type one of the recovery codes you kept. Each works once.' : <>Type the 6 digits your authenticator app shows for <b>{email}</b>.</>}</p>
            <CodeInput value={code} onChange={setCode} recovery={recovery} label={recovery ? 'Recovery code' : 'Code from your app'} />
            <button disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
            {error && <p className="error" role="alert">{error}</p>}
            <button type="button" className="link login-forgot" onClick={() => (setRecovery(!recovery), setCode(''), setError(''))}>{recovery ? 'Use my phone' : 'I don’t have my phone'}</button>
            <button type="button" className="link login-forgot" onClick={() => (setAsking(false), setRecovery(false), setError(''))}>Back</button>
          </>
        ) : (
        <>
        <h1>Sign in to Trace</h1>
        <p className="meta login-sub">Welcome back. Pick up where your team left off.</p>
        {providers.map((p) => (
          <a key={p.id} className="sso-button" href={`/v1/auth/sso/${p.id}/start${email ? `?hint=${encodeURIComponent(email)}` : ''}`}>
            <BrandMark id={p.id} /> Continue with {p.name}
          </a>
        ))}
        {providers.length > 0 && <div className="or">or with your password</div>}
        <input type="email" placeholder="Email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
        <input type="password" placeholder="Password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        <button disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        {error && <p className="error">{error}</p>}
        <button type="button" className="link login-forgot" onClick={() => setForgot(true)}>Forgot your password?</button>
        {canRegister && <p className="login-new">New to Trace? <button type="button" className="link login-forgot" onClick={() => setJoining(true)}>Create an account</button></p>}
        </>
        )}
      </form>
      )}
    </LoginPage>
  );
}

/** Asks for a link by email or, on a server without email, says who can make one. */
function Forgot({ email: typed, onBack }: { email: string; onBack: () => void }) {
  const [email, setEmail] = useState(typed);
  const [mail, setMail] = useState<boolean | null>(null);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    passwordEmail().then(setMail, () => setMail(false));
  }, []);
  return (
    <form
      className="login"
      onSubmit={(e) => {
        e.preventDefault();
        setError('');
        forgotPassword(email).then(() => setSent(true), (err) => setError((err as Error).message));
      }}
    >
      <h1>Forgot your password?</h1>
      {sent ? (
        <p role="status">If {email} has an account with a password, a link to set a new one is on its way. It works for 24 hours.</p>
      ) : mail === false ? (
        <p>Ask an admin of your workspace for a password link. They make one under Settings, People. This server doesn’t send email.</p>
      ) : (
        <>
          <p className="meta login-sub">We’ll email you a link to set a new one.</p>
          <input type="email" placeholder="Email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
          <button disabled={mail === null}>Email me a link</button>
        </>
      )}
      {error && <p className="error">{error}</p>}
      <button type="button" className="link login-forgot" onClick={onBack}>Back to sign in</button>
    </form>
  );
}

/** Where an invite or password link lands: choose a password, and you are in. */
function SetPassword({ link, onToken, onBack }: { link: string; onToken: (token: string) => void; onBack: () => void }) {
  const [who, setWho] = useState<{ email: string; name: string; reset: boolean } | null>(null);
  const [dead, setDead] = useState('');
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [code, setCode] = useState('');
  useEffect(() => {
    linkOwner(link).then(setWho, (e) => setDead((e as Error).message));
  }, [link]);
  return (
    <LoginPage>
      <form
        className="login"
        onSubmit={(e) => {
          e.preventDefault();
          if (password !== again) return setError(tr('The passwords don’t match.'));
          setBusy(true);
          setError('');
          acceptInvite(link, password, asking ? code : undefined).then(onToken, (err) => {
            setError(needsCode(err) && !asking ? '' : (err as Error).message);
            if (needsCode(err)) (setAsking(true), setCode(''));
            setBusy(false);
          });
        }}
      >
        <h1>{dead ? 'This link doesn’t work' : who?.reset ? 'Set a new password' : 'Welcome to Trace'}</h1>
        {dead && <p className="error">{dead}</p>}
        {who && (
          <>
            <p className="meta login-sub">
              {who.reset ? 'For your account' : `Hi ${who.name}. Choose a password for`} <b>{who.email}</b>
            </p>
            <input type="email" autoComplete="username" value={who.email} readOnly hidden />
            <input type="password" placeholder="Password, 10 characters or more" aria-label="Password" autoComplete="new-password" minLength={10} maxLength={200} autoFocus required value={password} onChange={(e) => setPassword(e.target.value)} />
            <input type="password" placeholder="The same password again" aria-label="The same password again" autoComplete="new-password" required value={again} onChange={(e) => setAgain(e.target.value)} />
            {asking && (
              <>
                <p className="meta login-sub">This account has two-step sign-in. Type the code from your authenticator app, or a recovery code.</p>
                <CodeInput value={code} onChange={setCode} recovery label="Code" />
              </>
            )}
            <button disabled={busy}>{who.reset ? 'Set password and sign in' : 'Get started'}</button>
          </>
        )}
        {error && <p className="error">{error}</p>}
        <button type="button" className="link login-forgot" onClick={onBack}>Go to sign in</button>
      </form>
    </LoginPage>
  );
}

const DONE_SHOWN = 20;

/** A link's token from the address: #invite=... or #signup=... */
const linkIn = (kind: string) => new URLSearchParams(window.location.hash.slice(1)).get(kind) ?? '';

export function App() {
  const [token, setToken] = useState(saved('token'));
  const [joinLink, setJoinLink] = useState(() => linkIn('signup'));
  // An invite or password link (#invite=...) comes first, even when someone is signed in here.
  const [link, setLink] = useState(() => linkIn('invite'));
  useEffect(() => {
    if (link || joinLink) history.replaceState(null, '', window.location.pathname + window.location.search);
    const again = () => {
      if (linkIn('invite')) setLink(linkIn('invite'));
      if (linkIn('signup')) setJoinLink(linkIn('signup'));
    };
    window.addEventListener('hashchange', again);
    return () => window.removeEventListener('hashchange', again);
  }, [link, joinLink]);
  if (link) {
    return (
      <SetPassword
        key={link}
        link={link}
        onToken={(t) => {
          localStorage.setItem('trace.token', t);
          setToken(t);
          setLink('');
        }}
        onBack={() => setLink('')}
      />
    );
  }
  if (joinLink) {
    return (
      <LoginPage>
        <FinishSignUp
          key={joinLink}
          link={joinLink}
          onToken={(t) => {
            localStorage.setItem('trace.token', t);
            setToken(t);
            setJoinLink('');
          }}
          onBack={() => setJoinLink('')}
        />
      </LoginPage>
    );
  }
  if (!token) {
    return (
      <Login
        onToken={(t) => {
          localStorage.setItem('trace.token', t);
          setToken(t);
        }}
      />
    );
  }
  return (
    <Board
      key={token}
      token={token}
      onSignOut={() => {
        localStorage.removeItem('trace.token');
        setToken('');
      }}
    />
  );
}

/** A board column as laid out: its statuses, and the stage of the first (where a drop lands). */
interface Lane {
  id: string;
  name: string;
  states: BoardState[];
  stage: Status;
  /** The most cards the column should hold. */
  wip?: number | null;
}

/** True when an item's issue type is one the team added, such as QA Subtask, not a built-in name. */
const isOwnType = (i: WorkItem) => !!i.issue_type && i.issue_type.toLowerCase() !== i.type;

function Board({ token, onSignOut }: { token: string; onSignOut: () => void }) {
  const [me, setMe] = useState<Me | null>(null);
  const [workspace, setWorkspace] = useState(saved('workspace'));
  const [key, setKey] = useState(saved('project'));
  const [project, setProject] = useState<Project | null>(null);
  const [items, setItems] = useState<WorkItem[]>([]);
  const [workflow, setWorkflow] = useState<WorkflowState[]>([]);
  const [components, setComponents] = useState<Component[]>([]);
  // Like Jira, a project can have several boards; each remembers which one was open last.
  const [boards, setBoards] = useState<BoardDef[]>([]);
  const [boardId, setBoardId] = useState('');
  // The refs a board's filter lets in, or null when it shows all of the project's work.
  const [boardRefs, setBoardRefs] = useState<Set<string> | null>(null);
  const [editing, setEditing] = useState<BoardDef | 'new' | null>(null);
  // Board filter: one component's items, or '' for all.
  const [component, setComponent] = useState('');
  // Quick filter: cards whose title or key has this text.
  const [find, setFind] = useState('');
  const [dragOver, setDragOver] = useState('');
  // Like Jira's board option, subtasks can show as cards or stay on their parents only.
  const [showSubtasks, setShowSubtasks] = useState(localStorage.getItem('trace.subtasks') !== 'hide');
  // Rows across the board (Jira's swimlanes), and the ones folded away.
  const [grouping, setGrouping] = useState<Grouping>(() => {
    const by = localStorage.getItem('trace.board.rows');
    return isGrouping(by) ? by : '';
  });
  const [foldedRows, setFoldedRows] = useState<Set<string>>(new Set());
  const [people, setPeople] = useState<{ id: string; name: string }[]>([]);
  const [error, setError] = useState('');
  const [live, setLive] = useState(false);
  // A link from a notification email (?item=WEB-12) opens that item.
  const [open, setOpen] = useState(() => {
    const ref = new URLSearchParams(window.location.search).get('item') ?? '';
    return /^[A-Za-z][A-Za-z0-9]{1,9}-\d+$/.test(ref) ? ref.toUpperCase() : '';
  });
  // Counts closed item panels, so pages that show item data can reload after an edit.
  const [closed, setClosed] = useState(0);
  const closeItem = useCallback(() => (setOpen(''), setClosed((n) => n + 1)), []);
  // The address names the open item, so it can be shared, and a reload opens it again.
  useEffect(() => {
    const url = new URL(window.location.href);
    if ((url.searchParams.get('item') ?? '') === open) return;
    if (open) url.searchParams.set('item', open);
    else url.searchParams.delete('item');
    history.replaceState(null, '', url);
  }, [open]);
  // The open release, also named in the address (?release=...); none shows the list of releases.
  const [releaseId, setReleaseId] = useState(() => {
    const id = new URLSearchParams(window.location.search).get('release') ?? '';
    return /^[0-9a-f-]{36}$/i.test(id) ? id : '';
  });
  // Goes up when someone changes the open item, so its page reads again.
  const [pulse, setPulse] = useState(0);
  const openRef = useRef('');
  openRef.current = open;
  // Like Jira, the Done column shows recent work first and folds the long tail away.
  const [showAllDone, setShowAllDone] = useState(false);
  // The sprint dialog open from the board's sprint header.
  const [sprintDialog, setSprintDialog] = useState<'edit' | 'complete' | null>(null);
  // Who holds more work in progress than the project's limit.
  const [wip, setWip] = useState<WipReport | null>(null);
  const board = boards.find((b) => b.id === boardId) ?? boards[0];
  // The board's columns, each with one or more statuses; without boards, one column per status.
  const columns: Lane[] = board
    ? board.columns.map((c, n) => ({ id: `${n}:${c.name}`, name: c.name, states: c.states, stage: c.states[0]?.stage ?? 'backlog', wip: c.wip ?? null }))
    : (workflow.length
        ? workflow.map((s) => ({ id: s.id, name: s.name, stage: s.stage }))
        : STATUSES.map((s) => ({ id: s.id, name: s.label, stage: s.id }))
      ).map((s) => ({ id: s.id, name: s.name, stage: s.stage, states: [{ id: s.id, name: s.name, stage: s.stage }] }));
  // An item without a status sits in the first column of its stage; one whose status is in no column stays off.
  // A status the board has no column for falls back to the first column of its stage, so no item goes missing.
  const columnOf = (i: WorkItem) =>
    (i.state_id && workflow.some((s) => s.id === i.state_id)
      ? columns.find((c) => c.states.some((s) => s.id === i.state_id))
      : undefined) ?? columns.find((c) => c.states.some((s) => s.stage === i.status));
  // Like a Jira scrum board, the board shows the running sprint's work only (the server sends no more).
  const sprints = project?.sprints ?? [];
  const current = activeSprints(sprints);
  // A kanban board shows work whatever the sprint.
  const kanban = board?.mode === 'kanban';
  const sprintIds: Set<string> | null = !sprints.length || kanban ? null : new Set(current.map((s) => s.id));
  const inSprint = (i: WorkItem) => !sprintIds || (!!i.sprint_id && sprintIds.has(i.sprint_id));
  const onBoard = items.filter((i) => (!boardRefs || boardRefs.has(i.ref)) && inSprint(i) && columnOf(i));
  const needle = find.trim().toLowerCase();
  const shown = onBoard.filter(
    (i) =>
      (!component || i.components?.includes(component)) &&
      (showSubtasks || !i.subtask) &&
      (!needle || i.title.toLowerCase().includes(needle) || i.ref.toLowerCase().includes(needle)),
  );
  const inColumn = (col: Lane, from = shown) => from.filter((i) => columnOf(i)?.id === col.id);
  const columnItems = (col: Lane, from = shown) => {
    const list = inColumn(col, from);
    if (!col.states.length || col.states.some((s) => s.stage !== 'done')) return list;
    const recent = [...list].sort((a, b) => (b.updated_at ?? '').localeCompare(a.updated_at ?? ''));
    return showAllDone ? recent : recent.slice(0, DONE_SHOWN);
  };
  // Everyone lands on For you, as in Jira, or on the dashboard they picked as their start page.
  const [view, setView] = useState<View>(releaseId ? 'release' : 'home');
  useEffect(() => {
    const shown = view === 'release' ? releaseId : '';
    const url = new URL(window.location.href);
    if ((url.searchParams.get('release') ?? '') === shown) return;
    if (shown) url.searchParams.set('release', shown);
    else url.searchParams.delete('release');
    history.replaceState(null, '', url);
  }, [releaseId, view]);
  const openRelease = useCallback((id: string) => (setReleaseId(id), setOpen(''), setView('release')), []);
  // False until the start page is known, so a dashboard start page doesn't flash For you first.
  const [landed, setLanded] = useState(false);
  const landedIn = useRef('');
  // The run to show when another test page opens one.
  const [runRef, setRunRef] = useState('');
  // The docs page to open, from a link elsewhere (an item's panel), such as "SHOP-DOC-3".
  const [docRef, setDocRef] = useState('');
  // What each page was last opened with.
  const [params, setParams] = useState<Record<View, Record<string, string>>>({});
  const go = useCallback((v: View, p?: Record<string, string>) => {
    if (p) setParams((all) => ({ ...all, [v]: p }));
    setView(v);
  }, []);
  const openDoc = useCallback((ref: string) => {
    const k = ref.replace(/-DOC-\d+$/, '');
    if (k !== key) {
      localStorage.setItem(`trace.doc.${k}`, ref.replace(/^.*-DOC-/, ''));
      setKey(k);
      localStorage.setItem('trace.project', k);
    }
    setDocRef(ref);
    setOpen('');
    setView('docs');
  }, [key]);
  const openProject = (k: string) => {
    setKey(k);
    setComponent('');
    if (k !== key) {
      setBoards([]);
      setBoardRefs(null);
    }
    setView('board');
  };
  const openRun = (ref: string) => {
    setRunRef(ref);
    setView('runs');
  };
  const [dashboardId, setDashboardId] = useState<string | undefined>();
  const openDashboard = (id: string) => {
    setDashboardId(id);
    setView('dashboards');
  };
  const [query, setQuery] = useState('');
  const runQuery = (q: string) => {
    setQuery(q);
    setView('search');
  };

  const api = useMemo(() => new Api(token, workspace), [token, workspace]);
  const notes = useNotifications(api, me, workspace, token);
  const mine = me?.workspaces.find((w) => w.id === workspace);
  const admin = ['admin', 'owner'].includes(mine?.role ?? '');

  const signIn = useCallback(async () => {
    const own = new Api(token, '');
    try {
      const m = await own.me();
      await offline.start(m, own.send);
      setMe(m);
      setError('');
      setWorkspace((w) => (m.workspaces.some((x) => x.id === w) ? w : m.workspaces[0]?.id ?? ''));
    } catch (e) {
      // Only an expired or revoked token signs out. Without a connection it may be fine.
      if ((e as { status?: number }).status === 401) onSignOut();
      else setError((e as Error).message);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- onSignOut is a new function each time
  }, [token]);
  useEffect(() => void signIn(), [signIn]);
  useEffect(() => void offline.tidy(), []);

  // The parts of Trace this workspace has turned off. If that can't be read, every page shows and the API decides.
  const [features, setFeatures] = useState<FeatureSwitch[]>([]);
  useEffect(() => {
    if (!me || !workspace) return;
    api.featureSwitches().then(setFeatures, () => setFeatures([]));
  }, [api, me, workspace]);

  // On a hosted Trace, one person approves the sign-ups.
  const [ownerOfServer, setOwnerOfServer] = useState(false);
  const [asking, setAsking] = useState(0);
  useEffect(() => {
    if (!me?.workspaces.length) return;
    const look = () => api.accessRequest().then((a) => (setOwnerOfServer(a.decides), setAsking(a.waiting)), () => {});
    void look();
    // Only the one who decides hears of new requests, so nobody else keeps asking.
    const timer = ownerOfServer ? setInterval(look, 60_000) : undefined;
    return () => clearInterval(timer);
  }, [api, me, view, ownerOfServer]);

  // Once per workspace: land on the start page the person picked.
  useEffect(() => {
    if (!me || !workspace || landedIn.current === workspace) return;
    landedIn.current = workspace;
    api.home().then(
      (h) => {
        if (h.landing) {
          setDashboardId(h.landing);
          setView((v) => (v === 'home' ? 'dashboards' : v));
        }
      },
      () => {},
    ).finally(() => setLanded(true));
  }, [api, me, workspace]);

  // Open the first project rather than an empty page when none was picked yet.
  useEffect(() => {
    if (!me || !workspace || key) return;
    api.projects().then((ps) => ps[0] && setKey(ps[0].key), () => {});
  }, [api, me, workspace, key]);

  const showing = useRef(view);
  showing.current = view;
  const load = useCallback(async () => {
    if (!me || !workspace || !key) return;
    try {
      // The board's own data waits for nothing else; any other page can open as soon as the project is known.
      const projectNow = api.project(key).then((p) => {
        if (showing.current !== 'board') setProject(p);
        return p;
      });
      const [p, flow, parts, all, wipNow] = await Promise.all([
        projectNow,
        api.workflow(key).catch(() => [] as WorkflowState[]),
        api.components(key).catch(() => [] as Component[]),
        api.boards(key).catch(() => [] as BoardDef[]),
        api.wip(key).catch(() => null),
      ]);
      const pick = all.find((b) => b.id === (localStorage.getItem(`trace.board.${key}`) ?? '')) ?? all[0];
      const [list, refs] = await Promise.all([
        // Only what the board shows: the running sprint (or, on a kanban board, open work), not the whole project.
        api.boardItems(key, pick?.mode === 'kanban'),
        pick?.query ? api.board(key, pick.id).then((b) => b.refs ?? null) : Promise.resolve(null),
      ]);
      setWip(wipNow);
      setBoards(all);
      setBoardId(pick?.id ?? '');
      setBoardRefs(refs ? new Set(refs) : null);
      setProject(p);
      setItems(list);
      setWorkflow(flow);
      setComponents(parts);
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }, [api, me, workspace, key]);

  useEffect(() => {
    localStorage.setItem('trace.workspace', workspace);
    localStorage.setItem('trace.project', key);
    load();
  }, [load, workspace, key]);

  // Live updates: any change in this project, from a person, an agent or CI, reloads the board.
  useEffect(() => {
    if (!me || !workspace || !key) return;
    const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/mqtt`;
    let client: MqttClient | undefined;
    let gone = false;
    let waiting: ReturnType<typeof setTimeout> | undefined;
    // The MQTT library is a third of the app's code, and the page is usable before it arrives.
    void import('mqtt').then(({ default: mqtt }) => {
      if (gone) return;
      // Its own timer would be a worker from a blob: address, which Trace's Content-Security-Policy blocks.
      // The broker checks the token and only allows this workspace's topics.
      const c = mqtt.connect(url, { timerVariant: 'native', reconnectPeriod: 3000, username: me.account.email, password: token });
      client = c;
      c.on('connect', () => {
        setLive(true);
        if (!offline.getState().online) void offline.look();
        c.subscribe(`trace/${workspace}/${key}/events`, { qos: 1 });
      });
      c.on('close', () => setLive(false));
      c.on('message', (_topic, payload) => {
        try {
          if (openRef.current && JSON.parse(payload.toString()).ref === openRef.current) setPulse((n) => n + 1);
        } catch {
          // Not an event this page knows; the board reload below still covers it.
        }
        waiting ??= setTimeout(() => {
          waiting = undefined;
          void load();
        }, LIVE_WAIT);
      });
    }, () => setLive(false));
    return () => {
      gone = true;
      clearTimeout(waiting);
      client?.end(true);
    };
  }, [me, token, workspace, key, load]);

  // Back online, or changes made here went through: everything on the page is read again.
  useEffect(() => offline.onNews(({ renamed }) => {
    if (!me) return void signIn();
    const real = renamed.reduce((ref, r) => ref.replace(r.from, r.to), openRef.current);
    if (real !== openRef.current) setOpen(real);
    setPulse((n) => n + 1);
    setClosed((n) => n + 1);
    void load();
  }), [me, signIn, load]);

  // Once the page is quiet, the project is brought to this device for when there is no connection.
  useEffect(() => {
    if (!me || !workspace || !key) return;
    let gone = false;
    const own = () => void bring(new Api(token, workspace, true), { account: me.account.id, workspace }, key, () => gone);
    const soon = setTimeout(own, 4000);
    const later = setInterval(own, 10 * 60_000);
    return () => {
      gone = true;
      clearTimeout(soon);
      clearInterval(later);
    };
  }, [me, token, workspace, key]);

  const openBoard = (id: string) => {
    localStorage.setItem(`trace.board.${key}`, id);
    setBoardId(id);
    load();
  };

  // Names for the rows by assignee, read once someone asks for them.
  useEffect(() => {
    if (grouping === 'assignee' && workspace) api.members().then((all) => setPeople(all.map((m) => ({ id: m.id, name: m.name || m.email }))), () => {});
  }, [api, grouping, workspace]);

  /** A card dropped in another row takes that row's assignee, epic or priority, and the column's status when that changed too. */
  const moveToRow = async (item: WorkItem, col: Lane, row: BoardRow) => {
    const change = rowChange(item, grouping, row.id);
    const sameColumn = columnOf(item)?.id === col.id;
    if (!change) {
      if (!sameColumn) await move(item, col);
      return;
    }
    const to = sameColumn ? null : statusFor(item, col);
    if (!sameColumn && !to) return;
    try {
      await api.patchItem(item.ref, { ...change, ...(to ? (workflow.length ? { state: to.id } : { status: to.stage }) : {}) });
    } catch (e) {
      setError((e as Error).message);
    }
    void load();
  };

  // A card dropped on a column takes the column's first status its issue type uses, as in Jira.
  const statusFor = (item: WorkItem, col: Lane) => {
    const forType = (id: string) => {
      const types = workflow.find((w) => w.id === id)?.item_types ?? [];
      return !types.length || (!!item.item_type_id && types.includes(item.item_type_id));
    };
    const to = col.states.find((s) => forType(s.id)) ?? col.states[0];
    if (!to) {
      setError(tr(`"${col.name}" has no status yet; add one in board settings`));
      return null;
    }
    return to;
  };
  const move = async (item: WorkItem, col: Lane) => {
    const to = statusFor(item, col);
    if (!to) return;
    setItems((all) => all.map((i) => (i.ref === item.ref ? { ...i, status: to.stage, state_id: to.id, state: to.name } : i)));
    try {
      if (workflow.length) await api.setState(item.ref, to.id);
      else await api.move(item.ref, to.stage);
    } catch (e) {
      const message = (e as Error).message;
      setError(message);
      // A move that needs a note or fields opens the item, where the move form asks for them.
      if (/needs a note|fill in/.test(message)) setOpen(item.ref);
      load();
    }
  };

  const card = (i: WorkItem) => (
    <article
      key={i.ref}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData('text/plain', i.ref);
        e.currentTarget.classList.add('dragging');
      }}
      onDragEnd={(e) => {
        e.currentTarget.classList.remove('dragging');
        setDragOver('');
      }}
      onClick={() => setOpen(i.ref)}
      className={`card ${i.type}${i.subtask ? ' sub' : ''}`}
    >
      <div className="card-title">{i.title}</div>
      {(i.parent_ref || !!i.labels?.length || !!i.components?.length || isOwnType(i)) && (
        <div className="labels">
          {i.parent_ref && <span className="card-epic" title={i.subtask ? 'Subtask of' : 'Under'}>{i.subtask ? '↳ ' : ''}{i.parent_ref}</span>}
          {isOwnType(i) && <span className="label kind">{tr(i.issue_type)}</span>}
          {i.components?.slice(0, 2).map((c) => (
            <span key={`c-${c}`} className="label cmp">{c}</span>
          ))}
          {i.labels?.filter((l) => !i.components?.some((c) => c.toLowerCase() === l.toLowerCase())).slice(0, i.components?.length ? 1 : 2).map((l) => (
            <span key={l} className="label">{l}</span>
          ))}
        </div>
      )}
      <div className="card-foot">
        <span className={`type-badge ${i.type}`} title={i.issue_type ?? i.type}>
          <Icon name={['story', 'bug', 'task', 'epic'].includes(i.type) ? i.type : 'task'} />
        </span>
        <span className="ref">{i.ref}</span>
        <Priority level={i.priority} />
        {i.severity && <span className={`sev-chip ${i.severity}`}>{tr(i.severity)}</span>}
        {i.story_points != null && !i.subtask && (
          <span className="pts-chip" title="Story points">{i.story_points}</span>
        )}
        {!!i.subtasks_total && (
          <span className={`sub-chip${i.subtasks_done === i.subtasks_total ? ' all' : ''}`} title={`${i.subtasks_done} of ${i.subtasks_total} subtasks done`}>
            ☑ {i.subtasks_done}/{i.subtasks_total}
          </span>
        )}
        <span className="spacer" />
        {i.claimed_by && (
          <span className="claim" title={`claimed by ${i.claimed_by}`}>
            {i.claimed_by.startsWith('agent:') ? 'AI' : i.claimed_by.slice(0, 1).toUpperCase()}
          </span>
        )}
      </div>
    </article>
  );
  const columnHead = (col: Lane) => (
    <h3
      title={(col.states.length ? col.states.map((s) => s.name).join(', ') : 'No status yet') + (col.wip ? ` · WIP limit ${col.wip}` : '')}
      className={col.wip && inColumn(col).length > col.wip ? 'over-wip' : ''}
    >
      <i className={`stage-dot ${col.stage}`} />
      {tr(col.name)}{' '}
      <span>
        {inColumn(col).length}
        {col.wip ? ` / ${col.wip}` : ''}
      </span>
    </h3>
  );
  /** A column, or its part of one row, that cards can be dropped on. */
  const column = (col: Lane, row?: BoardRow) => {
    const from = row?.items ?? shown;
    const id = `${row ? `${row.id}|` : ''}${col.id}`;
    return (
      <div
        key={col.id}
        className={`column${row ? ' in-row' : ''}${dragOver === id ? ' drop' : ''}`}
        aria-label={row ? `${row.name}: ${col.name}` : undefined}
        onDragOver={(e) => {
          e.preventDefault();
          if (dragOver !== id) setDragOver(id);
        }}
        onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setDragOver('')}
        onDrop={(e) => {
          setDragOver('');
          const item = items.find((i) => i.ref === e.dataTransfer.getData('text/plain'));
          if (item && row) void moveToRow(item, col, row);
          else if (item && columnOf(item)?.id !== col.id) void move(item, col);
        }}
      >
        {!row && columnHead(col)}
        {!row && inColumn(col).length === 0 && <div className="col-empty">{needle || component ? 'No matches' : 'Drop items here'}</div>}
        {columnItems(col, from).map(card)}
        {col.states.length > 0 && col.states.every((s) => s.stage === 'done') && !showAllDone && inColumn(col, from).length > DONE_SHOWN && (
          <button className="link more" onClick={() => setShowAllDone(true)}>
            Show {inColumn(col, from).length - DONE_SHOWN} older
          </button>
        )}
      </div>
    );
  };
  const boardClass = `board ${columns.length > 5 ? 'wide' : ''}`;
  const boardStyle = { gridTemplateColumns: `repeat(${columns.length}, minmax(${columns.length > 5 ? 210 : 180}px, 1fr))` };

  const renderPage = () => {
    const page = pageOf(view);
    // The start page may still turn out to be a dashboard.
    if (!me || !page || (view === 'home' && !landed)) return null;
    const context: PageContext = {
      api, me, workspace, meId: mine?.user_id ?? '', admin, project, projectKey: key, params: params[view] ?? {}, go,
      open: setOpen, openDoc, openRun, openRelease, openDashboard, openProject, runQuery, reload: load, refresh: closed, notes,
      features, onFeatures: setFeatures, releaseId, setReleaseId, selectProject: setKey, runRef, docRef, dashboardId, query,
    };
    const off = turnedOff(page, features);
    if (off) {
      return (
        <div className="empty-state">
          <span className="empty-icon"><Icon name={page.icon} /></span>
          <h3>{off.name} is turned off</h3>
          <p className="meta">Nothing in it was deleted. {admin ? 'You can turn it on again under Settings, Features.' : 'An admin can turn it on again.'}</p>
        </div>
      );
    }
    const locked = lockedBy(page, features);
    if (locked) return <Upgrade api={api} feature={locked} admin={admin} onLicence={() => go('features')} />;
    let content: ReactNode;
    if (page.scope === 'workspace') content = page.render(context);
    else if (project && page.render && (!page.when || page.when(project))) content = page.render({ ...context, project } satisfies ProjectPageContext);
    // A new key for each page and project, so nothing carries over from the last one, a crash included.
    return <Boundary key={`${view}:${page.scope === 'workspace' ? workspace : key}`} what={page.title}><EndsSoon feature={features.find((f) => f.id === page.feature)} />{content}</Boundary>;
  };

  const signOut = () => void api.logout().catch(() => {}).then(() => offline.forget(true)).then(() => localStorage.removeItem('trace.account')).then(onSignOut);

  // Someone who signed up and waits for a yes, or was taken out of their last workspace, has nothing to open.
  if (me && !me.workspaces.length) {
    return <LoginPage><Waiting api={api} email={me.account.email} onIn={() => void signIn()} onSignOut={signOut} /></LoginPage>;
  }

  // Nothing in a workspace that requires two-step sign-in opens without it, so set it up before anything else.
  if (mine?.mfa_missing && me) {
    return (
      <div className="ts-gate">
        <div className="modal">
          <Suspense fallback={null}>
            <TwoStep
              api={api} email={me.account.email} cancel="Sign out"
              intro={<p><b>{mine.name}</b> requires two-step sign-in. After your password, Trace asks for a code from an app on your phone. It takes a minute to set up.</p>}
              onDone={(on) => (on ? window.location.reload() : void api.logout().catch(() => {}).then(onSignOut))}
            />
          </Suspense>
          {me.workspaces.length > 1 && (
            <div className="ts-gate-other">
              <span className="meta">Or open</span>
              {me.workspaces.filter((w) => w.id !== workspace).map((w) => <button key={w.id} className="link" onClick={() => setWorkspace(w.id)}>{w.name}</button>)}
            </div>
          )}
        </div>
      </div>
    );
  }
  return (
    <Shell
      api={api}
      me={me}
      workspace={workspace}
      onWorkspace={setWorkspace}
      project={project}
      projectKey={key}
      onProject={(k) => {
        setKey(k);
        setComponent('');
        if (k !== key) setReleaseId('');
        // Picking the open project again keeps its boards; load() only runs again for a new key.
        if (k !== key) {
          setBoards([]);
          setBoardRefs(null);
        }
        if (isGlobalView(view)) setView('board');
      }}
      view={view}
      onView={(v) => {
        if (v === 'runs') setRunRef('');
        if (v === 'docs') setDocRef('');
        if (v === 'release') setReleaseId('');
        go(v);
      }}
      title={view === 'board' ? board?.name : view === 'release' && releaseId ? '' : undefined}
      onQuery={runQuery}
      onOpenDashboard={openDashboard}
      features={features}
      ownerOfServer={ownerOfServer}
      asking={asking}
      onCreated={(item, open) => {
        load();
        if (open) setOpen(item.ref);
      }}
      onSignOut={signOut}
      onOpenItem={setOpen}
      onOpenRelease={openRelease}
      live={live}
      notes={notes}
    >
      {error && <p className="error">{error}</p>}

      <Suspense fallback={<p className="meta">Loading…</p>}>
      {renderPage()}
      {/* Their own boundary, so the page behind stays while the panel's code arrives. */}
      <Suspense fallback={null}>
      {open && <Boundary key={open} what="This ticket" onClose={closeItem}><StoryPanel key={open} api={api} itemRef={open} meId={mine?.user_id} viewer={mine?.role === 'viewer'} pulse={pulse} onClose={closeItem} onOpenItem={setOpen} onOpenDoc={openDoc} /></Boundary>}
      {editing && (
        <BoardSettings
          api={api}
          projectKey={key}
          board={editing === 'new' ? null : editing}
          workflow={workflow}
          canRemove={boards.length > 1}
          onClose={() => setEditing(null)}
          onSaved={(b) => {
            setEditing(null);
            openBoard(b.id);
          }}
          onRemoved={() => {
            setEditing(null);
            localStorage.removeItem(`trace.board.${key}`);
            load();
          }}
        />
      )}
      </Suspense>

      {project && view === 'board' && (
        <>
          {(
            <div className="board-tools">
              <label className="find">
                <Icon name="search" />
                <input placeholder="Filter cards" value={find} onChange={(e) => setFind(e.target.value)} aria-label="Filter cards by title or key" />
                {find && (
                  <button type="button" aria-label="Clear filter" onClick={() => setFind('')}>
                    <Icon name="close" />
                  </button>
                )}
              </label>
              {boards.length > 0 && (
                <select
                  className="board-pick"
                  value={board?.id}
                  aria-label="Board"
                  onChange={(e) => (e.target.value === 'new' ? setEditing('new') : openBoard(e.target.value))}
                >
                  {boards.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                  {admin && <option value="new">+ Create board</option>}
                </select>
              )}
              {board && admin && (
                <button className="ghost icon-only" title="Board settings" aria-label="Board settings" onClick={() => setEditing(board)}>
                  <Icon name="gear" />
                </button>
              )}
              {board?.query && (
                <span className="board-filter mono" title="This board's filter">
                  {board.query}
                </span>
              )}
              {!kanban && current.length > 0 && <span className="sprint-now" title="The board shows the running sprint">{current.map((c) => c.name).join(', ')}</span>}
              {kanban && <span className="sprint-now" title="A kanban board shows open work whatever the sprint, and the last two weeks' done work">Kanban</span>}
              {wip?.people.some((p) => p.over) && (
                <span className="wip-over" title={`Items in progress or review per person; the project's limit is ${wip.personLimit}`}>
                  Over the WIP limit of {wip.personLimit}:{' '}
                  {wip.people
                    .filter((p) => p.over)
                    .map((p) => `${p.name || p.email} (${p.open})`)
                    .join(', ')}
                </span>
              )}
              {components.length > 0 && (
              <select
                className={component ? 'on' : ''}
                value={component}
                aria-label="Show one component"
                onChange={(e) => setComponent(e.target.value)}
              >
                <option value="">All components</option>
                {components.map((c) => (
                  <option key={c.id} value={c.name}>
                    {c.name} ({c.open} open)
                  </option>
                ))}
              </select>
              )}
              {onBoard.some((i) => i.subtask) && (
                <label className="toggle">
                  <input
                    className="switch-input"
                    type="checkbox"
                    checked={showSubtasks}
                    onChange={(e) => {
                      setShowSubtasks(e.target.checked);
                      localStorage.setItem('trace.subtasks', e.target.checked ? 'show' : 'hide');
                    }}
                  />
                  Show subtasks ({onBoard.filter((i) => i.subtask).length})
                </label>
              )}
              <select
                className={grouping ? 'on' : ''}
                value={grouping}
                aria-label="Rows"
                onChange={(e) => {
                  setGrouping(e.target.value as Grouping);
                  setFoldedRows(new Set());
                  localStorage.setItem('trace.board.rows', e.target.value);
                }}
              >
                {GROUPINGS.map((g) => <option key={g.id} value={g.id}>{g.label}</option>)}
              </select>
              <span className="spacer" />
              {(component || !showSubtasks || boardRefs || needle) && <span className="count">{shown.length} of {items.length} items</span>}
              {component && (
                <button className="link" onClick={() => setComponent('')}>
                  All components
                </button>
              )}
            </div>
          )}
          {(() => {
            // The header shows when the board shows one running sprint.
            const shownSprint = sprintIds?.size === 1 ? sprints.find((s) => sprintIds.has(s.id) && s.active) : undefined;
            if (!shownSprint) return null;
            return (
              <>
                <SprintHeader
                  sprint={shownSprint}
                  items={items}
                  canManage={can(project, 'manage_releases')}
                  onEdit={() => setSprintDialog('edit')}
                  onComplete={() => setSprintDialog('complete')}
                />
                {sprintDialog === 'edit' && (
                  <SprintDialog api={api} projectKey={key} sprint={shownSprint} mode="edit" items={items} velocity={project.velocity?.average ?? null}
                    onClose={() => setSprintDialog(null)} onDone={() => (setSprintDialog(null), load())} />
                )}
                {sprintDialog === 'complete' && (
                  <CompleteSprintDialog api={api} projectKey={key} sprint={shownSprint} sprints={sprints}
                    onClose={() => setSprintDialog(null)} onDone={() => (setSprintDialog(null), load())} />
                )}
              </>
            );
          })()}
          {sprintIds && sprintIds.size === 0 && (
            <p className="meta board-note">
              No sprint is active right now.{' '}
              <button className="link" onClick={() => setView('backlog')}>
                Plan and start one in the backlog
              </button>
              .
            </p>
          )}
          {!grouping ? (
            <section className={boardClass} style={boardStyle}>{columns.map((col) => column(col))}</section>
          ) : (
            <div className="board-rows">
              <section className={`${boardClass} row-heads`} style={boardStyle}>{columns.map((col) => <div key={col.id} className="column">{columnHead(col)}</div>)}</section>
              {boardRows(shown, grouping, people).map((row) => {
                const folded = foldedRows.has(row.id);
                return (
                  <section key={row.id} className="board-row" aria-label={row.name}>
                    <button
                      className="board-row-head"
                      aria-expanded={!folded}
                      onClick={() => setFoldedRows((s) => new Set(folded ? [...s].filter((x) => x !== row.id) : [...s, row.id]))}
                    >
                      <span className={`twisty ${folded ? '' : 'open'}`}><Icon name="chevron" /></span>
                      {grouping === 'epic' && row.id && <span className="card-epic">{row.id}</span>}
                      {row.name} <span className="count">{row.items.length}</span>
                    </button>
                    {!folded && <div className={boardClass} style={boardStyle}>{columns.map((col) => column(col, row))}</div>}
                  </section>
                );
              })}
              {!shown.length && <div className="col-empty">{needle || component ? 'No matches' : 'No work on this board yet'}</div>}
            </div>
          )}
        </>
      )}
      </Suspense>
    </Shell>
  );
}
