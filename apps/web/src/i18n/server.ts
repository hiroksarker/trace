import { mark } from './index';

/**
 * Names the server sends that Trace came with, listed for translators and shown with `tr(value)`. A name a team made up
 * isn't here and stays as they wrote it.
 */
mark('Backlog'); mark('To do'); mark('In progress'); mark('In review'); mark('Done'); mark('Ready for QA'); mark('Cancelled');
mark('Epic'); mark('Story'); mark('Task'); mark('Bug'); mark('Subtask'); mark('Spike'); mark('Feature');
mark('epic'); mark('story'); mark('task'); mark('bug'); mark('subtask');
mark('urgent'); mark('high'); mark('medium'); mark('low'); mark('none'); mark('critical'); mark('Critical'); mark('Urgent'); mark('High'); mark('Medium'); mark('Low'); mark('None');
mark('owner'); mark('admin'); mark('member'); mark('viewer'); mark('Owner'); mark('Admin');
mark('passed'); mark('failed'); mark('blocked'); mark('retest'); mark('skipped'); mark('untested'); mark('open'); mark('closed'); mark('merged'); mark('draft'); mark('active'); mark('running'); mark('queued'); mark('done');
mark('Open'); mark('Closed'); mark('Active'); mark('Planned'); mark('Released'); mark('Definition of Done'); mark('Release'); mark('Sprint'); mark('Labels'); mark('Summary'); mark('Description'); mark('Priority'); mark('Assignee'); mark('Reporter'); mark('Component'); mark('Parent'); mark('Status');
mark('status'); mark('priority'); mark('assignee'); mark('labels'); mark('title'); mark('description'); mark('sprint'); mark('release'); mark('severity'); mark('type'); mark('parent');
mark('AI quality'); mark('Workspace owner'); mark('No team');
mark('Functional'); mark('Regression'); mark('Smoke'); mark('Security'); mark('Performance'); mark('Usability'); mark('Accessibility'); mark('Compatibility'); mark('Automated'); mark('Exploratory'); mark('Acceptance'); mark('functional'); mark('in progress'); mark('in review'); mark('to do'); mark('todo'); mark('backlog'); mark('story points'); mark('blocker'); mark('major'); mark('minor'); mark('trivial');

mark('Evaluations of your own AI features and the gate they must pass, with what Trace’s AI used.');
mark('Voice typing');
mark('A microphone on text boxes: speak, and Trace writes it down. The voice never leaves the person’s device. Trace downloads about 35 MB from GitHub once for each language.');
mark('Project plan');
mark('The project plan, its registers and the budget.');
mark('Sprint reports');
mark('Each team’s sprint report. Reports are still kept when a sprint closes, so none is missing if you turn this on again.');
mark('Project');
mark('Browse project');
mark('See the project, its work items, tests and reports.');
mark('Work items');
mark('Create work items');
mark('Create epics, stories, tasks, subtasks and bugs.');
mark('Edit work items');
mark('Change fields, assignees, criteria and links, and claim items.');
mark('Transition work items');
mark('Move items from one status to another.');
mark('Manage releases and sprints');
mark('Add releases (milestones) and sprints.');
mark('Manage the project plan');
mark('See and change the budget, decide change requests, save baselines and tailor the plan.');
mark('Tests');
mark('Write test cases');
mark('Create and edit test cases and map them to stories and criteria.');
mark('Approve test cases');
mark('Review test cases and approve or send them back.');
mark('Manage test runs');
mark('Add, assign and close test runs.');
mark('Execute tests');
mark('Record results in a run and file bugs from failures.');
mark('Administer project');
mark('Change access, workflow, issue types, components, boards and imports.');
mark('Administrator');
mark('Runs the project: settings, workflow, access and everything else.');
mark('Member');
mark('Does everything except administer the project and manage its plan.');
mark('Developer');
mark('Builds the work: creates, edits and moves items. Reads tests.');
mark('QA');
mark('Tests the work: writes and approves test cases, runs tests, files bugs and moves items.');
mark('Viewer');
mark('Reads everything, changes nothing.');
mark('Product owner');
mark('Writes and prioritises stories, plans releases, reads tests.');
