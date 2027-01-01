import { locale, tr } from './i18n';
import { useEffect, useState } from 'react';
import { WorkflowEditor } from './Workflow';
import { FieldsEditor, LimitsEditor } from './WorkRules';
import { ComponentsEditor } from './Components';
import { IssueTypesEditor } from './IssueTypes';
import { ProjectPeople, ProjectPermissions } from './ProjectAccess';
import { TransitionsEditor } from './Transitions';
import { CaseRulesEditor, ResultStatusesEditor } from './CaseRules';
import { RepositoriesEditor } from './Repositories';
import { CopyToTrace } from './projects/CopyToTrace';
import { DeleteProject } from './projects/DeleteProject';
import { takeSettingsTab } from './settingsTab';
import type { Api, GithubSettings, ImportReport, JiraSettings, SyncState, TestRailProject, TestRailSettings } from './api';

const SOURCES = {
  jira: {
    name: tr('a Jira CSV'),
    how: tr('In Jira, open the issue search, choose Export, then "Export CSV (all fields)".'),
    gets: tr('Epics, stories, tasks and bugs with status, priority, assignee, parent, fix version, sprint, labels and acceptance criteria.'),
  },
  testrail: {
    name: tr('a TestRail CSV'),
    how: tr('In TestRail, open a suite, choose Export, then CSV, and include all columns.'),
    gets: tr('Test cases with steps, expected results, preconditions, sections as tags, and links to the stories they reference.'),
  },
} as const;

