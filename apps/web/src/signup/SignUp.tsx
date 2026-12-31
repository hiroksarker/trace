import { type FormEvent, useEffect, useState } from 'react';
import { askForLink, finishSignUp, signUpEmail } from '../api';
import './signup.css';

/** First step: an email, to show that it is theirs. */
export function SignUp({ email: typed, onBack }: { email: string; onBack: () => void }) {
  const [email, setEmail] = useState(typed);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <form
      className="login"
      onSubmit={(e) => {
        e.preventDefault();
        setBusy(true);
        setError('');
        askForLink(email).then(() => setSent(true), (err) => setError((err as Error).message)).finally(() => setBusy(false));
      }}
    >
      <h1>{sent ? 'Check your email' : 'Create an account'}</h1>
      {sent ? (
        <p role="status">We sent a link to <b>{email}</b>. Open it to go on. It works for 24 hours. If it doesn’t come, look in your spam folder.</p>
      ) : (
        <>
          <p className="meta login-sub">Confirm your email, then ask for access. You can start once your request is approved.</p>
          <input type="email" placeholder="Email" aria-label="Email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
          <button disabled={busy}>Email me a link</button>
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <button type="button" className="link login-forgot" onClick={onBack}>Back to sign in</button>
    </form>
  );
}

/** What a request says, the same for a new account and one that is in no workspace. */
export function AskFields({ team, onTeam, note, onNote }: { team: string; onTeam: (s: string) => void; note: string; onNote: (s: string) => void }) {
  return (
    <>
      <input placeholder="Team or company name" aria-label="Team or company name" autoComplete="organization" maxLength={120} required value={team} onChange={(e) => onTeam(e.target.value)} />
      <textarea placeholder="What will you use Trace for? (optional)" aria-label="What will you use Trace for? (optional)" maxLength={500} rows={3} value={note} onChange={(e) => onNote(e.target.value)} />
    </>
  );
}

/** Where the emailed link lands: the rest of the account, and the request for access. */
export function FinishSignUp({ link, onToken, onBack }: { link: string; onToken: (token: string) => void; onBack: () => void }) {
  const [email, setEmail] = useState('');
  const [dead, setDead] = useState('');
  const [name, setName] = useState('');
  const [team, setTeam] = useState('');
  const [note, setNote] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    signUpEmail(link).then(setEmail, (e) => setDead((e as Error).message));
  }, [link]);
  const finish = (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    finishSignUp({ token: link, name, password, workspaceName: team, note }).then(onToken, (err) => {
      setError((err as Error).message);
      setBusy(false);
    });
  };
  return (
    <form className="login signup" onSubmit={finish}>
      <h1>{dead ? 'This link doesn’t work' : 'Ask for access'}</h1>
      {dead && <p className="error">{dead}</p>}
      {email && (
        <>
          <p className="meta login-sub"><b>{email}</b> is confirmed. Tell us who you are.</p>
          <input type="email" autoComplete="username" value={email} readOnly hidden />
          <input placeholder="Your name" aria-label="Your name" autoComplete="name" maxLength={120} autoFocus required value={name} onChange={(e) => setName(e.target.value)} />
          <AskFields team={team} onTeam={setTeam} note={note} onNote={setNote} />
          <input type="password" placeholder="Password, 10 characters or more" aria-label="Password" autoComplete="new-password" minLength={10} maxLength={200} required value={password} onChange={(e) => setPassword(e.target.value)} />
          <button disabled={busy}>Ask for access</button>
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <button type="button" className="link login-forgot" onClick={onBack}>Go to sign in</button>
    </form>
  );
}

