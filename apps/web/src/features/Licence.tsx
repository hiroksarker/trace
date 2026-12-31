import { useEffect, useState } from 'react';
import type { Api, LicenceState } from '../api';
import { locale } from '../i18n';
import { copyText } from '../ticket/bits';
import { buyLink } from './Upgrade';

const day = (at: string) => new Date(at).toLocaleDateString(locale);

/** The free month or the licence, and where an admin pastes a key. Only on a hosted Trace. */
export function Licence({ api, admin, onAdded }: { api: Api; admin: boolean; onAdded: () => void }) {
  const [licence, setLicence] = useState<LicenceState | null>(null);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    api.licence().then(setLicence, (e) => setError((e as Error).message));
  }, [api]);
  const add = () => {
    setBusy(true);
    setError('');
    api.addLicence(key.trim()).then((l) => (setLicence(l), setKey(''), onAdded()), (e) => setError((e as Error).message)).finally(() => setBusy(false));
  };
  const buy = buyLink(licence?.buyAt);
  // With a licence, its date is the one that matters unless the free month outlasts it.
  const licensed = !!licence?.licenceUntil && licence.until === licence.licenceUntil;
  return (
    <section className="licence-box" aria-label="Licence">
      <h3>Licence</h3>
      {licence?.until && (
        <p>
          {licence.open
            ? licensed ? <>Your licence lasts until <b>{day(licence.until)}</b>.</> : <>The features marked Paid are free until <b>{day(licence.until)}</b>. After that they need a licence.</>
            : licensed ? <>Your licence ended on <b>{day(licence.until)}</b>, so the features marked Paid are locked.</> : <>The free month ended on <b>{day(licence.until)}</b>, so the features marked Paid are locked.</>}{' '}
          <span className="meta">Everything else stays free, and nothing is deleted.</span>
        </p>
      )}
      {licence && (
        <p className="meta licence-id">
          Workspace ID, to give when you buy: <code>{licence.workspaceId}</code>{' '}
          <button className="link" onClick={() => void copyText(licence.workspaceId).then(setCopied)}>{copied ? 'Copied' : 'Copy'}</button>
        </p>
      )}
      {admin && (
        <form onSubmit={(e) => (e.preventDefault(), add())}>
          <input aria-label="Licence key" placeholder="Paste a licence key" value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off" spellCheck={false} />
          <button className="primary" disabled={busy || !key.trim()}>Add</button>
          {buy && <a href={buy} target="_blank" rel="noreferrer">Get a licence</a>}
        </form>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}