function Report({ report, label, noun = '' }: { report: ImportReport; label: string; noun?: string }) {
  return (
    <div className={`report ${report.dryRun ? 'preview' : 'done'}`}>
      <strong>
        {label}
        {report.created} new{noun && ` ${noun}`}, {report.updated ? `${report.updated} updated, ` : ''}
        {report.skipped} {report.updated !== undefined ? 'unchanged' : 'already imported'}
      </strong>
      {(report.createdReleases.length > 0 || report.createdSprints.length > 0) && (
        <div className="meta">
          {report.dryRun ? 'Will create' : 'Created'}: {[...report.createdReleases.map((r) => tr(`release ${r}`)), ...report.createdSprints].join(', ')}
        </div>
      )}
      {report.warnings.length > 0 && (
        <ul>
          {report.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
      <div className="mapping">
        {Object.entries(report.mapping)
          .slice(0, 12)
          .map(([from, to]) => (
            <span key={from} className="mono">
              {from} → {to}
            </span>
          ))}
        {Object.keys(report.mapping).length > 12 && <span className="meta">and {Object.keys(report.mapping).length - 12} more</span>}
      </div>
    </div>
  );
}

/** Connect once with an Atlassian API token, then pull issues by JQL: no CSV export needed. */
function JiraDirect({ api, projectKey }: { api: Api; projectKey: string }) {
  const [s, setS] = useState<JiraSettings | null>(null);
  const [form, setForm] = useState({ site: '', email: '', token: '' });
  const [editing, setEditing] = useState(false);
  const [jql, setJql] = useState(`project = ${projectKey} ORDER BY updated DESC`);
  const [limit, setLimit] = useState(1000);
  const [report, setReport] = useState<ImportReport | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  useEffect(() => {
    api.jira().then(setS, (e) => setError(e.message));
  }, [api]);
  useEffect(() => setJql(`project = ${projectKey} ORDER BY updated DESC`), [projectKey]);

  const act = async (what: string, fn: () => Promise<void>) => {
    setBusy(what);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy('');
    }
  };
  const pull = (dryRun: boolean) => act(dryRun ? 'preview' : 'import', async () => setReport(await api.importFromJira(projectKey, jql, limit, dryRun)));

  if (!s) return error ? <p className="error">{error}</p> : null;
  const showForm = !s.connected || editing;
  return (
    <section className="tile wide jira-direct">
      <h3>
        <span className="step">1</span> Work items from Jira
      </h3>
      <p className="meta">
        Pull issues from Jira Cloud with no CSV export. Keys, statuses, sprints, versions, components, labels, parents, acceptance
        criteria and the original dates come across. Name this project with the Jira key to keep the Jira numbers.
      </p>
      {!s.serverReady && <p className="meta">The server needs TRACE_SECRET_KEY set first.</p>}
      {s.serverReady && s.connected && !editing && (
        <div className="connected">
          <span className="ok-dot" /> Connected to <b>{s.site}</b> as {s.accountName ?? s.email}{' '}
          <span className="meta">(token {s.tokenHint})</span>
          <span className="spacer" />
          <button className="link" onClick={() => (setForm({ site: s.site ?? '', email: s.email ?? '', token: '' }), setEditing(true))}>
            Change
          </button>
          <button className="link danger" onClick={() => act('off', async () => setS(await api.disconnectJira()))}>
            Disconnect
          </button>
        </div>
      )}
      {s.serverReady && showForm && (
        <form
          className="jira-form"
          onSubmit={(e) => {
            e.preventDefault();
            act('connect', async () => {
              setS(await api.connectJira(form));
              setEditing(false);
              setForm({ site: '', email: '', token: '' });
            });
          }}
        >
          <label>
            Jira site
            <input placeholder="https://your-team.atlassian.net" value={form.site} onChange={(e) => setForm({ ...form, site: e.target.value })} required />
          </label>
          <label>
            Your Atlassian email
            <input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required />
          </label>
          <label>
            API token
            <input type="password" autoComplete="off" value={form.token} onChange={(e) => setForm({ ...form, token: e.target.value })} required />
          </label>
          <button className="primary" disabled={!!busy}>{busy === 'connect' ? 'Checking…' : 'Connect'}</button>
          {editing && (
            <button type="button" onClick={() => setEditing(false)}>
              Cancel
            </button>
          )}
          <p className="meta grow">
            Make a token at id.atlassian.com, under Security, then API tokens. Trace checks it with Jira, stores it encrypted and
            never shows it again. Admins only.
          </p>
        </form>
      )}
      {s.connected && !editing && <JiraSync api={api} projectKey={projectKey} />}
      {s.connected && !editing && (
        <>
          <h4>Or pull a slice by JQL</h4>
          <div className="jql-row">
            <input className="tql" value={jql} onChange={(e) => (setJql(e.target.value), setReport(null))} aria-label="JQL" />
            <label className="meta">
              up to{' '}
              <input type="number" min={1} max={5000} value={limit} onChange={(e) => setLimit(Number(e.target.value) || 1)} /> issues
            </label>
            <button disabled={!!busy || !jql.trim()} onClick={() => pull(true)}>
              {busy === 'preview' ? 'Reading Jira…' : 'Preview'}
            </button>
            <button className="primary" disabled={!!busy || !report?.dryRun} onClick={() => pull(false)}>
              {busy === 'import' ? 'Importing…' : `Import into ${projectKey}`}
            </button>
          </div>
          {report && <Report report={report} label={report.dryRun ? `Preview, ${report.fetched} issues read from Jira: ` : 'Imported: '} />}
        </>
      )}
      {error && <p className="error">{error}</p>}
    </section>
  );
}

/** Copies every issue that matches JQL, in batches, in the background; resumes where it stopped. */
function JiraSync({ api, projectKey }: { api: Api; projectKey: string }) {
  const [sync, setSync] = useState<SyncState | null>(null);
  const [jql, setJql] = useState(`project = ${projectKey}`);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setJql(`project = ${projectKey}`);
    api.jiraSync(projectKey).then((s) => {
      setSync(s);
      // Running the same JQL again brings the copy up to date, so start from it.
      if (s) setJql(s.query);
    }, (e) => setError(e.message));
  }, [api, projectKey]);
  // Poll while a sync runs.
  useEffect(() => {
    if (sync?.status !== 'running') return;
    const t = setInterval(() => api.jiraSync(projectKey).then(setSync, () => undefined), 1500);
    return () => clearInterval(t);
  }, [api, projectKey, sync?.status]);

  const go = async (fn: () => Promise<SyncState | null>) => {
    setBusy(true);
    setError('');
    try {
      setSync(await fn());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const running = sync?.status === 'running';
  const resumable = sync && (sync.status === 'stopped' || sync.status === 'failed') && sync.query === jql.trim();
  const pct = sync?.total ? Math.min(100, Math.round((sync.fetched / sync.total) * 100)) : sync?.status === 'done' ? 100 : 0;
  return (
    <div className="sync-box">
      <h4>Copy the whole project</h4>
      <p className="meta">
        Every issue that matches, in batches of a few hundred, in the background. You can leave this page. Run it again later to
        add new issues and update the ones that changed in Jira. A field someone changed here stays as it is, and the run
        says which ones it kept. Parents link up whichever batch they arrive in.
      </p>
      <div className="jql-row">
        <input className="tql" value={jql} onChange={(e) => setJql(e.target.value)} aria-label="JQL for the sync" disabled={running} />
        {running ? (
          <button disabled={busy} onClick={() => go(() => api.stopJiraSync(projectKey))}>
            {busy ? 'Stopping…' : 'Stop'}
          </button>
        ) : (
          <button className="primary" disabled={busy || !jql.trim()} onClick={() => go(() => api.startJiraSync(projectKey, jql))}>
            {resumable ? 'Resume sync' : sync?.status === 'done' && sync.query === jql.trim() ? 'Sync changes' : 'Start sync'}
          </button>
        )}
      </div>
      {sync && (
        <div className={`sync-state ${sync.status}`}>
          <div className="sync-line">
            <strong>
              {{ running: tr('Copying…'), done: tr('Done'), failed: tr('Stopped by an error'), stopped: tr('Paused') }[sync.status]}
            </strong>
            <span>
              {sync.fetched.toLocaleString(locale)}
              {sync.total !== null && ` of ${sync.total.toLocaleString(locale)}`} read · {sync.created.toLocaleString(locale)} new ·{' '}
              {(sync.updated ?? 0).toLocaleString(locale)} updated · {sync.skipped.toLocaleString(locale)} unchanged
            </span>
            {sync.since && (
              <span className="meta">
                changes since {new Date(sync.since).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })}
              </span>
            )}
            {sync.cursor && <span className="meta mono">last {sync.cursor}</span>}
          </div>
          <div className="bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
            <span style={{ width: `${pct}%` }} />
          </div>
          {sync.error && <p className="error">{sync.error}</p>}
          {sync.warnings.length > 0 && (
            <ul>
              {sync.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          )}
        </div>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  );
}

/** Connect once with a TestRail API key, then pull a project's cases, every suite or one. */
function TestRailDirect({ api, projectKey }: { api: Api; projectKey: string }) {
  const [s, setS] = useState<TestRailSettings | null>(null);
  const [form, setForm] = useState({ site: '', email: '', key: '' });
  const [editing, setEditing] = useState(false);
  const [projects, setProjects] = useState<TestRailProject[] | null>(null);
  const [pick, setPick] = useState({ project: 0, suite: 0 });
  const [report, setReport] = useState<ImportReport | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  useEffect(() => {
    api.testrail().then(setS, (e) => setError(e.message));
  }, [api]);
  useEffect(() => {
    if (!s?.connected) return setProjects(null);
    api.testrailProjects().then((p) => {
      setProjects(p);
      if (p[0]) setPick({ project: p[0].id, suite: 0 });
    }, (e) => setError(e.message));
  }, [api, s?.connected, s?.updatedAt]);

  const act = async (what: string, fn: () => Promise<void>) => {
    setBusy(what);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy('');
    }
  };
  // Runs and results: the last `days` (0 for all), after the cases.
  const [days, setDays] = useState(90);
  const [runs, setRuns] = useState<ImportReport | null>(null);
  const pullRuns = (dryRun: boolean) =>
    act(dryRun ? 'runs-preview' : 'runs-import', async () =>
      setRuns(await api.importTestRailRuns(projectKey, { project: pick.project, suite: pick.suite || undefined, days: days || undefined }, dryRun)),
    );
  const pull = (dryRun: boolean) =>
    act(dryRun ? 'preview' : 'import', async () =>
      setReport(await api.importFromTestRail(projectKey, pick.project, pick.suite || undefined, dryRun)),
    );

  if (!s) return error ? <p className="error">{error}</p> : null;
  const showForm = !s.connected || editing;
  const project = projects?.find((p) => p.id === pick.project);
  return (
    <section className="tile wide jira-direct testrail-direct">
      <h3>
        <span className="step">2</span> Test cases from TestRail
      </h3>
      <p className="meta">
        Pull test cases straight from TestRail, with no CSV export: steps and expected results, preconditions, sections and suites
        as tags, type and priority, and links to the stories they reference. Copy Jira first so those links land.
      </p>
      {!s.serverReady && <p className="meta">The server needs TRACE_SECRET_KEY set first.</p>}
      {s.serverReady && s.connected && !editing && (
        <div className="connected">
          <span className="ok-dot" /> Connected to <b>{s.site}</b> as {s.accountName ?? s.email}{' '}
          <span className="meta">(key {s.keyHint})</span>
          <span className="spacer" />
          <button className="link" onClick={() => (setForm({ site: s.site ?? '', email: s.email ?? '', key: '' }), setEditing(true))}>
            Change
          </button>
          <button className="link danger" onClick={() => act('off', async () => (setS(await api.disconnectTestRail()), setReport(null)))}>
            Disconnect
          </button>
        </div>
      )}
      {s.serverReady && showForm && (
        <form
          className="jira-form"
          onSubmit={(e) => {
            e.preventDefault();
            act('connect', async () => {
              setS(await api.connectTestRail(form));
              setEditing(false);
              setForm({ site: '', email: '', key: '' });
            });
          }}
        >
          <label>
            TestRail address
            <input placeholder="https://your-team.testrail.io" value={form.site} onChange={(e) => setForm({ ...form, site: e.target.value })} required />
          </label>
          <label>
            Your TestRail email
            <input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required />
          </label>
          <label>
            API key
            <input type="password" autoComplete="off" value={form.key} onChange={(e) => setForm({ ...form, key: e.target.value })} required />
          </label>
          <button className="primary" disabled={!!busy}>{busy === 'connect' ? 'Checking…' : 'Connect'}</button>
          {editing && (
            <button type="button" onClick={() => setEditing(false)}>
              Cancel
            </button>
          )}
          <p className="meta grow">
            Make a key in TestRail under My Settings, then API Keys (an admin turns the API on in Site Settings). Trace checks it,
            stores it encrypted and never shows it again. Admins only.
          </p>
        </form>
      )}
      {s.connected && !editing && projects && (
        <>
          <div className="jql-row">
            <label className="meta">
              Project{' '}
              <select value={pick.project} onChange={(e) => (setPick({ project: Number(e.target.value), suite: 0 }), setReport(null))}>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="meta">
              Suite{' '}
              <select value={pick.suite} onChange={(e) => (setPick({ ...pick, suite: Number(e.target.value) }), setReport(null))}>
                <option value={0}>Every suite ({project?.suites.length ?? 0})</option>
                {project?.suites.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
            </label>
            <span className="spacer" />
            <button disabled={!!busy || !pick.project} onClick={() => pull(true)}>
              {busy === 'preview' ? 'Reading TestRail…' : 'Preview'}
            </button>
            <button className="primary" disabled={!!busy || !report?.dryRun} onClick={() => pull(false)}>
              {busy === 'import' ? 'Importing…' : `Import into ${projectKey}`}
            </button>
          </div>
          {report && (
            <Report
              report={report}
              label={report.dryRun ? `Preview, ${report.fetched} cases read from ${report.suites?.join(' and ')}: ` : 'Imported: '}
            />
          )}
          <div className="tr-runs">
            <h4>Runs and results</h4>
            <p className="meta">
              Test runs, including the ones in test plans, with each test's latest result, comment and time, so pass rates, flaky
              tests and release readiness include your TestRail history. Milestones become releases. A failed result that names a
              bug copied from Jira links to it. Pull the cases above first; pulling again updates runs still in progress.
            </p>
            <div className="jql-row">
              <label className="meta">
                Runs from{' '}
                <select value={days} onChange={(e) => (setDays(Number(e.target.value)), setRuns(null))}>
                  <option value={30}>the last 30 days</option>
                  <option value={90}>the last 90 days</option>
                  <option value={365}>the last year</option>
                  <option value={0}>all time (newest 100)</option>
                </select>
              </label>
              <span className="spacer" />
              <button disabled={!!busy || !pick.project} onClick={() => pullRuns(true)}>
                {busy === 'runs-preview' ? 'Reading runs…' : 'Preview runs'}
              </button>
              <button className="primary" disabled={!!busy || !runs?.dryRun} onClick={() => pullRuns(false)}>
                {busy === 'runs-import' ? 'Importing…' : `Import runs into ${projectKey}`}
              </button>
            </div>
            {runs && (
              <Report
                report={runs}
                label={`${runs.dryRun ? `Preview, ${runs.fetched} runs read` : 'Imported'}: ${runs.results ?? 0} results, `}
                noun="runs"
              />
            )}
          </div>
        </>
      )}
      {error && <p className="error">{error}</p>}
    </section>
  );
}

/** The two steps of moving a team over, side by side with what each brings. */
function MoveToTrace({ projectKey }: { projectKey: string }) {
  return (
    <section className="tile wide move-intro">
      <h2>Move to Trace</h2>
      <p>
        Bring your Jira issues and your TestRail cases into <b>{projectKey}</b>, so planning and testing live in one place. Connect each
        tool once with an API token, copy, then run the same steps again to pick up anything new while your team switches over.
      </p>
      <ol className="move-steps">
        <li>
          <b>Jira</b> work items: epics, stories, bugs, subtasks, sprints, versions, components, labels, parents and dates.
        </li>
        <li>
          <b>TestRail</b> test cases: steps, expected results, sections, suites, and links to the stories they test; then runs
          and results, so your test history comes too.
        </li>
        <li>
          <b>No API access?</b> Use the CSV imports at the bottom of this page instead.
        </li>
      </ol>
    </section>
  );
}

function Importer({ api, projectKey, source }: { api: Api; projectKey: string; source: keyof typeof SOURCES }) {
  const [csv, setCsv] = useState('');
  const [file, setFile] = useState('');
  const [report, setReport] = useState<ImportReport | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const info = SOURCES[source];

  const send = async (dryRun: boolean) => {
    setBusy(true);
    setError('');
    try {
      setReport(await api.importCsv(projectKey, source, csv, dryRun));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="tile">
      <h3>Import {info.name} export</h3>
      <p className="meta">{info.how}</p>
      <p className="meta">Brings over: {info.gets}</p>
      <input
        type="file"
        accept=".csv,text/csv"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          setFile(f.name);
          setReport(null);
          setCsv(await f.text());
        }}
      />
      <div className="actions">
        <button disabled={!csv || busy} onClick={() => send(true)}>
          Preview
        </button>
        <button disabled={!csv || busy || !report?.dryRun} onClick={() => send(false)}>
          Import into {projectKey}
        </button>
      </div>
      {error && <p className="error">{error}</p>}
      {report && <Report report={report} label={report.dryRun ? `Preview of ${file}: ` : 'Imported: '} />}
    </section>
  );
}

function GitHub({ api }: { api: Api }) {
  const [s, setS] = useState<GithubSettings | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api.github().then(setS, (e) => setError(e.message));
  }, [api]);
  if (!s) return error ? <p className="error">{error}</p> : null;
  const url = `${location.origin}${s.webhookPath}`;
  return (
    <section className="tile wide">
      <h3>Set up the webhook by hand</h3>
      <p className="meta">
        For GitHub Enterprise, an organization-wide webhook, or when you'd rather not give Trace a token. One webhook
        serves every project in this workspace; Connect repository above does this for you.
      </p>
      {!s.serverReady && <p className="meta">The server needs TRACE_SECRET_KEY set first.</p>}
      {s.serverReady && (
        <>
          <p>
            Status: <strong>{s.configured ? 'connected' : 'not connected'}</strong>
          </p>
          <ol className="setup">
            <li>In GitHub, open the repository's Settings, then Webhooks, then Add webhook.</li>
            <li>
              Payload URL: <span className="mono">{url}</span>
            </li>
            <li>Content type: application/json. Events: pull requests, pushes, branch or tag creation, branch or tag deletion, workflow runs and deployment statuses.</li>
            <li>
              Secret:{' '}
              {s.secret ? (
                <span className="mono secret">{s.secret}</span>
              ) : (
                <button onClick={() => api.connectGithub().then(setS, (e) => setError(e.message))}>
                  {s.configured ? 'Make a new secret' : 'Make a secret'}
                </button>
              )}
              {s.secret && <span className="meta"> Copy it now. Trace will not show it again.</span>}
            </li>
          </ol>
          {error && <p className="error">{error}</p>}
        </>
      )}
    </section>
  );
}

