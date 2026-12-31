import { useCallback, useEffect, useState } from 'react';
import type { AccessState, Api } from '../api';
import { AskFields } from './SignUp';

const LOOK_EVERY = 30_000;

/** What someone in no workspace sees: their request, or the form to make one. Opens Trace by itself once approved. */
export function Waiting({ api, email, onIn, onSignOut }: { api: Api; email: string; onIn: () => void; onSignOut: () => void }) {
  const [state, setState] = useState<AccessState | null>(null);
  const [team, setTeam] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const look = useCallback(() => {
    api.accessRequest().then((s) => {
      setState(s);
      setError('');
      if (s.request?.status === 'approved') onIn();
    }, (e) => setError((e as Error).message));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- onIn is a new function each time
  }, [api]);
  useEffect(() => {
    look();
    const timer = setInterval(look, LOOK_EVERY);
    return () => clearInterval(timer);
  }, [look]);
  const request = state?.request;
  const mayAsk = !!state?.asks && !request;
  return (
    <form
      className="login signup"
      onSubmit={(e) => {
        e.preventDefault();
        setBusy(true);
        setError('');
        api.askAccess(team, note).then(setState, (err) => setError((err as Error).message)).finally(() => setBusy(false));
      }}
    >
      {request?.status === 'waiting' && (
        <>
          <h1>Waiting for approval</h1>
          <p role="status">You asked for access for <b>{request.workspaceName}</b>. We’ll email <b>{email}</b> when it is approved, and this page opens Trace by itself.</p>
        </>
      )}
      {request?.status === 'refused' && (
        <>
          <h1>Your request was not approved</h1>
          <p role="status">You can’t use Trace with <b>{email}</b>. If someone invites you to their workspace, you can sign in here.</p>
        </>
      )}
      {/* Approved, and since then removed from every workspace. */}
      {state && !mayAsk && (!request || request.status === 'approved') && (
        <>
          <h1>You’re not in a workspace</h1>
          <p role="status">Ask an admin to invite <b>{email}</b>.</p>
        </>
      )}
      {mayAsk && (
        <>
          <h1>Ask for access</h1>
          <p className="meta login-sub">You’re not in a workspace yet. Ask for one, and start once it is approved.</p>
          <AskFields team={team} onTeam={setTeam} note={note} onNote={setNote} />
          <button disabled={busy}>Ask for access</button>
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <button type="button" className="link login-forgot" onClick={onSignOut}>Sign out</button>
    </form>
  );
}
