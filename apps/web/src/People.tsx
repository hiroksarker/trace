import { tr } from './i18n';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Api, Me, Member } from './api';
import { Groups, WhoOpensWhat } from './Groups';
import { Icon } from './icons';
import { copyText } from './ticket/bits';

const ROLES = [
  { id: 'viewer', label: tr('Viewer'), hint: tr('looks at everything, changes nothing') },
  { id: 'member', label: tr('Member'), hint: tr('works in projects, with a role in each') },
  { id: 'admin', label: tr('Admin'), hint: tr('also manages people and settings, and needs a role in each project like everyone else') },
  { id: 'owner', label: tr('Owner'), hint: tr('opens every project, and can make and remove owners') },
];

const avatarColor = (s: string) => `hsl(${[...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 0)} 55% 45%)`;
const initials = (s: string) => s.split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');

/** The address a link opens. The token follows the #, so it is never sent to a server log. */
const linkFor = (token: string) => `${window.location.origin}/#invite=${token}`;

interface Shown {
  email: string;
  url: string;
  reset: boolean;
  emailed: boolean;
}

/** Settings > People: who is in the workspace, inviting, roles, password links and removing. For admins and owners. */
export function People({ api, me, workspaceId }: { api: Api; me: Me; workspaceId: string }) {
  const ws = me.workspaces.find((w) => w.id === workspaceId);
  const owner = ws?.role === 'owner';
  const [people, setPeople] = useState<Member[] | null>(null);
  const [draft, setDraft] = useState({ email: '', name: '', role: 'member' });
  const [filter, setFilter] = useState('');
  const [link, setLink] = useState<Shown | null>(null);
  const linkBox = useRef<HTMLDivElement>(null);
  useEffect(() => linkBox.current?.scrollIntoView({ block: 'nearest' }), [link]);
  const [copied, setCopied] = useState(false);
  const [unproved, setUnproved] = useState<{ email: string; name: string; role: string } | null>(null);
  const [removing, setRemoving] = useState<Member | null>(null);
  const [resetting, setResetting] = useState<Member | null>(null);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [changes, setChanges] = useState(0);
  const [seen, setSeen] = useState(0);

  const load = useCallback(() => api.allMembers().then(setPeople, (e) => setError((e as Error).message)), [api]);
  useEffect(() => {
    load();
  }, [load]);

  if (!ws || (ws.role !== 'admin' && !owner)) return <p className="meta">Only admins and owners can manage people.</p>;

  const run = async (fn: () => Promise<string>) => {
    setBusy(true);
    setError('');
    setNote('');
    setUnproved(null);
    setLink(null);
    setCopied(false);
    try {
      setNote(await fn());
      await load();
      setChanges((n) => n + 1);
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const invite = (body: { email: string; name: string; role: string; unproved?: boolean }) =>
    run(async () => {
      const m = await api.inviteMember(body).catch((e) => {
        if ((e as { body?: { unproved?: boolean } }).body?.unproved) setUnproved(body);
        throw e;
      });
      if (m.inviteToken) {
        setLink({ email: m.email, url: linkFor(m.inviteToken), reset: false, emailed: m.emailed });
        return '';
      }
      return tr(m.invited
        ? `Added ${m.email}. Another workspace invited them too, so they need the link from there to set a password.`
        : `Added ${m.email}. They already have an account and can sign in now.`);
    });

  const getLink = (m: Member) =>
    run(async () => {
      const l = await api.memberLink(m.id);
      setLink({ email: m.email, url: linkFor(l.token), reset: l.reset, emailed: l.emailed });
      return '';
    });

  const shown = (people ?? []).filter((m) => `${m.name} ${m.email}`.toLowerCase().includes(filter.trim().toLowerCase()));
  const roles = ROLES.filter((r) => r.id !== 'owner' || owner);

  return (
    <div className="board-page people">
      <section className="wcard">
        <header>
          <Icon name="plus" />
          <h3>Invite someone to {ws.name}</h3>
        </header>
        <form
          className="people-invite"
          onSubmit={async (e) => {
            e.preventDefault();
            const name = draft.name.trim() || draft.email.split('@')[0];
            if (await invite({ ...draft, name })) setDraft({ email: '', name: '', role: 'member' });
          }}
        >
          <label>
            Email
            <input type="email" required value={draft.email} onChange={(e) => setDraft({ ...draft, email: e.target.value })} />
          </label>
          <label>
            Name
            <input value={draft.name} maxLength={120} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
          </label>
          <label>
            Role
            <select value={draft.role} onChange={(e) => setDraft({ ...draft, role: e.target.value })}>
              {roles.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label}
                </option>
              ))}
            </select>
          </label>
          <button className="primary" disabled={busy}>
            Invite
          </button>
        </form>
        <p className="meta people-hint">
          {ROLES.find((r) => r.id === draft.role)?.label}: {ROLES.find((r) => r.id === draft.role)?.hint}.
        </p>
        {error && <p className="error" role="alert">{error}</p>}
        {unproved && (
          <button
            disabled={busy}
            onClick={async () => {
              if (await invite({ ...unproved, unproved: true })) setDraft({ email: '', name: '', role: 'member' });
            }}
          >
            Add them anyway
          </button>
        )}
        {note && <p className="meta" role="status">{note}</p>}
        {link && (
          <div className="people-link" role="status" ref={linkBox}>
            <b>
              {link.reset ? 'Password' : 'Invite'} link for {link.email}
            </b>
            <div className="share-url">
              <input readOnly className="mono" aria-label="Link" value={link.url} onFocus={(e) => e.target.select()} />
              <button
                onClick={async () => {
                  if (await copyText(link.url)) setCopied(true);
                  else setError(tr('Could not copy. Select the link and copy it instead.'));
                }}
              >
                {copied ? 'Copied' : 'Copy link'}
              </button>
            </div>
            <p className="meta">
              {link.emailed ? 'We are emailing it to them too. ' : 'Send it to them yourself, in private. '}
              Anyone who opens it can sign in as them. It works once, for {link.reset ? '24 hours' : '7 days'}, and isn’t shown again.
            </p>
            {/^(localhost|127\.|\[::1\])/.test(window.location.hostname) && (
              <p className="meta">
                You opened Trace at {window.location.host}, so this link works on this computer only. For someone on another computer,
                open Trace at an address they can reach, then make the link there.
              </p>
            )}
          </div>
        )}
      </section>

      <section className="wcard">
        <header>
          <Icon name="list" />
          <h3>Everyone{people ? ` (${people.filter((m) => !m.removed).length})` : ''}</h3>
          <span className="tools">
            <input placeholder="Search people" aria-label="Search people" value={filter} onChange={(e) => setFilter(e.target.value)} />
          </span>
        </header>
        <div className="people-scroll">
          <table className="access-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th>Role</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {shown.map((m) => {
                const self = m.id === ws.user_id;
                const locked = self || busy || (m.role === 'owner' && !owner);
                return (
                  <tr key={m.id} className={m.removed ? 'removed' : ''}>
                    <td>
                      <span className="avatar sm" style={{ background: avatarColor(m.name || m.email) }}>
                        {initials(m.name || m.email)}
                      </span>{' '}
                      {m.name}
                      {self && <span className="meta"> (you)</span>}
                    </td>
                    <td className="meta">{m.email}</td>
                    <td>
                      {m.removed ? (
                        <span className="meta">{ROLES.find((r) => r.id === m.role)?.label}</span>
                      ) : (
                        <select
                          value={m.role}
                          aria-label={`Role of ${m.name}`}
                          disabled={locked}
                          onChange={(e) => {
                            const role = e.target.value;
                            run(async () => (await api.setMemberRole(m.id, role), tr(`${m.name} is now ${role}.`)));
                          }}
                        >
                          {ROLES.filter((r) => r.id !== 'owner' || owner || m.role === 'owner').map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.label}
                            </option>
                          ))}
                        </select>
                      )}
                    </td>
                    <td>
                      <span className={`people-status ${m.removed ? 'off' : m.invited ? 'wait' : 'on'}`}>
                        {m.removed ? 'Removed' : m.invited ? 'Invited' : 'Active'}
                      </span>
                      {m.mfa && !m.removed && <span className="people-2step" title="Signs in with a second step"><Icon name="shield" /> 2-step</span>}
                    </td>
                    <td className="right">
                      {m.removed ? (
                        <button className="link" disabled={busy || (m.role === 'owner' && !owner)} onClick={() => invite({ email: m.email, name: m.name, role: m.role })}>
                          Add back
                        </button>
                      ) : (
                        !self && (
                          <>
                            {(m.invited || m.has_password) && (
                              <button className="link" disabled={locked} onClick={() => getLink(m)}>
                                {m.invited ? 'New invite link' : 'Reset password'}
                              </button>
                            )}
                            {m.mfa && (
                              <button className="link" disabled={locked} title="For someone who lost their phone and recovery codes" onClick={() => setResetting(m)}>
                                Turn off 2-step
                              </button>
                            )}
                            <button className="link danger" disabled={locked} onClick={() => setRemoving(m)}>
                              Remove
                            </button>
                          </>
                        )
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {people && !shown.length && <p className="meta">Nobody matches.</p>}
      </section>

      <Groups key={`g${changes}`} api={api} people={people ?? []} onChange={() => setSeen((n) => n + 1)} />
      <WhoOpensWhat api={api} stamp={changes + seen} />

      {resetting && (
        <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && setResetting(null)}>
          <div className="modal" role="dialog" aria-modal="true" aria-label="Turn off two-step sign-in">
            <h2>Turn off two-step sign-in for {resetting.name}?</h2>
            <p>Do this when they lost their phone and their recovery codes. Make sure it is really them who asked: until they set it up again, their password alone opens their account.</p>
            <div className="modal-actions">
              <button onClick={() => setResetting(null)}>Cancel</button>
              <button
                autoFocus
                className="danger"
                disabled={busy}
                onClick={async () => {
                  const m = resetting;
                  setResetting(null);
                  await run(async () => (await api.resetMemberTwoStep(m.id), tr(`Two-step sign-in is off for ${m.name}. They can set it up again.`)));
                }}
              >
                Turn off
              </button>
            </div>
          </div>
        </div>
      )}
      {removing && (
        <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && setRemoving(null)}>
          <div className="modal" role="dialog" aria-modal="true" aria-label="Remove from the workspace">
            <h2>Remove {removing.name}?</h2>
            <p>
              They lose access to {ws.name} right away, along with their project roles and any tokens they made for it, such as for CI. Their
              work, comments and history stay. You can add them back later.
            </p>
            <div className="modal-actions">
              <button onClick={() => setRemoving(null)}>Cancel</button>
              <button
                autoFocus
                className="danger"
                disabled={busy}
                onClick={async () => {
                  const m = removing;
                  setRemoving(null);
                  await run(async () => (await api.removeMember(m.id), tr(`Removed ${m.name}.`)));
                }}
              >
                Remove
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** Account menu > Change password. */
export function ChangePassword({ api, onClose }: { api: Api; onClose: () => void }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [endTokens, setEndTokens] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [onClose]);
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label="Change password"
        onSubmit={async (e) => {
          e.preventDefault();
          if (next !== again) return setError(tr('The new passwords don’t match.'));
          setBusy(true);
          setError('');
          try {
            await api.changePassword(current, next, endTokens);
            setDone(true);
          } catch (err) {
            setError((err as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <h2>Change password</h2>
        {done ? (
          <>
            {endTokens
              ? <p role="status">Your password is changed, and you are signed out everywhere else. The tokens you made for scripts and CI ended too.</p>
              : <p role="status">Your password is changed, and you are signed out everywhere else. Tokens you made for scripts and CI still work.</p>}
            <div className="modal-actions">
              <button type="button" onClick={onClose}>Done</button>
            </div>
          </>
        ) : (
          <>
            <label>
              Current password
              <input type="password" autoComplete="current-password" autoFocus required value={current} onChange={(e) => setCurrent(e.target.value)} />
            </label>
            <label>
              New password (10 characters or more)
              <input type="password" autoComplete="new-password" required minLength={10} maxLength={200} value={next} onChange={(e) => setNext(e.target.value)} />
            </label>
            <label>
              New password again
              <input type="password" autoComplete="new-password" required value={again} onChange={(e) => setAgain(e.target.value)} />
            </label>
            <label className="check-line">
              <input type="checkbox" checked={endTokens} onChange={(e) => setEndTokens(e.target.checked)} />
              Also end the tokens I made for scripts and CI
            </label>
            {error && <p className="error" role="alert">{error}</p>}
            <div className="modal-actions">
              <button type="button" onClick={onClose}>Cancel</button>
              <button disabled={busy}>Change password</button>
            </div>
          </>
        )}
      </form>
    </div>
  );
}