const SETTINGS_TABS = [
  { id: 'people', label: tr('People') },
  { id: 'permissions', label: tr('Permissions') },
  { id: 'workflow', label: tr('Workflow') },
  { id: 'issue-types', label: tr('Issue types') },
  { id: 'fields', label: tr('Fields & checklists') },
  { id: 'limits', label: tr('Limits & sprints') },
  { id: 'components', label: tr('Components') },
  { id: 'test-cases', label: tr('Test case rules') },
  { id: 'result-statuses', label: tr('Result statuses') },
  { id: 'repositories', label: tr('Repositories') },
  { id: 'imports', label: tr('Imports and sync') },
  { id: 'copy', label: tr('Copy to another Trace') },
  { id: 'delete', label: tr('Delete project') },
] as const;
type SettingsTab = (typeof SETTINGS_TABS)[number]['id'];

/** Project settings, one page per topic with its own navigation, as Jira's project settings are laid out. */
export function Integrations({ api, projectKey, workspaceAdmin = true }: { api: Api; projectKey: string; workspaceAdmin?: boolean }) {
  const [tab, setTab] = useState<SettingsTab>(() => {
    const asked = takeSettingsTab();
    return SETTINGS_TABS.find((t) => t.id === asked)?.id ?? 'people';
  });
  return (
    <div className="settings-layout">
      <nav className="settings-nav" aria-label="Project settings">
        {SETTINGS_TABS.filter((t) => t.id !== 'copy' || workspaceAdmin).map((t) => (
          <button key={t.id} className={tab === t.id ? 'active' : ''} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </nav>
      <div className="dash settings-body">
        {tab === 'people' && <ProjectPeople api={api} projectKey={projectKey} />}
        {tab === 'permissions' && <ProjectPermissions api={api} projectKey={projectKey} />}
        {tab === 'workflow' && (
          <>
            <WorkflowEditor api={api} projectKey={projectKey} />
            <TransitionsEditor api={api} projectKey={projectKey} />
          </>
        )}
        {tab === 'issue-types' && <IssueTypesEditor api={api} projectKey={projectKey} />}
        {tab === 'fields' && <FieldsEditor api={api} projectKey={projectKey} />}
        {tab === 'limits' && <LimitsEditor api={api} projectKey={projectKey} />}
        {tab === 'components' && <ComponentsEditor api={api} projectKey={projectKey} />}
        {tab === 'test-cases' && <CaseRulesEditor api={api} projectKey={projectKey} />}
        {tab === 'result-statuses' && <ResultStatusesEditor api={api} projectKey={projectKey} />}
        {tab === 'repositories' && (
          <RepositoriesEditor api={api} projectKey={projectKey}>
            {workspaceAdmin && <GitHub api={api} />}
          </RepositoriesEditor>
        )}
        {tab === 'copy' && <CopyToTrace api={api} projectKey={projectKey} />}
        {tab === 'delete' && <DeleteProject api={api} projectKey={projectKey} />}
        {tab === 'imports' && (
          <>
            <MoveToTrace projectKey={projectKey} />
            <JiraDirect api={api} projectKey={projectKey} />
            <TestRailDirect api={api} projectKey={projectKey} />
            <Importer api={api} projectKey={projectKey} source="jira" />
            <Importer api={api} projectKey={projectKey} source="testrail" />
          </>
        )}
      </div>
    </div>
  );
}
