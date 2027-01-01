import { tr } from '../i18n';
import { lazy } from 'react';
import { can } from '../api';
import { definePages, type ProjectPage } from '../engine/define';

const AutomatedTests = lazy(() => import('./AutomatedTests').then((m) => ({ default: m.AutomatedTests })));
const Suites = lazy(() => import('./Suites').then((m) => ({ default: m.Suites })));
const Schedules = lazy(() => import('./Schedules').then((m) => ({ default: m.Schedules })));
const Explore = lazy(() => import('./Explore').then((m) => ({ default: m.Explore })));
const CodeTests = lazy(() => import('./CodeTests').then((m) => ({ default: m.CodeTests })));
const ToolResults = lazy(() => import('./ToolResults').then((m) => ({ default: m.ToolResults })));
const TestPlan = lazy(() => import('./TestPlan').then((m) => ({ default: m.TestPlan })));
const Heals = lazy(() => import('./Heals').then((m) => ({ default: m.Heals })));
const Pictures = lazy(() => import('./Pictures').then((m) => ({ default: m.Pictures })));
const Environments = lazy(() => import('./Environments').then((m) => ({ default: m.Environments })));

type Rest = Omit<ProjectPage, 'scope' | 'area' | 'section' | 'feature'>;
const page = (p: Rest): ProjectPage => ({ ...p, scope: 'project', area: 'tests', section: tr('Test automation'), feature: 'test-automation' });

export default definePages(
  page({
    id: 'autotests', title: tr('Automated tests'), command: tr('Automated tests: overview'), icon: 'bolt', order: 380,
    render: (c) => <AutomatedTests api={c.api} projectKey={c.projectKey} onOpenRun={c.openRun} onView={c.go} />,
  }),
  page({
    id: 'codetests', title: tr('Tests in your code'), icon: 'branch', order: 381,
    render: (c) => <CodeTests api={c.api} projectKey={c.projectKey} canRun={can(c.project, 'manage_runs')} onOpenRun={c.openRun} onView={c.go} />,
  }),
  page({
    id: 'toolresults', title: tr('Results from your tools'), command: tr('Results from your tools: Playwright, Cypress, Selenium and more'), icon: 'plug', order: 381.2,
    render: (c) => <ToolResults api={c.api} projectKey={c.projectKey} canRun={can(c.project, 'execute_tests')} onView={c.go} />,
  }),
  page({
    id: 'codeplan', title: tr('Test plan from code'), command: tr('Test plan from your code'), icon: 'roadmap', order: 381.5,
    render: (c) => <TestPlan api={c.api} projectKey={c.projectKey} code={c.params.code} canRun={can(c.project, 'manage_runs')} canWrite={can(c.project, 'manage_tests')} onOpenRun={c.openRun} onView={c.go} />,
  }),
  page({
    id: 'suites', title: tr('Test suites'), icon: 'list', order: 382,
    render: (c) => <Suites api={c.api} projectKey={c.projectKey} canManage={can(c.project, 'manage_runs')} onOpenRun={c.openRun} onView={c.go} />,
  }),
  page({
    id: 'testschedules', title: tr('Schedules'), command: tr('Test schedules'), icon: 'clock', order: 384,
    render: (c) => (
      <Schedules key={c.params.suite} api={c.api} projectKey={c.projectKey} canManage={can(c.project, 'manage_runs')} forSuite={c.params.suite} onOpenRun={c.openRun} onView={c.go} />
    ),
  }),
  page({
    id: 'explore', title: tr('Explore an app'), command: tr('Explore an app and draft tests'), icon: 'globe', order: 386,
    render: (c) => <Explore api={c.api} projectKey={c.projectKey} canRun={can(c.project, 'manage_runs')} canWrite={can(c.project, 'manage_tests')} site={c.params.site} onOpenRun={c.openRun} onView={c.go} />,
  }),
  page({
    id: 'heals', title: tr('Healed steps'), icon: 'refresh', order: 388,
    render: (c) => <Heals api={c.api} projectKey={c.projectKey} canDecide={can(c.project, 'manage_tests')} onOpenRun={c.openRun} />,
  }),
  page({
    id: 'pictures', title: tr('Visual changes'), icon: 'image', order: 389,
    render: (c) => <Pictures api={c.api} projectKey={c.projectKey} canDecide={can(c.project, 'manage_tests')} onOpenRun={c.openRun} />,
  }),
  page({
    id: 'environments', title: tr('Environments'), command: tr('Test environments'), icon: 'deploy', order: 390,
    render: (c) => <Environments key={`${c.params.site} ${c.params.edit}`} api={c.api} projectKey={c.projectKey} canManage={can(c.project, 'manage_runs')} site={c.params.site} edit={c.params.edit} />,
  }),
);
