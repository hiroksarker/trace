import { useState } from 'react';
import { Icon } from '../icons';
import { locale, tr } from '../i18n';
import { drop, keepMine, keepTheirs, look } from './client';
import { broughtAt, keepsProjects, setKeepsProjects } from './download';
import type { Change } from './store';
import { useOffline } from './use';
import './offline.css';

/** What a change does, for the list of those that wait. */
function what(c: Change): string {
  const part = c.path.split('?')[0].replace(/^\/(items|runs|cases|projects|notifications)\/[^/]+/, '');
  const made = c.method === 'POST';
  if (c.path.startsWith('/notifications')) return tr('Notification');
  if (part === '/items') return tr('New ticket');
  if (part === '/cases') return tr('New test case');
  if (part === '/docs') return tr('New wiki page');
  if (part === '/backlog/rank') return tr('Moved in the backlog');
  if (part.startsWith('/results')) return tr('Test result');
  if (part.endsWith('/reactions')) return tr('Reaction');
  if (part.includes('/comments')) return made ? tr('Comment') : c.method === 'DELETE' ? tr('Comment deleted') : tr('Comment edited');
  if (part.startsWith('/worklogs')) return made ? tr('Work logged') : tr('Logged work deleted');
  if (part.startsWith('/attachments')) return made ? tr('File') : tr('File deleted');
  if (part.startsWith('/links')) return made ? tr('Link') : tr('Link removed');
  if (part === '/checks') return tr('Checklist');
  if (part === '/star') return tr('Star');
  if (part === '/watch') return tr('Watching');
  if (/^\/docs\/\d+$/.test(part)) return tr('Wiki page');
  if (c.path.startsWith('/cases/')) return tr('Test case');
  const fields = Object.keys(c.body ?? {}).filter((k) => k !== 'note');
  return fields.map(fieldName).join(', ');
}

const FIELDS: Record<string, string> = {
  title: tr('Title'), description: tr('Description'), state: tr('Status'), status: tr('Status'), priority: tr('Priority'), severity: tr('Severity'), assigneeId: tr('Assignee'),
  qaAssigneeId: tr('QA assignee'), reporterId: tr('Reporter'), labels: tr('Labels'), components: tr('Components'), sprintId: tr('Sprint'), releaseId: tr('Release'),
  parentRef: tr('Parent'), storyPoints: tr('Story points'), startDate: tr('Start date'), dueDate: tr('Due date'), estimate: tr('Estimate'), resolution: tr('Resolution'),
  issueType: tr('Type'), steps: tr('Steps'), preconditions: tr('Preconditions'), page: tr('Page'),
};
const fieldName = (k: string) => FIELDS[k] ?? (k.startsWith('fields') ? tr('Custom field') : tr('Details'));

const shown = (v: unknown): string => {
  if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) return tr('None');
  const text = Array.isArray(v) ? v.map((x) => (typeof x === 'object' ? JSON.stringify(x) : String(x))).join(', ') : typeof v === 'object' ? JSON.stringify(v) : String(v);
  return text.length > 160 ? `${text.slice(0, 160)}…` : text;
};

const clock = (at: number) => new Date(at).toLocaleString(locale, new Date(at).toDateString() === new Date().toDateString() ? { timeStyle: 'short' } : { dateStyle: 'medium', timeStyle: 'short' });

/** The dot in the top bar: green while live. It says so in words when Trace can't be reached or something waits. */
export function OfflineBadge({ live }: { live: boolean }) {
  const { online, changes, sending, signIn } = useOffline();
  const ask = changes.filter((c) => c.error || c.clash).length;
  const waiting = changes.length - ask;
  if (online && !changes.length) return <span className={live ? 'live-dot on' : 'live-dot'} role="img" aria-label={live ? 'Live updates on' : 'Live updates off'} title={live ? 'Live updates on' : 'Live updates off'} />;
  return (
    <span className={`off-badge${online ? ' back' : ''}${ask || signIn ? ' ask' : ''}`} role="status" title={waiting ? tr(`${waiting} waiting to be sent`) : undefined}>
      <i />
      {signIn ? 'Sign in again' : ask ? <>{ask} to check</> : !online ? (waiting ? <>Offline · {waiting}</> : 'Offline') : sending ? 'Sending…' : <>{waiting} waiting</>}
    </span>
  );
}

