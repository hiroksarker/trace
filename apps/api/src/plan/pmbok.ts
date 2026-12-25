/**
 * The PMBOK Guide's eighth edition as Trace reads it: seven performance domains and forty processes, each with
 * what counts as doing it here. Process and domain names are the guide's; every explanation is Trace's own.
 * PMI does not endorse Trace. No database and no model: `assess` turns counted facts into a state and a next step.
 */

export const DOMAINS = [
  { id: 'governance', name: 'Governance', about: 'Start it, steer it, keep quality up, decide changes and close it.' },
  { id: 'scope', name: 'Scope', about: 'What is in, what is out, and proof that it was delivered.' },
  { id: 'schedule', name: 'Schedule', about: 'When things happen, and whether they still will.' },
  { id: 'finance', name: 'Finance', about: 'What it should cost, what it has cost and what it will.' },
  { id: 'stakeholders', name: 'Stakeholders', about: 'Who cares, what they need to hear and how it is going with them.' },
  { id: 'resources', name: 'Resources', about: 'Who does the work, and whether they have too much of it.' },
  { id: 'risk', name: 'Risk', about: 'What could happen, and what you will do about it.' },
] as const;
export type DomainId = (typeof DOMAINS)[number]['id'];

export const FOCUS_AREAS = ['Initiating', 'Planning', 'Executing', 'Monitoring and Controlling', 'Closing'] as const;
export type FocusArea = (typeof FOCUS_AREAS)[number];

/** Where in Trace a process is carried out. */
export type Area = 'work' | 'docs' | 'tests';

export const DOC_KINDS = ['charter', 'management_plan', 'scope_statement', 'quality_plan', 'communications_plan', 'status_report', 'closing_report'] as const;
export type DocKind = (typeof DOC_KINDS)[number];

/** Everything the rules look at, counted from the project's own data. */
export interface Facts {
  goal: boolean;
  epics: number;
  epicsDated: number;
  stories: number;
  storiesWithCriteria: number;
  items: number;
  nested: number;
  sized: number;
  assigned: number;
  done: number;
  criteria: number;
  criteriaTested: number;
  worklogs: number;
  people: number;
  overloaded: number;
  wipLimit: boolean;
  releases: number;
  releasesDated: number;
  releasesReleased: number;
  releasesLate: number;
  approvals: number;
  signoffs: number;
  sprints: number;
  sprintsRunning: number;
  sprintsReviewed: number;
  retros: number;
  cases: number;
  runs: number;
  recentRuns: number;
  pages: number;
  comments: number;
  docs: Partial<Record<DocKind, string>>;
  risks: { total: number; open: number; analysed: number; planned: number; worked: number; overdue: number; reviewed: number };
  changes: { total: number; waiting: number };
  stakeholders: { total: number; planned: number; owned: number; gap: number; overdue: number };
  suppliers: number;
  lessons: { total: number; applied: number };
  decisions: number;
  budget: { set: boolean; rate: boolean; planned: number; actual: number };
  baselines: number;
}

/** One thing to have: whether it is there, how to say so, and what to do when it isn't. */
type Part = [ok: boolean, have: string, next: string];

export interface Process {
  id: string;
  name: string;
  domain: DomainId;
  focus: FocusArea;
  area: Area;
  about: string;
  /** The page of the app where it is done. */
  view: 'plan' | 'registers' | 'budget' | 'backlog' | 'board' | 'roadmap' | 'release' | 'summary' | 'flow' | 'docs' | 'runs' | 'cases' | 'plans' | 'reports';
  /** With `view: 'registers'`, the register to open. */
  register?: string;
  /** The page that serves it, which can be made from the project's data. */
  doc?: DocKind;
  parts: (f: Facts) => Part[];
}

const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const of = (part: number, all: number, what: string) => `${part} of ${all} ${what}`;
/** Most of them: four in five, and at least one. */
const most = (part: number, all: number) => all > 0 && part / all >= 0.8;
const page = (f: Facts, kind: DocKind, name: string): Part => [!!f.docs[kind], `Page: ${f.docs[kind]}`, `Write the ${name.toLowerCase()}`];
const planPage = (f: Facts) => page(f, 'management_plan', 'Management plan');

