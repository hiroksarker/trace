import { tr } from '../i18n';
import { lazy } from 'react';
import { definePages } from '../engine/define';

const AccessRequests = lazy(() => import('./AccessRequests').then((m) => ({ default: m.AccessRequests })));

export default definePages({
  id: 'access-requests', title: tr('Access requests'), icon: 'key', scope: 'workspace', bare: true, order: 935, ownerOfServer: true,
  settings: { label: tr('Access requests'), order: 15 },
  render: (c) => <AccessRequests api={c.api} />,
});
