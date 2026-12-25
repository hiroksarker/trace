import { tr } from '../i18n';
import { lazy } from 'react';
import { definePages } from '../engine/define';
import './features.css';

const Features = lazy(() => import('./Features').then((m) => ({ default: m.Features })));

export default definePages({
  id: 'features', title: tr('Features'), command: tr('Features: turn parts of Trace on or off'), icon: 'grid', scope: 'workspace', bare: true, order: 930, adminOnly: true,
  settings: { label: tr('Features: turn parts of Trace on or off'), order: 45 },
  render: (c) => <Features api={c.api} features={c.features} admin={c.admin} onChange={c.onFeatures} />,
});