export const PROCESSES: Process[] = [
  // ---- governance ----
  {
    id: 'initiate', name: 'Initiate Project or Phase', domain: 'governance', focus: 'Initiating', area: 'docs', view: 'docs', doc: 'charter',
    about: 'Say why the project exists, what success is and who is in charge.',
    parts: (f) => [page(f, 'charter', 'Charter'), [f.goal, 'A Product Goal is set', 'Set the Product Goal in the Backlog']],
  },
  {
    id: 'align_plans', name: 'Integrate and Align Project Plans', domain: 'governance', focus: 'Planning', area: 'docs', view: 'docs', doc: 'management_plan',
    about: 'One plan that the scope, dates, money and risks all agree with.',
    parts: (f) => [planPage(f), [f.baselines > 0, n(f.baselines, 'baseline'), 'Save a baseline once the plan is agreed']],
  },
  {
    id: 'sourcing', name: 'Plan Sourcing Strategy', domain: 'governance', focus: 'Planning', area: 'work', view: 'registers', register: 'supplier',
    about: 'What you will buy rather than build, and from whom.',
    parts: (f) => [[f.suppliers > 0, n(f.suppliers, 'supplier'), 'List suppliers, or mark this as not needed']],
  },
  {
    id: 'execute', name: 'Manage Project Execution', domain: 'governance', focus: 'Executing', area: 'work', view: 'board',
    about: 'Do the planned work and keep it moving.',
    parts: (f) => [
      [f.done > 0, of(f.done, f.items, 'work items done'), 'Move work through the board'],
      [f.sprintsRunning > 0 || f.sprints === 0 && f.done > 0, f.sprintsRunning ? 'A sprint is running' : 'Work flows without sprints', 'Start a sprint'],
    ],
  },
  {
    id: 'quality', name: 'Manage Quality Assurance', domain: 'governance', focus: 'Executing', area: 'tests', view: 'runs', doc: 'quality_plan',
    about: 'Agree how quality is checked, then check it.',
    parts: (f) => [
      page(f, 'quality_plan', 'Quality plan'),
      [f.cases > 0, n(f.cases, 'test case'), 'Write test cases'],
      [f.recentRuns > 0, `${n(f.recentRuns, 'test run')} in the last 30 days`, 'Run the tests'],
    ],
  },
  {
    id: 'knowledge', name: 'Manage Project Knowledge', domain: 'governance', focus: 'Executing', area: 'docs', view: 'registers', register: 'lesson',
    about: 'Write down what you learn while you can still use it.',
    parts: (f) => [
      [f.lessons.total > 0 || f.retros > 0, [f.lessons.total && n(f.lessons.total, 'lesson'), f.retros && n(f.retros, 'retrospective')].filter(Boolean).join(', '), 'Add a lesson, or hold a retrospective'],
      [f.pages > 0, n(f.pages, 'page') + ' in the Wiki', 'Keep what the team knows in the Wiki'],
    ],
  },
  {
    id: 'performance', name: 'Monitor and Control Project Performance', domain: 'governance', focus: 'Monitoring and Controlling', area: 'docs', view: 'summary', doc: 'status_report',
    about: 'Compare where you are with the plan, and say so.',
    parts: (f) => [page(f, 'status_report', 'Status report'), [f.baselines > 0, 'A baseline to compare with', 'Save a baseline to compare with']],
  },
  {
    id: 'changes', name: 'Assess and Implement Changes', domain: 'governance', focus: 'Monitoring and Controlling', area: 'work', view: 'registers', register: 'change',
    about: 'Weigh each change before agreeing to it, and keep the answer.',
    parts: (f) => [
      [f.changes.total > 0, n(f.changes.total, 'change request'), 'Raise a change request when the plan has to change'],
      [f.changes.total > 0 && f.changes.waiting === 0, 'Every request has an answer', f.changes.waiting ? `Decide ${n(f.changes.waiting, 'waiting request')}` : 'Decide each request'],
    ],
  },
  {
    id: 'close', name: 'Close Project or Phase', domain: 'governance', focus: 'Closing', area: 'docs', view: 'release', doc: 'closing_report',
    about: 'Hand it over, write down how it went and stop.',
    parts: (f) => [
      [f.releasesReleased > 0, n(f.releasesReleased, 'release') + ' out', 'Release the finished work'],
      page(f, 'closing_report', 'Closing report'),
    ],
  },
  // ---- scope ----
  {
    id: 'plan_scope', name: 'Plan Scope Management', domain: 'scope', focus: 'Planning', area: 'docs', view: 'docs', doc: 'management_plan',
    about: 'Agree how scope is written, approved and changed.', parts: (f) => [planPage(f)],
  },
  {
    id: 'requirements', name: 'Elicit and Analyze Requirements', domain: 'scope', focus: 'Planning', area: 'work', view: 'backlog',
    about: 'Find out what people need and how you will know it works.',
    parts: (f) => [
      [f.stories > 0, n(f.stories, 'story', 'stories'), 'Write stories in the Backlog'],
      [most(f.storiesWithCriteria, f.stories), of(f.storiesWithCriteria, f.stories, 'stories have acceptance criteria'), `Add acceptance criteria to ${n(f.stories - f.storiesWithCriteria, 'story', 'stories')}`],
    ],
  },
  {
    id: 'define_scope', name: 'Define Scope', domain: 'scope', focus: 'Planning', area: 'docs', view: 'docs', doc: 'scope_statement',
    about: 'Write what is in and, just as clearly, what is out.', parts: (f) => [page(f, 'scope_statement', 'Scope statement')],
  },
  {
    id: 'structure', name: 'Develop Scope Structure', domain: 'scope', focus: 'Planning', area: 'work', view: 'roadmap',
    about: 'Break the scope into epics, stories and subtasks small enough to finish.',
    parts: (f) => [
      [f.epics > 0, n(f.epics, 'epic'), 'Add epics on the Roadmap'],
      [most(f.nested, f.items - f.epics), of(f.nested, Math.max(0, f.items - f.epics), 'items sit under a parent'), 'Put the loose items under an epic'],
    ],
  },
  {
    id: 'control_scope', name: 'Monitor and Control Scope', domain: 'scope', focus: 'Monitoring and Controlling', area: 'work', view: 'plan',
    about: 'Notice when work is added or dropped after the plan was agreed.',
    parts: (f) => [[f.baselines > 0, 'Scope is compared with the baseline', 'Save a baseline, and Trace shows what was added since']],
  },
  {
    id: 'validate_scope', name: 'Validate Scope', domain: 'scope', focus: 'Monitoring and Controlling', area: 'tests', view: 'reports',
    about: 'Show that what was delivered is what was asked for, and have it accepted.',
    parts: (f) => [
      [most(f.criteriaTested, f.criteria), of(f.criteriaTested, f.criteria, 'criteria have a test'), f.criteria ? `Write tests for ${n(f.criteria - f.criteriaTested, 'criterion', 'criteria')}` : 'Write acceptance criteria, then test them'],
      [f.signoffs + f.approvals > 0, [f.signoffs && n(f.signoffs, 'QA sign-off'), f.approvals && n(f.approvals, 'release approval')].filter(Boolean).join(', '), 'Get a release approved or signed off'],
    ],
  },
  // ---- schedule ----
  {
    id: 'plan_schedule', name: 'Plan Schedule Management', domain: 'schedule', focus: 'Planning', area: 'docs', view: 'docs', doc: 'management_plan',
    about: 'Agree how dates are set, tracked and moved.', parts: (f) => [planPage(f)],
  },
  {
    id: 'schedule', name: 'Develop Schedule', domain: 'schedule', focus: 'Planning', area: 'work', view: 'roadmap',
    about: 'Put the work in order and on the calendar.',
    parts: (f) => [
      [f.releasesDated > 0, of(f.releasesDated, f.releases, 'releases have a date'), 'Give a release a date'],
      [f.epics > 0 && most(f.epicsDated, f.epics), of(f.epicsDated, f.epics, 'open epics have dates'), 'Put the epics on the Roadmap'],
    ],
  },
  {
    id: 'control_schedule', name: 'Monitor and Control Schedule', domain: 'schedule', focus: 'Monitoring and Controlling', area: 'work', view: 'roadmap',
    about: 'See a slip early and decide what gives.',
    parts: (f) => [
      [f.releasesDated > 0 && f.releasesLate === 0, 'No release is past its date', f.releasesLate ? `${n(f.releasesLate, 'release is', 'releases are')} past the date: move the date or the scope` : 'Give a release a date to hold it to'],
      [f.baselines > 0, 'Dates are compared with the baseline', 'Save a baseline to see dates move'],
    ],
  },
  // ---- finance ----
  {
    id: 'plan_finance', name: 'Plan Financial Management', domain: 'finance', focus: 'Planning', area: 'work', view: 'budget',
    about: 'Agree the currency, what an hour costs and what is set aside.',
    parts: (f) => [[f.budget.set, 'Budget settings are saved', 'Set the currency, dates and hourly rate in Budget']],
  },
  {
    id: 'estimate_costs', name: 'Estimate Costs', domain: 'finance', focus: 'Planning', area: 'work', view: 'budget',
    about: 'Work out what each part should cost.',
    parts: (f) => [[f.budget.planned > 0, n(f.budget.planned, 'planned cost'), 'Add planned costs in Budget']],
  },
  {
    id: 'budget', name: 'Develop Budget', domain: 'finance', focus: 'Planning', area: 'work', view: 'budget',
    about: 'Add the estimates up into a budget people agreed to.',
    parts: (f) => [
      [f.budget.planned > 0, 'The planned costs add up to a budget', 'Add planned costs in Budget'],
      [f.budget.planned > 0 && f.baselines > 0, 'The budget is in a baseline', 'Save a baseline once the budget is agreed'],
    ],
  },
  {
    id: 'control_finance', name: 'Monitor and Control Finances', domain: 'finance', focus: 'Monitoring and Controlling', area: 'work', view: 'budget',
    about: 'Compare what was spent with what was earned.',
    parts: (f) => [
      [f.budget.actual > 0 || (f.budget.rate && f.worklogs > 0), 'Spending is recorded', 'Record costs, or set a rate and log work on tickets'],
      [f.budget.planned > 0, 'There is a budget to compare with', 'Add planned costs in Budget'],
    ],
  },
  // ---- stakeholders ----
  {
    id: 'identify_stakeholders', name: 'Identify Stakeholders', domain: 'stakeholders', focus: 'Initiating', area: 'work', view: 'registers', register: 'stakeholder',
    about: 'List who can help, block or is touched by the project.',
    parts: (f) => [[f.stakeholders.total > 0, n(f.stakeholders.total, 'stakeholder'), 'Add the first stakeholders']],
  },
  {
    id: 'plan_engagement', name: 'Plan Stakeholder Engagement', domain: 'stakeholders', focus: 'Planning', area: 'work', view: 'registers', register: 'stakeholder',
    about: 'Decide how much support you need from each, and how to get it.',
    parts: (f) => [[most(f.stakeholders.planned, f.stakeholders.total), of(f.stakeholders.planned, f.stakeholders.total, 'stakeholders have an approach'), 'Write an approach for each stakeholder']],
  },
  {
    id: 'plan_communications', name: 'Plan Communications Management', domain: 'stakeholders', focus: 'Planning', area: 'docs', view: 'docs', doc: 'communications_plan',
    about: 'Who hears what, how often and where.', parts: (f) => [page(f, 'communications_plan', 'Communications plan')],
  },
  {
    id: 'manage_engagement', name: 'Manage Stakeholder Engagement', domain: 'stakeholders', focus: 'Executing', area: 'work', view: 'registers', register: 'stakeholder',
    about: 'Talk to them, and act on what they say.',
    parts: (f) => [
      [most(f.stakeholders.owned, f.stakeholders.total), of(f.stakeholders.owned, f.stakeholders.total, 'stakeholders have someone looking after them'), 'Give each stakeholder an owner'],
      [f.sprintsReviewed > 0, n(f.sprintsReviewed, 'sprint review') + ' held', 'Hold a sprint review with them'],
    ],
  },
  {
    id: 'manage_communications', name: 'Manage Communications', domain: 'stakeholders', focus: 'Executing', area: 'docs', view: 'docs', doc: 'status_report',
    about: 'Send the updates you promised, where people can find them again.',
    parts: (f) => [page(f, 'status_report', 'Status report'), [f.comments > 0, 'Work is discussed on its tickets', 'Discuss work on the ticket, not in private messages']],
  },
  {
    id: 'monitor_engagement', name: 'Monitor Stakeholder Engagement', domain: 'stakeholders', focus: 'Monitoring and Controlling', area: 'work', view: 'registers', register: 'stakeholder',
    about: 'Check whether support is where you need it.',
    parts: (f) => [[f.stakeholders.total > 0 && f.stakeholders.gap === 0, 'Everyone is as supportive as you need', f.stakeholders.gap ? `${n(f.stakeholders.gap, 'stakeholder is', 'stakeholders are')} less supportive than you need` : 'Set where each stakeholder is and where you need them']],
  },
  {
    id: 'monitor_communications', name: 'Monitor Communications', domain: 'stakeholders', focus: 'Monitoring and Controlling', area: 'work', view: 'registers', register: 'stakeholder',
    about: 'Check that the updates arrive and still help.',
    parts: (f) => [[f.stakeholders.total > 0 && f.stakeholders.overdue === 0, 'No check-in is overdue', f.stakeholders.overdue ? `${n(f.stakeholders.overdue, 'check-in is', 'check-ins are')} overdue` : 'Set a review date for each stakeholder']],
  },
  // ---- resources ----
  {
    id: 'plan_resources', name: 'Plan Resource Management', domain: 'resources', focus: 'Planning', area: 'docs', view: 'docs', doc: 'management_plan',
    about: 'Agree the roles the project needs and how people join and leave.', parts: (f) => [planPage(f)],
  },
  {
    id: 'estimate_resources', name: 'Estimate Resources', domain: 'resources', focus: 'Planning', area: 'work', view: 'backlog',
    about: 'Size the work, so you know how many people it takes.',
    parts: (f) => [[most(f.sized, f.items - f.epics), of(f.sized, Math.max(0, f.items - f.epics), 'items have points or an estimate'), 'Size the items in the Backlog']],
  },
  {
    id: 'acquire_resources', name: 'Acquire Resources', domain: 'resources', focus: 'Executing', area: 'work', view: 'backlog',
    about: 'Get the people in, and give them the work.',
    parts: (f) => [
      [f.people > 1, `${f.people} people have a role in the project`, 'Add people under Project settings > People'],
      [f.assigned > 0, n(f.assigned, 'open item') + ' assigned', 'Assign the work'],
    ],
  },
  {
    id: 'lead_team', name: 'Lead the Team', domain: 'resources', focus: 'Executing', area: 'work', view: 'backlog',
    about: 'Help the team work well together and get better at it.',
    parts: (f) => [[f.retros > 0, n(f.retros, 'retrospective'), 'Hold a retrospective after the sprint']],
  },
  {
    id: 'control_resources', name: 'Monitor and Control Resourcing', domain: 'resources', focus: 'Monitoring and Controlling', area: 'work', view: 'flow',
    about: 'Spot who has too much before they do.',
    parts: (f) => [
      [f.wipLimit, 'A limit on work in progress is set', 'Set a work limit per person in Project settings'],
      [f.wipLimit && f.overloaded === 0, 'Nobody is over it', f.overloaded ? `${n(f.overloaded, 'person is', 'people are')} over the limit` : 'Set a limit first'],
    ],
  },
  // ---- risk ----
  {
    id: 'plan_risk', name: 'Plan Risk Management', domain: 'risk', focus: 'Planning', area: 'docs', view: 'docs', doc: 'management_plan',
    about: 'Agree how risks are scored and who may accept one.', parts: (f) => [planPage(f)],
  },
  {
    id: 'identify_risks', name: 'Identify Risks', domain: 'risk', focus: 'Planning', area: 'work', view: 'registers', register: 'risk',
    about: 'List what could go wrong, or unexpectedly right.',
    parts: (f) => [[f.risks.total > 0, n(f.risks.total, 'risk'), 'Add the first risks']],
  },
  {
    id: 'analyse_risks', name: 'Perform Risk Analysis', domain: 'risk', focus: 'Planning', area: 'work', view: 'registers', register: 'risk',
    about: 'Score how likely each is and how much it would matter.',
    parts: (f) => [[most(f.risks.analysed, f.risks.total), of(f.risks.analysed, f.risks.total, 'risks are scored'), 'Score probability and impact']],
  },
  {
    id: 'plan_responses', name: 'Plan Risk Responses', domain: 'risk', focus: 'Planning', area: 'work', view: 'registers', register: 'risk',
    about: 'Choose what to do about each one, and who does it.',
    parts: (f) => [[f.risks.total > 0 && most(f.risks.planned, f.risks.open || 1) || f.risks.total > 0 && f.risks.open === 0, f.risks.open ? of(f.risks.planned, f.risks.open, 'open risks have a response and an owner') : 'No risk is open', 'Give each open risk a response and an owner']],
  },
  {
    id: 'implement_responses', name: 'Implement Risk Responses', domain: 'risk', focus: 'Executing', area: 'tests', view: 'registers', register: 'risk',
    about: 'Turn the response into work, and test that it holds.',
    parts: (f) => [[f.risks.worked > 0, `${n(f.risks.worked, 'risk')} linked to work`, 'Create the work for a risk, and test it']],
  },
  {
    id: 'monitor_risks', name: 'Monitor Risks', domain: 'risk', focus: 'Monitoring and Controlling', area: 'work', view: 'registers', register: 'risk',
    about: 'Look again on a set day, and close what has passed.',
    parts: (f) => [[
      f.risks.total > 0 && f.risks.overdue === 0 && (f.risks.open === 0 || most(f.risks.reviewed, f.risks.open)),
      'Every open risk has a review date ahead',
      f.risks.overdue ? `${n(f.risks.overdue, 'risk review is', 'risk reviews are')} overdue` : 'Set a review date on each open risk',
    ]],
  },
];

