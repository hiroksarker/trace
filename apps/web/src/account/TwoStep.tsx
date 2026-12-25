import { tr } from '../i18n';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { encode } from 'uqr';
import type { Api, TwoStepStatus } from '../api';
import { copyText } from '../ticket/bits';
import { CodeInput } from './CodeInput';
import './twostep.css';

/** The setup link as a QR code, always dark on white so every camera reads it. */
function Qr({ text }: { text: string }) {
  const { data, size } = encode(text, { ecc: 'M', border: 2 });
  const path = data.flatMap((row, y) => row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : ''))).join('');
  return (
    <svg className="ts-qr" viewBox={`0 0 ${size} ${size}`} role="img" aria-label="QR code for your authenticator app" shapeRendering="crispEdges">
      <rect width={size} height={size} style={{ fill: '#fff' }} />
      <path d={path} style={{ fill: '#000' }} />
    </svg>
  );
}

type Step = { at: 'home' } | { at: 'scan'; secret: string; link: string } | { at: 'codes'; codes: string[]; fresh: boolean } | { at: 'renew' } | { at: 'off' };

/** Setting up, renewing recovery codes and turning off two-step sign-in. `onDone` says whether it is on when they leave. */
export function TwoStep({ api, email, intro, onDone, cancel = tr('Close') }: { api: Api; email: string; intro?: ReactNode; onDone: (on: boolean) => void; cancel?: string }) {
  const [status, setStatus] = useState<TwoStepStatus | null>(null);
  const [step, setStep] = useState<Step>({ at: 'home' });
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [kept, setKept] = useState(false);
  const load = () => api.twoStep().then(setStatus, (e) => setError((e as Error).message));
  useEffect(() => void load(), [api]);

  const go = (next: Step) => (setStep(next), setPassword(''), setCode(''), setError(''));
  const act = (fn: () => Promise<Step>) => async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      go(await fn());
      await load();
    } catch (err) {
      setError((err as Error).message);
      setCode('');
    } finally {
      setBusy(false);
    }
  };
  const passwordField = (
    <label>
      Your password
      <input type="password" autoComplete="current-password" autoFocus required value={password} onChange={(e) => setPassword(e.target.value)} />
    </label>
  );
  const problem = error && <p className="error" role="alert">{error}</p>;
  const leave = <button type="button" onClick={() => onDone(!!status?.on)}>{cancel}</button>;
  const back = <button type="button" onClick={() => go({ at: 'home' })}>Back</button>;

  if (step.at === 'codes') {
    const text = step.codes.join('\n');
    return (
      <div className="ts">
        <h2>{step.fresh ? 'Two-step sign-in is on' : 'Your new recovery codes'}</h2>
        <p>If you lose your phone, each of these codes signs you in once. Keep them somewhere other than your phone. <b>They are not shown again.</b></p>
        <ul className="ts-codes" aria-label="Recovery codes">{step.codes.map((c) => <li key={c}>{c}</li>)}</ul>
        <div className="ts-keep">
          <button type="button" onClick={async () => ((await copyText(text)) ? setKept(true) : setError(tr('Could not copy. Select the codes and copy them instead.')))}>Copy</button>
          <a className="button" download="trace-recovery-codes.txt" onClick={() => setKept(true)}
            href={`data:text/plain;charset=utf-8,${encodeURIComponent(`${tr(`Trace recovery codes for ${email}`)}\n${tr('Each works once.')}\n\n${text}\n`)}`}>Download</a>
          {kept && <span className="meta" role="status">Saved</span>}
        </div>
        {problem}
        <div className="modal-actions"><button type="button" onClick={() => onDone(true)}>I have kept them</button></div>
      </div>
    );
  }
  if (step.at === 'scan') {
    return (
      <form className="ts" onSubmit={act(async () => (setKept(false), { at: 'codes', codes: (await api.confirmTwoStep(code)).recoveryCodes, fresh: true }))}>
        <h2>Scan this with your phone</h2>
        <ol className="ts-steps">
          <li>Open an authenticator app, such as Google Authenticator, Microsoft Authenticator, 1Password or Authy.</li>
          <li>
            Add an account and scan the code.
            <Qr text={step.link} />
            <details><summary>Can’t scan it?</summary><p>Type this key into the app instead: <code>{step.secret.match(/.{4}/g)!.join(' ')}</code></p></details>
          </li>
          <li>Type the 6 digits the app shows.<CodeInput value={code} onChange={setCode} /></li>
        </ol>
        {problem}
        <div className="modal-actions">{back}<button disabled={busy}>Turn on</button></div>
      </form>
    );
  }
  if (step.at === 'renew') {
    return (
      <form className="ts" onSubmit={act(async () => (setKept(false), { at: 'codes', codes: (await api.renewRecoveryCodes(code)).recoveryCodes, fresh: false }))}>
        <h2>Make new recovery codes</h2>
        <p>The old ones stop working.</p>
        <label>Code from your app<CodeInput value={code} onChange={setCode} /></label>
        {problem}
        <div className="modal-actions">{back}<button disabled={busy}>Make new codes</button></div>
      </form>
    );
  }
  if (step.at === 'off') {
    return (
      <form className="ts" onSubmit={act(async () => (await api.turnOffTwoStep(password, code), { at: 'home' }))}>
        <h2>Turn off two-step sign-in?</h2>
        <p>Your password alone will open your account. Workspaces that require two-step sign-in will close to you.</p>
        {passwordField}
        <label>Code from your app, or a recovery code<CodeInput recovery value={code} onChange={setCode} label="Code" /></label>
        {problem}
        <div className="modal-actions">{back}<button className="danger" disabled={busy}>Turn off</button></div>
      </form>
    );
  }
  if (!status) return <div className="ts"><h2>Two-step sign-in</h2>{problem}<div className="modal-actions">{leave}</div></div>;
  if (status.on) {
    return (
      <div className="ts">
        <h2>Two-step sign-in is on</h2>
        <p>Signing in takes your password and a code from your phone.</p>
        <p className={status.recoveryLeft < 3 ? 'ts-low' : 'meta'}>{status.recoveryLeft} of 10 recovery codes left.</p>
        <div className="ts-keep">
          <button type="button" onClick={() => go({ at: 'renew' })}>Make new recovery codes</button>
          <button type="button" className="danger-link" onClick={() => go({ at: 'off' })}>Turn off</button>
        </div>
        <p className="meta">New phone? Turn it off, then on again with the new one.</p>
        <div className="modal-actions">{leave}</div>
      </div>
    );
  }
  return (
    <form className="ts" onSubmit={act(async () => ({ at: 'scan', ...(await api.startTwoStep(password)) }))}>
      <h2>Two-step sign-in</h2>
      {intro ?? <p>After your password, Trace asks for a code from an app on your phone. A stolen password is then not enough to get in.</p>}
      {status.available ? passwordField : <p className="error">This server isn’t ready for it. Whoever runs it needs to set <code>TRACE_SECRET_KEY</code>.</p>}
      {problem}
      <div className="modal-actions">{leave}<button disabled={busy || !status.available}>Set it up</button></div>
    </form>
  );
}

/** Account menu > Two-step sign-in. */
export function TwoStepDialog({ api, email, onClose }: { api: Api; email: string; onClose: () => void }) {
  return (
    <div className="modal-back">
      <div className="modal" role="dialog" aria-modal="true" aria-label="Two-step sign-in">
        <TwoStep api={api} email={email} onDone={onClose} />
      </div>
    </div>
  );
}
