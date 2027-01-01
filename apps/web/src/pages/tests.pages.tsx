import { tr } from '../i18n';
import { lazy } from 'react';
import { can } from '../api';
import { definePages, type ProjectPage } from '../engine/define';

const Runs = lazy(() => import('../Runs').then((m) => ({ default: m.Runs })));
const TestCases = lazy(() => import('../TestCases').then((m) => ({ default: m.TestCases })));
const SharedStepsPage = lazy(() => import('../tests/SharedStepsPage').then((m) => ({ default: m.SharedStepsPage })));
const Milestones = lazy(() => import('../TestManagement').then((m) => ({ default: m.Milestones })));
const TestOverview = lazy(() => import('../TestManagement').then((m) => ({ default: m.TestOverview })));
const Todo = lazy(() => import('../TestManagement').then((m) => ({ default: m.Todo })));
const TestDesignPage = lazy(() => import('../TestDesign').then((m) => ({ default: m.TestDesignPage })));
const Reports = lazy(() => import('../TestReports').then((m) => ({ default: m.Reports })));
const AiQuality = lazy(() => import('../AiQuality').then((m) => ({ default: m.AiQuality })));
const CaseReviewPage = lazy(() => import('../QaPractice').then((m) => ({ default: m.CaseReviewPage })));
const ChartersPage = lazy(() => import('../QaPractice').then((m) => ({ default: m.ChartersPage })));
const TestPlans = lazy(() => import('../QaPractice').then((m) => ({ default: m.TestPlans })));

type Rest = Omit<ProjectPage, 'scope' | 'area' | 'section'>;
const manage = (page: Rest): ProjectPage => ({ ...page, scope: 'project', area: 'tests', section: tr('Test Management') });
const practice = (page: Rest): ProjectPage => ({ ...page, scope: 'project', area: 'tests', section: tr('QA practice') });

export default definePages(
  manage({
    id: 'tests', title: tr('Overview'), command: tr('Test overview'), icon: 'grid', order: 300,
    render: (c) => <TestOverview api={c.api} projectKey={c.projectKey} onOpen={c.open} onOpenRun={c.openRun} onView={c.go} />,
  }),
  manage({
    id: 'todo', title: tr('Todo'), command: tr('Test todo'), icon: 'check', order: 310,
    render: (c) => <Todo api={c.api} projectKey={c.projectKey} onOpen={c.open} onOpenRun={c.openRun} />,
  }),
  manage({
    id: 'milestones', title: tr('Milestones'), icon: 'readiness', order: 320,
    render: (c) => <Milestones api={c.api} projectKey={c.projectKey} onOpen={c.open} onOpenRun={c.openRun} />,
  }),
  manage({
    id: 'runs', title: tr('Test runs & results'), icon: 'runs', order: 330,
    render: (c) => <Runs key={c.runRef} api={c.api} projectKey={c.projectKey} onOpen={c.open} initialRun={c.runRef} canAdd={can(c.project, 'manage_runs')} />,
  }),
  manage({
    id: 'cases', title: tr('Test cases'), icon: 'folder', order: 340,
    render: (c) => <TestCases key={`${c.projectKey} ${c.params.case ?? ''}`} api={c.api} projectKey={c.projectKey} start={c.params.case} onMap={(folder) => c.go('featuremap', { folder })} onOpen={c.open} canAdd={can(c.project, 'manage_tests')} canApprove={can(c.project, 'approve_tests')} me={c.me.account.email} />,
  }),
  manage({
    id: 'sharedsteps', title: tr('Shared steps'), icon: 'link', order: 345,
    render: (c) => <SharedStepsPage api={c.api} projectKey={c.projectKey} canManage={can(c.project, 'manage_tests')} onOpenCases={() => c.go('cases')} />,
  }),
  manage({
    id: 'generate', title: tr('Generate from requirements'), command: tr('Generate test cases from requirements'), icon: 'sparkle', order: 350,
    render: (c) => <TestDesignPage key={`${c.projectKey} ${c.params.item ?? ''}`} api={c.api} projectKey={c.projectKey} start={c.params.item} onMap={(item) => c.go('storymap', { item })} onOpen={c.open} canGenerate={can(c.project, 'manage_tests')} />,
  }),
  manage({
    id: 'reports', title: tr('Reports'), command: tr('Test reports'), icon: 'trend', order: 360,
    render: (c) => <Reports api={c.api} projectKey={c.projectKey} onOpen={c.open} onOpenRun={c.openRun} />,
  }),
  manage({
    id: 'aiquality', title: tr('AI quality'), command: tr('AI quality: agent evaluations and gate'), icon: 'shield', order: 370, feature: 'ai-quality',
    render: (c) => (
      <AiQuality
        api={c.api} projectKey={c.projectKey} canImport={can(c.project, 'manage_runs')} canApprove={can(c.project, 'approve_tests')}
        canAdminister={can(c.project, 'administer')} onOpen={c.open}
      />
    ),
  }),
  practice({
    id: 'plans', title: tr('Test plans & sign-off'), icon: 'shield', order: 400,
    render: (c) => <TestPlans api={c.api} projectKey={c.projectKey} onOpen={c.open} />,
  }),
  practice({
    id: 'review', title: tr('Case review'), icon: 'warn', order: 410,
    render: (c) => <CaseReviewPage api={c.api} projectKey={c.projectKey} onOpen={c.open} />,
  }),
  practice({
    id: 'charters', title: tr('Exploratory sessions'), icon: 'search', order: 420,
    render: (c) => <ChartersPage api={c.api} projectKey={c.projectKey} onOpen={c.open} />,
  }),
);
