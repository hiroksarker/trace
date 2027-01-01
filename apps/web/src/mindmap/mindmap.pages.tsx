import { lazy } from 'react';
import { can } from '../api';
import { definePages, type ProjectPage } from '../engine/define';
import { tr } from '../i18n';

const FeatureMap = lazy(() => import('./Maps').then((m) => ({ default: m.FeatureMap })));
const StoryMap = lazy(() => import('./StoryMap').then((m) => ({ default: m.StoryMap })));
const AutomationMap = lazy(() => import('./Maps').then((m) => ({ default: m.AutomationMap })));

const map = (page: Omit<ProjectPage, 'scope' | 'area' | 'section'>): ProjectPage => ({ ...page, scope: 'project', area: 'tests', section: tr('Mind maps') });

export default definePages(
  map({
    id: 'featuremap', title: tr('Feature map'), command: tr('Mind map of test cases by feature'), icon: 'subtask', order: 372,
    render: (c) => (
      <FeatureMap key={c.projectKey} api={c.api} project={c.project} folder={c.params.folder ?? ''}
        onFolder={(folder) => c.go('featuremap', { folder })} onCase={(ref) => c.go('cases', { case: ref })} />
    ),
  }),
  map({
    id: 'storymap', title: tr('Story map'), command: tr('Mind map of a story and its tests'), icon: 'doc', order: 373,
    render: (c) => (
      <StoryMap key={c.projectKey} api={c.api} projectKey={c.projectKey} refresh={c.refresh}
        items={(c.params.item ?? '').split(',').filter((r) => r.startsWith(`${c.projectKey}-`))}
        onItems={(items) => c.go('storymap', { item: items.join(',') })} onCase={(ref) => c.go('cases', { case: ref })}
        onDraft={(item) => c.go('generate', { item })}
        onTicket={c.open} canGenerate={can(c.project, 'manage_tests')} />
    ),
  }),
  map({
    id: 'runmap', title: tr('Automation map'), command: tr('Mind map of an automated run'), icon: 'bolt', order: 374,
    render: (c) => (
      <AutomationMap key={c.projectKey} api={c.api} projectKey={c.projectKey} run={c.params.run ?? ''} onRun={(run) => c.go('runmap', { run })}
        onOpenRun={c.openRun} onAutomation={() => c.go('autotests')} />
    ),
  }),
);
