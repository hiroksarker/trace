import { tr } from '../i18n';
import { lazy } from 'react';
import { can } from '../api';
import { Backlog } from '../Backlog';
import { definePages } from '../engine/define';

// Pages other than the board, backlog and home are fetched when first opened, so signing in downloads less.
const Dashboard = lazy(() => import('../Dashboard').then((m) => ({ default: m.Dashboard })));
const FlowReport = lazy(() => import('../FlowReport').then((m) => ({ default: m.FlowReport })));
const Integrations = lazy(() => import('../Integrations').then((m) => ({ default: m.Integrations })));
const Release = lazy(() => import('../Release').then((m) => ({ default: m.Release })));
const Roadmap = lazy(() => import('../Roadmap').then((m) => ({ default: m.Roadmap })));

const section = tr('Planning');

export default definePages(
  {
    id: 'summary', title: tr('Summary'), icon: 'grid', scope: 'project', area: 'work', section, order: 100,
    render: (c) => <Dashboard api={c.api} projectKey={c.projectKey} onQuery={c.runQuery} onBacklog={() => c.go('backlog')} onOpen={c.open} />,
  },
  {
    id: 'backlog', title: tr('Backlog'), icon: 'list', scope: 'project', area: 'work', section, order: 110,
    render: (c) => <Backlog api={c.api} project={c.project} onOpen={c.open} onReload={c.reload} onBoard={() => c.go('board')} refresh={c.refresh} />,
  },
  // Drawn by App, which holds the board's live data.
  { id: 'board', title: tr('Board'), icon: 'board', scope: 'project', area: 'work', section, order: 120 },
  {
    id: 'roadmap', title: tr('Roadmap'), icon: 'roadmap', scope: 'project', area: 'work', section, order: 130,
    render: (c) => <Roadmap api={c.api} projectKey={c.projectKey} onOpen={c.open} refresh={c.refresh} />,
  },
  {
    id: 'release', title: tr('Releases'), icon: 'readiness', scope: 'project', area: 'work', section, order: 140,
    render: (c) => (
      <Release
        api={c.api} project={c.project} releaseId={c.releaseId} onRelease={c.setReleaseId} onProject={c.selectProject} meId={c.meId}
        canManage={can(c.project, 'manage_releases')} canEditItems={can(c.project, 'edit_items')} onOpen={c.open} onOpenDoc={c.openDoc} onReload={c.reload} refresh={c.refresh}
      />
    ),
  },
  {
    id: 'flow', title: tr('Flow report'), icon: 'trend', scope: 'project', area: 'work', section, order: 160,
    render: (c) => <FlowReport api={c.api} projectKey={c.projectKey} onOpen={c.open} />,
  },
  {
    id: 'integrations', title: tr('Project settings'), icon: 'gear', scope: 'project', area: 'work', order: 900, adminOnly: true,
    settings: { label: tr('Project settings: imports and GitHub'), order: 10 },
    render: (c) => <Integrations api={c.api} projectKey={c.projectKey} workspaceAdmin={c.admin} />,
  },
);
