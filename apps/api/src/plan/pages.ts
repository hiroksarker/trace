import type { DocKind } from './pmbok.js';

/**
 * The project's plan pages, written from its own data so nobody starts from an empty page. Live blocks keep the
 * parts that change current. Anything only a person knows is left as a question. No money and nothing from the
 * stakeholder register: everyone who can open the project can read Docs. No database.
 */

export interface PageFacts {
  key: string;
  name: string;
  today: string;
  goal: { statement: string; measure: string } | null;
  epics: { ref: string; title: string }[];
  releases: { name: string; date: string | null; released: boolean }[];
  roles: { role: string; people: number }[];
  risks: { label: string; title: string; score: number | null; response: string }[];
  changes: { waiting: number; approved: number; rejected: number };
  lessons: { type: string; title: string; recommendation: string }[];
  progress: { done: number; total: number; points: number; pointsDone: number };
  quality: { cases: number; criteria: number; criteriaTested: number; openBugs: number; criticalBugs: number };
}

export const PAGE_INFO: Record<DocKind, { title: string; emoji: string; about: string }> = {
  charter: { title: 'Project charter', emoji: '📜', about: 'Why the project exists, what success is and who is in charge.' },
  management_plan: { title: 'Project management plan', emoji: '🧭', about: 'How scope, dates, money, people and risks are run.' },
  scope_statement: { title: 'Scope statement', emoji: '📐', about: 'What is in, what is out and when it counts as delivered.' },
  quality_plan: { title: 'Quality plan', emoji: '✅', about: 'The quality you promise and how it is tested.' },
  communications_plan: { title: 'Communications plan', emoji: '📣', about: 'Who hears what, how often and where.' },
  status_report: { title: 'Status report', emoji: '📊', about: 'Where the project is today, against the plan.' },
  closing_report: { title: 'Closing report', emoji: '🏁', about: 'What was delivered, what was learned and what is left.' },
};

/** Text from a ticket or register, safe inside a table cell. */
const cell = (s: string) => s.replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim();
const table = (head: string[], rows: string[][], empty: string[]) =>
  [`| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`, ...(rows.length ? rows : [empty]).map((r) => `| ${r.map(cell).join(' | ')} |`)].join('\n');
const tql = (query: string) => `\`\`\`tql\n${query}\n\`\`\``;
const percent = (part: number, all: number) => (all ? `${Math.round((part / all) * 100)}%` : 'none yet');

const goal = (f: PageFacts) => (f.goal ? `${f.goal.statement}${f.goal.measure ? `\n\n**Reached when:** ${f.goal.measure}` : ''}` : '_What should be different when this is done? Set it as the Product Goal in the Backlog too._');
const epics = (f: PageFacts) => (f.epics.length ? f.epics.map((e) => `- ${e.ref} ${cell(e.title)}`).join('\n') : '- _No epics yet_');
const milestones = (f: PageFacts) => table(['Release', 'Date', 'State'], f.releases.map((r) => [r.name, r.date ?? 'No date', r.released ? 'Released' : 'Planned']), ['_No releases yet_', '', '']);
const risks = (f: PageFacts) => table(['Risk', 'Score', 'Response'], f.risks.map((r) => [`${r.label} ${r.title}`, r.score === null ? 'Not scored' : `${r.score} of 25`, r.response || '_None yet_']), ['_No open risks_', '', '']);
const roles = (f: PageFacts) => table(['Role', 'People'], f.roles.map((r) => [r.role, String(r.people)]), ['_Nobody added yet_', '']);

