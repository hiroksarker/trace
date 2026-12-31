import { useEffect, useState } from 'react';
import type { AccessRequest, Api } from '../api';
import { locale } from '../i18n';
import './signup.css';

const day = (at: string) => new Date(at).toLocaleDateString(locale);

/** Settings, Access requests: the server's owner lets people in, or doesn't. */
export function AccessRequests({ api }: { api: Api }) {
  const [all, setAll] = useState<AccessRequest[] | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    api.accessRequests().then(setAll, (e) => setError((e as Error).message));
  }, [api]);
  const decide = (r: AccessRequest, yes: boolean) => {
    setBusy(r.accountId);
    setError('');
    api.decideAccess(r.accountId, yes).then(setAll, (e) => setError((e as Error).message)).finally(() => setBusy(''));
  };
  const waiting = all?.filter((r) => r.status === 'waiting') ?? [];
  const decided = all?.filter((r) => r.status !== 'waiting') ?? [];
  return (
    <section className="access-page">
      <h2>Access requests</h2>
      <p className="meta">People who confirmed their email and want to use this Trace. Approving makes a workspace of their own, which you can’t see into, and emails them.</p>
      {error && <p className="error" role="alert">{error}</p>}
      {all && !waiting.length && <p className="access-none">Nobody is waiting.</p>}
      {waiting.length > 0 && (
        <ul className="access-list">
          {waiting.map((r) => (
            <li key={r.accountId}>
              <div>
                <b>{r.name}</b> <span className="meta">{r.email}</span>
                <p>Workspace: <b>{r.workspaceName}</b></p>
                {r.note && <p className="access-note">{r.note}</p>}
                <span className="meta">Asked on {day(r.createdAt)}</span>
              </div>
              <div className="access-actions">
                <button disabled={!!busy} onClick={() => decide(r, false)}>Refuse</button>
                <button className="primary" disabled={!!busy} onClick={() => decide(r, true)}>Approve</button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {decided.length > 0 && <h3>Decided</h3>}
      {decided.length > 0 && (
        <ul className="access-list">
          {decided.map((r) => (
            <li key={r.accountId}>
              <div>
                <b>{r.name}</b> <span className="meta">{r.email} · {r.workspaceName}</span>
                <p className="meta">{r.status === 'approved' ? <>Approved on {day(r.decidedAt!)}</> : <>Refused on {day(r.decidedAt!)}</>}</p>
              </div>
              {r.status === 'refused' && <div className="access-actions"><button disabled={!!busy} onClick={() => decide(r, true)}>Approve</button></div>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
