import { tr } from '../i18n';
import { lazy } from 'react';
import { can, type RecordKind } from '../api';
import { definePages, type ProjectPage } from '../engine/define';

const PlanPage = lazy(() => import('./PlanPage').then((m) => ({ default: m.PlanPage })));
const Registers = lazy(() => import('./RegistersPage').then((m) => ({ default: m.Registers })));
const Budget = lazy(() => import('./Budget').then((m) => ({ default: m.Budget })));

const planPage = (page: Omit<ProjectPage, 'scope' | 'area' | 'section' | 'feature'>): ProjectPage => ({
  ...page, scope: 'project', area: 'work', section: tr('Project management'), feature: 'plan',
});

export default definePages(
  planPage({
    id: 'plan', title: tr('Project plan'), icon: 'check', order: 200,
    render: (c) => (
      <PlanPage api={c.api} project={c.project} onOpen={c.open} onOpenDoc={c.openDoc} onView={c.go} onRegister={(kind) => c.go('registers', { kind })} refresh={c.refresh} />
    ),
  }),
  planPage({
    id: 'registers', title: tr('Registers'), command: tr('Registers: risks, changes, stakeholders'), icon: 'warn', order: 210,
    render: (c) => (
      <Registers
        api={c.api} project={c.project} kind={(c.params.kind ?? 'risk') as RecordKind} onKind={(kind) => c.go('registers', { kind })} onOpen={c.open} refresh={c.refresh}
      />
    ),
  }),
  planPage({
    id: 'budget', title: tr('Budget'), icon: 'number', order: 220, when: (project) => can(project, 'manage_plan'),
    render: (c) => <Budget api={c.api} project={c.project} />,
  }),
);