export function OfflinePanel({ live, workspace, projectKey, projectName }: { live: boolean; workspace: string; projectKey: string; projectName: string }) {
  const { online, changes, signIn } = useOffline();
  const [keeps, setKeeps] = useState(keepsProjects);
  const [looking, setLooking] = useState(false);
  const brought = broughtAt(workspace, projectKey);
  const ask = changes.filter((c) => c.error || c.clash);
  const waiting = changes.filter((c) => !c.error && !c.clash);
  // Browsers only let a page open by itself on https or on the computer that runs Trace.
  const reopens = window.isSecureContext && 'serviceWorker' in navigator;
  return (
    <div className="off-panel">
      <h4>{online ? 'Connected' : 'You are offline'}</h4>
      <p className="meta">
        {online
          ? live ? 'Changes by your team show up as they happen.' : 'Trace answers. Live updates are starting.'
          : 'Keep working. What you change is saved on this device and sent when you are back.'}
      </p>
      {signIn && (
        <>
          <p className="off-note">Your sign-in ran out. Sign in again as the same person, and what waits is sent.</p>
          <button onClick={() => (localStorage.removeItem('trace.token'), window.location.reload())}>Sign in again</button>
        </>
      )}
      {!online && <button disabled={looking} onClick={() => (setLooking(true), void look().finally(() => setLooking(false)))}>{looking ? 'Trying…' : 'Try now'}</button>}

      {ask.length > 0 && (
        <>
          <h5>For you to decide</h5>
          <ul>
            {ask.map((c) => (
              <li key={c.n} className="off-ask">
                <div><b>{what(c)}</b> <span className="meta">{c.about}</span></div>
                {c.error && <p className="off-why">Not saved: {c.error}</p>}
                {c.clash?.map((x) => (
                  <dl key={x.field}>
                    <dt>{x.field === 'page' ? 'Someone saved this page while you were offline' : <>{fieldName(x.field)}: a teammate changed it too</>}</dt>
                    <dd><span>Yours</span> {shown(x.mine)}</dd>
                    <dd><span>Theirs</span> {shown(x.theirs)}</dd>
                  </dl>
                ))}
                <div className="off-do">
                  {c.clash ? (
                    <>
                      <button onClick={() => void keepMine(c)}>Keep mine</button>
                      <button onClick={() => void keepTheirs(c)}>Keep theirs</button>
                    </>
                  ) : (
                    <>
                      <button onClick={() => void keepMine(c)}>Try again</button>
                      <button onClick={() => void drop(c)}>Discard</button>
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
      {waiting.length > 0 && (
        <>
          <h5>Waiting to be sent: {waiting.length}</h5>
          <ul>
            {waiting.map((c) => (
              <li key={c.n}>
                <span><b>{what(c)}</b> <span className="meta">{c.about} · {clock(c.at)}</span></span>
                <button className="ghost icon-only" title="Discard this change" aria-label="Discard this change" onClick={() => void drop(c)}><Icon name="trash" /></button>
              </li>
            ))}
          </ul>
        </>
      )}

      <hr />
      <label className="toggle">
        <input className="switch-input" type="checkbox" checked={keeps} onChange={(e) => (setKeepsProjects(e.target.checked), setKeeps(e.target.checked))} />
        Keep projects on this device
      </label>
      <p className="meta">
        {!keeps ? 'Only what you opened stays here.' : brought ? <>{projectName} was brought here at {clock(brought)}.</> : <>{projectName} is brought here while you work.</>}{' '}
        Signing out clears it.
      </p>
      {!reopens && <p className="off-note">Without a connection, keep this tab open: at this address the browser can’t open Trace again until you are back. An https address can.</p>}
    </div>
  );
}

export function SignOutWarning({ count, onStay, onSignOut }: { count: number; onStay: () => void; onSignOut: () => void }) {
  return (
    <div className="modal-back" role="presentation">
      <div className="modal off-leave" role="alertdialog" aria-label="Sign out and lose changes?">
        <h3>{count} change{count === 1 ? ' is' : 's are'} not sent yet</h3>
        <p>Signing out clears this device, and what is not sent is lost. Connect first, and Trace sends it.</p>
        <div className="modal-actions">
          <button className="danger" onClick={onSignOut}>Sign out and lose it</button>
          <button className="primary" autoFocus onClick={onStay}>Stay signed in</button>
        </div>
      </div>
    </div>
  );
}