const BODY: Record<DocKind, (f: PageFacts) => string> = {
  charter: (f) => `> [!INFO]
> **Project:** ${cell(f.name)} (${f.key}) · **Status:** Draft · **Written:** ${f.today}

## Why we are doing this
_What problem does it solve, for whom, and what happens if we don't?_

## Goal
${goal(f)}

## What it delivers
${epics(f)}

## Main dates
${milestones(f)}

## Biggest risks
${risks(f)}

## Who decides
| Role | Who | Decides |
| --- | --- | --- |
| Sponsor |  | Money and whether the project goes on |
| Project manager |  | The plan, and changes inside it |
| Product owner |  | What is built first |

## Approval
- [ ] The sponsor agrees to the goal, dates and budget
`,
  management_plan: (f) => `> [!INFO]
> How ${cell(f.name)} is run. Change it when the way you work changes, and save a new version.

## Way of working
_Sprints, a steady flow or fixed phases? Which parts of the guide don't you need, and why? Project plan keeps those choices._

## Scope
- Work is written as epics, stories and tasks. A story has acceptance criteria before it is planned.
- New scope after the baseline goes through a change request in Registers.

## Schedule
- Releases carry the promised dates. The Roadmap shows epics against them.
- _Who may move a date?_

${milestones(f)}

## Money
- Planned and actual costs are in Budget. Only people who manage the plan can see them.
- _From what amount does a cost need approval?_

## Quality
- Every acceptance criterion has a test, and a release needs a readiness score of 80 with no critical bug open.

## People
${roles(f)}

## Stakeholders and updates
- The stakeholder register says who needs what. The communications plan says who hears it and when.

## Risk
- Risks are scored 1 to 5 for probability and impact. 15 or more out of 25 is high and needs a response and an owner.
- _Who may accept a high risk?_

## Suppliers
- Suppliers and contracts are in Registers.

## Changes
- Anyone who can edit work may raise a change request. Someone who manages the plan approves or rejects it, with a reason.
`,
  scope_statement: (f) => `## Goal
${goal(f)}

## In scope
${epics(f)}

## Out of scope
- _What will people assume is included, but isn't?_

## Counts as delivered when
- Every story's acceptance criteria are met and tested
- The release is approved

## Limits and assumptions
_See the assumptions register. Which ones would change the scope if they were wrong?_

## Stories without a test
Always current:

${tql(`project = ${f.key} AND type = story AND coverage IN (none, partial) AND status != done`)}
`,
  quality_plan: (f) => `## What good means here
_Three or four things that must be true for users, such as "paying takes under a minute"._

## How we check it
| What | How | When |
| --- | --- | --- |
| Acceptance criteria | Test cases linked to each criterion | Before a story is done |
| Regression | Automated tests in CI | On every change |
| Risky areas | Exploratory sessions | Before a release |
| Release | Readiness score and QA sign-off | Before it goes out |

## Where we are
- ${f.quality.cases} test cases
- ${percent(f.quality.criteriaTested, f.quality.criteria)} of acceptance criteria have a test (${f.quality.criteriaTested} of ${f.quality.criteria})
- ${f.quality.openBugs} open bugs, ${f.quality.criticalBugs} of them critical

## Ready to release when
- [ ] Every criterion in the release has a test that passed
- [ ] No critical bug is open
- [ ] QA has signed off the milestone

## Open bugs
${tql(`project = ${f.key} AND type = bug AND status != done ORDER BY priority DESC`)}
`,
  communications_plan: () => `## Who hears what
| Who | What they need | How often | Where | From |
| --- | --- | --- | --- | --- |
| Sponsor | Goal, dates, money, high risks | Every two weeks | Status report |  |
| Team | Sprint goal, blockers | Daily | Board and tickets |  |
| Users and support | What changes for them | Each release | Release notes |  |

## Rules
- Decisions about a ticket are written on the ticket.
- Bad news goes out the day we know it.

## Escalation
_Who is told when a high risk happens or a date will be missed, and how fast?_
`,
  status_report: (f) => `> [!INFO]
> **${cell(f.name)}** on ${f.today}. The lists below stay current; the numbers are from that day.

## In one sentence
_On track, at risk or late, and why?_

## Progress
- ${f.progress.done} of ${f.progress.total} work items done (${percent(f.progress.done, f.progress.total)})
- ${f.progress.pointsDone} of ${f.progress.points} points done (${percent(f.progress.pointsDone, f.progress.points)})
- ${percent(f.quality.criteriaTested, f.quality.criteria)} of acceptance criteria have a test
- ${f.quality.openBugs} open bugs, ${f.quality.criticalBugs} of them critical

## Dates
${milestones(f)}

## Top risks
${risks(f)}

## Changes
${f.changes.waiting} waiting for an answer, ${f.changes.approved} approved, ${f.changes.rejected} rejected.

## Overdue work
${tql(`project = ${f.key} AND due <= -1d AND status != done`)}

## Needed from you
- _Decisions or help you are asking for_
`,
  closing_report: (f) => `## Did we reach the goal?
${goal(f)}

_Yes, partly or no, and how you know._

## What was delivered
${epics(f)}

${milestones(f)}

## Numbers at the end
- ${f.progress.done} of ${f.progress.total} work items done
- ${percent(f.quality.criteriaTested, f.quality.criteria)} of acceptance criteria tested
- ${f.quality.openBugs} bugs still open

## Left open
${tql(`project = ${f.key} AND status != done ORDER BY priority DESC`)}

## What we learned
${table(['Lesson', 'Next time'], f.lessons.map((l) => [l.title, l.recommendation || '']), ['_Add lessons in Registers_', ''])}

## Handover
- [ ] Someone owns the product from here
- [ ] Contracts are finished
- [ ] The sponsor has accepted the result
`,
};

/** A plan page's Markdown, filled in from the project. */
export const planPage = (kind: DocKind, f: PageFacts): string => BODY[kind](f);
