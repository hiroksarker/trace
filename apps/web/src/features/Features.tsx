import { locale, tr } from '../i18n';
import { useState } from 'react';
import type { Api, FeatureSwitch } from '../api';
import { Licence } from './Licence';

/** Settings, Features: the parts of Trace a workspace can do without. */
export function Features({ api, features, admin, onChange }: { api: Api; features: FeatureSwitch[]; admin: boolean; onChange: (f: FeatureSwitch[]) => void }) {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const flip = (f: FeatureSwitch) => {
    setBusy(f.id);
    setError('');
    api.setFeature(f.id, !f.on).then(onChange, (e) => setError((e as Error).message)).finally(() => setBusy(''));
  };
  return (
    <section className="features-page">
      <h2>Features</h2>
      <p className="meta">Turn off what your team doesn’t use, or what is causing trouble. Its pages go away for everyone in this workspace, and nothing in it is deleted.</p>
      {features.some((f) => f.paid) && <Licence api={api} admin={admin} onAdded={() => api.featureSwitches().then(onChange, (e) => setError((e as Error).message))} />}
      {error && <p className="error" role="alert">{error}</p>}
      <ul className="features-list">
        {features.map((f) => (
          <li key={f.id}>
            <input id={`feature-${f.id}`} className="switch-input" type="checkbox" role="switch" checked={f.on} disabled={!admin || !!busy} onChange={() => flip(f)} />
            <label htmlFor={`feature-${f.id}`}>
              <b>{tr(f.name)}{f.paid && <span className="paid-tag">Paid</span>}</b>
              <span className="meta">{tr(f.about)}</span>
              {f.changedBy && f.changedAt && (
                <span className="meta">Turned {f.on ? 'on' : 'off'} by {f.changedBy} on {new Date(f.changedAt).toLocaleDateString(locale)}</span>
              )}
            </label>
          </li>
        ))}
      </ul>
    </section>
  );
}
