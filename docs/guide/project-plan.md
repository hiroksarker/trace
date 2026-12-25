# Project plan, registers and budget

[Guide index](README.md) · Next: [Project settings](project-settings.md)

The [PMBOK Guide](https://www.pmi.org/standards/pmbok) is the Project Management Institute's description of how projects are run
well. Its 8th edition names 40 processes. Trace shows where your project stands on each one, gives a home to the parts that
had none, and can draft what is missing.

> The process names are PMI's. The explanations are Trace's own, written from what PMI publishes, and don't replace the book.
> PMI does not endorse Trace.

![Project plan: each process with its state, what Trace found and what to do next](../images/guide/project-plan.webp)

## See where you stand

1. Open **Project management > Project plan** in the sidebar.
2. Read a row: a tick is done, a half circle is started, an empty circle is to do. Green text is what Trace found. Amber text
   is what to do next.
3. Use **Work**, **Wiki** or **Test Management** to see one kind, or **Only what is left**.
4. Start with **Do next**. A link there opens the right page, or writes it.

You don't tick anything. Add acceptance criteria to your stories and "Elicit and Analyze Requirements" turns green by itself.

**Not needed?** marks a process your project skips, or does outside Trace. You say why. One that isn't needed no longer counts
in the percentage.

## Write the plan pages

**Write** beside a page under **Plan pages** makes it in the [Wiki](docs.md), filled in from your project: the Product Goal, epics,
releases, top risks and test numbers, with tables that stay up to date. There are seven: charter, management plan, scope
statement, quality plan, communications plan, status report and closing report. Edit them like any page.

## Draft with AI

![Nine AI drafts in three columns: work, docs and tests](../images/guide/project-plan-drafts.webp)

1. Choose **Draft with AI** and tick what you want: work, docs, tests or all three.
2. Add anything the model can't know, such as a date that can't move.
3. Read each draft under **See the draft**, then **Accept** or **Dismiss** it.

![Draft with AI: choose work, docs or tests, and add notes](../images/guide/project-plan-ai.webp)

An accepted draft becomes a real risk, ticket, page or test case. Until then it is nothing. If the model couldn't tell
something, it asks, and the questions show above the drafts. It needs the workspace's own [Claude key](ai.md#turn-it-on);
everything else on these pages works without one.

## Registers

![The risk register: a map of open risks, and a list with score, response, owner, work and tests](../images/guide/registers-risks.webp)

**Registers** holds seven lists: risks, change requests, stakeholders, suppliers, decisions, assumptions and lessons.

**A risk** gets two scores from 1 to 5: how likely it is and how much it matters. Multiplied, 15 or more is high and 6 or more
is medium. Click a square on the map to see only its risks.

![A risk: scores, response, owner, review date and the tickets that carry it out](../images/guide/registers-risk.webp)

Open a risk to say what you will do, who owns it and when to look again. Then link the tickets that do it, or type a new task and
press **Create task**. The list shows how that work is going and whether its tests pass, so you can see that the response holds.

**A change request** waits for a yes or no. Someone who manages the plan writes why and chooses **Approve** or **Reject**. The
answer can't be edited later, and an approved cost joins the budget.

![A change request with its days, cost, effect on quality and the answer](../images/guide/registers-change.webp)

## Budget

![Budget: heading over, with the reasons, the numbers and the costs](../images/guide/budget.webp)

1. Choose **Dates and rate** and set the start, the end, the currency and what an hour costs.
2. **Add** what you plan to pay for. The planned costs and approved changes are the budget.
3. **Add** bills as they come. Hours logged on tickets are counted at your rate, so leave those out.

| Word | What it means | In the picture |
| --- | --- | --- |
| Earned | The budget of the work that is done | 38% of $48,800 is about $18,400 |
| Cost index | Earned ÷ spent. Under 1 costs more than planned | 0.70 |
| Schedule index | Earned ÷ planned by today. Under 1 is behind | 0.71 |
| Forecast | Budget ÷ cost index | About $70,000 |

A cost index under 0.90, or more spent than the whole budget, is **Heading over budget**.

## Baselines

Once the plan is agreed, choose **Save baseline** on the project plan. **Since baseline** then lists the work added or removed,
the dates that moved and the change in points and budget.

## Why it's there and what makes it easy

- **The plan checks itself.** The state comes from work the team records anyway, so it can't say "done" when nothing is there.
- **Risks lead to tests.** A response is a ticket, the ticket has tests, and the register shows if they pass.
- **Small projects stay small.** Leave out what you don't need, with a reason.

## Technical notes

| | |
| --- | --- |
| Permissions | Browse to read the plan and registers; Edit work items to change registers, write pages and use AI drafts, and to see stakeholders; **Manage the project plan** for the budget, change decisions, baselines and leaving processes out. Only Administrator starts with it |
| What is hidden | Viewers never see stakeholders. Without Manage the project plan, a change says only that it has a cost |
| Sent to the model | Tickets, risks and other entries by title, releases, role counts, test titles and your notes. Never money or stakeholders |
| Agents | Can add entries. They can't decide a change or accept a draft |
| Web | `plan/PlanPage.tsx`, `plan/Drafts.tsx`, `plan/Registers.tsx`, `plan/Budget.tsx` |
| API | `apps/api/src/plan`: the processes and rules in `pmbok.ts`, scores in `records.ts`, earned value in `value.ts`, templates in `pages.ts`, prompts in `draft.ts` |
| Tables | `plan_records`, `plan_record_items`, `plan_budgets`, `plan_costs`, `plan_baselines`, `plan_tailoring`, `plan_docs`, `plan_drafts` |