export const processById = (id: string) => PROCESSES.find((p) => p.id === id);

export type ProcessState = 'done' | 'partly' | 'missing' | 'not_needed' | 'elsewhere';

export interface Tailoring { process: string; choice: 'not_needed' | 'elsewhere'; reason: string; set_by: string; set_at: string }

export interface Assessed extends Omit<Process, 'parts'> {
  state: ProcessState;
  /** What Trace found. */
  have: string[];
  /** What to do next, in order. */
  next: string[];
  tailoring: { reason: string; by: string; at: string } | null;
}

/** Each process with its state. A tailoring choice wins over what Trace counts. */
export function assess(f: Facts, tailoring: Tailoring[] = []): Assessed[] {
  return PROCESSES.map(({ parts, ...p }) => {
    const checked = parts(f);
    const have = checked.filter(([ok]) => ok).map(([, text]) => text);
    const next = [...new Set(checked.filter(([ok]) => !ok).map(([, , text]) => text))];
    const t = tailoring.find((x) => x.process === p.id);
    const state: ProcessState = t ? t.choice : !next.length ? 'done' : have.length ? 'partly' : 'missing';
    return { ...p, state, have, next: t ? [] : next, tailoring: t ? { reason: t.reason, by: t.set_by, at: t.set_at } : null };
  });
}

export interface Tally { done: number; partly: number; missing: number; leftOut: number; total: number; percent: number }

/** Counts for a set of processes. A half-done one counts half, and one that was left out doesn't count at all. */
export function tally(list: { state: ProcessState }[]): Tally {
  const count = (s: ProcessState) => list.filter((p) => p.state === s).length;
  const done = count('done') + count('elsewhere');
  const leftOut = count('not_needed');
  const applies = list.length - leftOut;
  return {
    done, partly: count('partly'), missing: count('missing'), leftOut, total: list.length,
    percent: applies ? Math.round(((done + count('partly') / 2) / applies) * 100) : 100,
  };
}
