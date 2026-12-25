import { tr } from '../i18n';
import { lazy } from 'react';
import { definePages } from '../engine/define';
import { ForYou } from '../ForYou';
import { MyWork } from '../MyWork';
import { NotificationsPage } from '../Notifications';
import { Search } from '../Search';

const Automation = lazy(() => import('../Automation').then((m) => ({ default: m.Automation })));
const Dashboards = lazy(() => import('../Dashboards').then((m) => ({ default: m.Dashboards })));
const Docs = lazy(() => import('../Docs').then((m) => ({ default: m.Docs })));
const Marketplace = lazy(() => import('../Marketplace').then((m) => ({ default: m.Marketplace })));
const People = lazy(() => import('../People').then((m) => ({ default: m.People })));
const Security = lazy(() => import('../Security').then((m) => ({ default: m.Security })));

export default definePages(
  {
    id: 'docs', title: tr('Wiki'), icon: 'doc', scope: 'project', area: 'docs', order: 500,
    render: (c) => <Docs api={c.api} project={c.project} onOpen={c.open} onOpenDoc={c.openDoc} initialDoc={c.docRef.startsWith(`${c.projectKey}-DOC-`) ? c.docRef : undefined} />,
  },
  {
    id: 'home', title: tr('For you'), icon: 'user', scope: 'workspace', bare: true, order: 600,
    render: (c) => <ForYou api={c.api} name={c.me.account.name || c.me.account.email} onOpen={c.open} onOpenDashboard={c.openDashboard} refresh={c.refresh} />,
  },
  {
    id: 'mywork', title: tr('My work'), icon: 'check', scope: 'workspace', bare: true, order: 610,
    render: (c) => <MyWork api={c.api} onOpen={c.open} refresh={c.refresh} />,
  },
  {
    id: 'notifications', title: tr('Notifications'), icon: 'bell', scope: 'workspace', bare: true, order: 620,
    render: (c) => <NotificationsPage api={c.api} notes={c.notes} onOpen={c.open} onOpenRelease={c.openRelease} />,
  },
  {
    id: 'dashboards', title: tr('Dashboards'), icon: 'grid', scope: 'workspace', bare: true, order: 630,
    render: (c) => c.project && <Dashboards key={c.projectKey} api={c.api} project={c.project} openId={c.dashboardId} onQuery={c.runQuery} onOpen={c.open} />,
  },
  {
    id: 'automation', title: tr('Automation'), icon: 'bolt', scope: 'workspace', bare: true, order: 640,
    settings: { label: tr('Automation rules and SLAs'), order: 30 },
    render: (c) => <Automation api={c.api} admin={c.admin} />,
  },
  {
    id: 'apps', title: tr('Apps'), icon: 'apps', scope: 'workspace', bare: true, order: 650,
    settings: { label: tr('Apps: Slack, Teams, webhooks and more'), order: 20 },
    render: (c) => <Marketplace api={c.api} admin={c.admin} onView={c.go} />,
  },
  {
    id: 'search', title: tr('Filters'), command: tr('Filters: search with TQL'), icon: 'filter', scope: 'workspace', order: 660,
    render: (c) => <Search api={c.api} initial={c.query} onOpen={c.open} />,
  },
  {
    id: 'people', title: tr('People'), icon: 'user', scope: 'workspace', order: 910, adminOnly: true,
    settings: { label: tr('People: invites, roles and passwords'), order: 40 },
    render: (c) => <People api={c.api} me={c.me} workspaceId={c.workspace} />,
  },
  {
    id: 'security', title: tr('Security'), icon: 'shield', scope: 'workspace', bare: true, order: 920, adminOnly: true,
    settings: { label: tr('Security: sign-in and audit log'), order: 50 },
    render: (c) => <Security api={c.api} me={c.me} workspaceId={c.workspace} />,
  },
);
