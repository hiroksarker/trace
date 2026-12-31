import { useEffect, useState } from 'react';
import type { Api, FeatureSwitch, LicenceState } from '../api';
import { Icon } from '../icons';
import { locale, tr } from '../i18n';
import './features.css';

const DAY = 86_400_000;
export const daysLeft = (until: string, now = Date.now()) => Math.max(0, Math.ceil((Date.parse(until) - now) / DAY));

/** Where to buy, only when it is an address that is safe to open. */
export const buyLink = (at: string | null | undefined) => (at && /^(https:\/\/|mailto:)/i.test(at) ? at : null);

/** What a paid page shows once the free month and any licence have ended. */
export function Upgrade({ api, feature, admin, onLicence }: { api: Api; feature: FeatureSwitch; admin: boolean; onLicence: () => void }) {
  const [licence, setLicence] = useState<LicenceState | null>(null);
  useEffect(() => {
    api.licence().then(setLicence, () => {});
  }, [api]);
  const buy = buyLink(licence?.buyAt);
  return (
    <div className="empty-state upgrade">
      <span className="empty-icon"><Icon name="lock" /></span>
      <h3>{tr(feature.name)} needs a licence</h3>
      <p className="meta">{tr(feature.about)}</p>
      <p className="meta">
        {licence?.licenceUntil ? 'This workspace’s licence has ended.' : 'This workspace’s free month has ended.'} Nothing was deleted, and everything is here again once a licence is added.
      </p>
      <div className="upgrade-actions">
        {buy && <a className="button primary" href={buy} target="_blank" rel="noreferrer">Get a licence</a>}
        {admin && <button className={buy ? '' : 'primary'} onClick={onLicence}>Add a licence key</button>}
      </div>
      {!admin && <p className="meta">Ask a workspace admin to add one.</p>}
    </div>
  );
}

/** Above a paid page in its last week, so nobody is surprised. */
export function EndsSoon({ feature }: { feature?: FeatureSwitch }) {
  if (!feature?.paid || !feature.on || feature.locked || !feature.openUntil) return null;
  const days = daysLeft(feature.openUntil);
  if (days > 7) return null;
  return <p className="ends-soon" role="status"><Icon name="clock" /> {tr(feature.name)} works here until {new Date(feature.openUntil).toLocaleDateString(locale)}. After that it needs a licence.</p>;
}
