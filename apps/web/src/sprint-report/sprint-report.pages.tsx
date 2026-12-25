import { tr } from '../i18n';
import { lazy } from 'react';
import { definePages } from '../engine/define';

const SprintReports = lazy(() => import('./SprintReports').then((m) => ({ default: m.SprintReports })));

export default definePages({
  id: 'sprintreport', title: tr('Sprint reports'), icon: 'breakdown', scope: 'project', area: 'work', section: tr('Planning'), order: 150, feature: 'sprint-reports',
  render: (c) => <SprintReports api={c.api} project={c.project} onOpen={c.open} onBacklog={() => c.go('backlog')} refresh={c.refresh} />,
});
