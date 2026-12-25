# Apps and automation

[Guide index](README.md) · Next: [Moving from Jira and TestRail](imports.md)

Apps tell other tools what happened in Trace. Automation does the routine work for you.

## Apps

![The Apps page: chat apps, webhooks and the integrations that are built in](../images/guide/apps.webp)

Slack, Microsoft Teams, Discord, Google Chat, Mattermost and a signed JSON webhook, next to what is built in: GitHub, Jira,
TestRail, CI results, the browser runner, AI agents and Claude.

![Slack, installed for one channel, with its last delivery](../images/guide/app-install.webp)

1. Open **Apps** and choose one. The steps on its page say where to get its webhook address.
2. Paste the address, pick the **events** (bugs filed, failed tests, finished runs, status changes and more) and the projects.
3. **Send a test**. **Delivery log** shows what was sent and what the other side answered.

Add the same app twice for two channels, such as bugs to one and finished runs to another. A receiver that is down is tried
again after 30 seconds, 2 minutes, 10 minutes, 1 hour and 6 hours.

**Add your own app** with one JSON file. See [Contributing](../CONTRIBUTING.md#add-an-app-to-the-marketplace).

## Automation

![Automation: rules in plain words with an on and off switch, and templates below](../images/guide/automation.webp)

A rule reads as a sentence: **when** something happens, **if** the ticket matches, **then** do this.

![One rule: when an item is created, if it is a critical bug, make it urgent and label it](../images/guide/automation-rule.webp)

1. Open **Automation** and start from a template, or choose **Create rule**.
2. **When**: a ticket is created, changed, moved, assigned, claimed or linked, a run finishes, a test fails, or on a schedule.
3. **If**: a [TQL](search-and-dashboards.md#search) condition, such as `type = bug AND severity = critical`. Leave it empty for every ticket.
4. **Then**: up to five actions. Edit the ticket or its parent, create a ticket, or send a message through an app.
5. Switch it on. The list shows when each rule last ran and on what.

The twelve templates:

| Template | Does |
| --- | --- |
| Close the parent when all subtasks are done | Moves the parent to Done with its last subtask |
| Ready for dev review when dev subtasks are done | Moves the story on, never backwards |
| Ready for EM when QA is done | Moves the story on once QA subtasks are done and no bug is open |
| Critical bugs are urgent | Sets the priority and a `hotfix` label |
| Start work when assigned | Moves the ticket to In progress |
| In review when a pull request is linked | Moves the ticket to In review |
| Add a test subtask to new stories | Adds a "Write tests" subtask |
| File a bug when a run fails | One bug that lists the failures |
| SLA: start critical bugs within 4 hours | Escalates the ones nobody started |
| SLA: reviews waiting 2 days | Labels them and sends a message |
| SLA: label overdue items | Adds an `overdue` label |
| Announce critical bugs | Tells a chat channel |

## Why it's there and what makes it easy

- **Safe to try.** Rules follow the same workflow and permissions as people, everything they do is in the ticket's history,
  and a change made by a rule never triggers another rule, so they can't loop.
- **No guessing whether it worked.** Every delivery and every run is logged.

## Technical notes

| | |
| --- | --- |
| Permissions | Workspace owners and admins. A rule or app works only in projects its owner can open; whoever changes it becomes its owner |
| Web and API | `Marketplace.tsx`, `Automation.tsx`; `apps/api/src/apps`, `apps/api/src/automation` |
| Tables | `app_installs`, `app_deliveries` (newest 200 for each install), `automation_rules`, `automation_runs`, `automation_hits` |
| Formats | [Webhook format and signature](../FEATURES.md#writing-an-app-or-a-webhook-receiver), [rule format](../FEATURES.md#automation-rule-format) |
| Settings | `WEBHOOK_EXTRA_HOSTS` for servers inside your network |
| CLI | `trace apps`, `trace app-install slack --url … --event defect.created`, `trace rule-save --file rule.json` |
