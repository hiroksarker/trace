# Releases and readiness

[Guide index](README.md) · Next: [Roadmap](roadmap.md)

A release collects the work that ships together and answers one question: is it safe to ship?

![The Releases page: status, driver, progress and dates](../images/guide/releases.webp)

## Plan a release

1. Open **Releases**, then **Create release**. Give it a name and dates, and a driver: the person who sees it out.
2. Open the release and use **Add work items**, or set **Fix version** on a ticket.
3. Ask people to approve it under **Approvers**. Each approves or declines for themselves, with a note.

![A release: its plan, related work, tickets, approvers and progress](../images/guide/release-page.webp)

The page also has:

- A **section of your own**, such as a rollout plan, and **Related work** for designs, notes and dashboards.
- **Release notes**, which groups finished work into New, Fixed and Other changes, to copy or keep as a Wiki page.
- **Summarize release**, which writes where it stands from the numbers, or with your AI model.
- **Release**, which asks for the date and can move unfinished work to another release.

A release is also a **milestone** in [Test Management](test-runs.md#milestones).

## Readiness: go or no-go

![Readiness: a score of 66, no-go, with the reasons and the criteria that have no test](../images/guide/release-readiness.webp)

The **Readiness** tab gives a score from 0 to 100:

| Part | Weight | How it is measured |
| --- | --- | --- |
| Coverage | 40% | Acceptance criteria with at least one test case |
| Tests passing | 40% | Test cases for those criteria whose latest result is Passed |
| Bug health | 20% | Starts at 100%; each open major bug takes 25 points off, each minor one 5 |

**80 or more is a go. Any open critical bug is a no-go**, whatever the score. The reasons are listed beside it.

In the picture, coverage is 46%, tests passing 83% and bug health 70%:
`0.4 × 46 + 0.4 × 83 + 0.2 × 70`, which rounds to 66, so it is a no-go.

Below the score are the gaps: criteria with no test, stories with no criteria, code that changed lately with no
related test, and tests not run in 30 days.

**Write brief** turns it all into a page you can paste into a chat or a meeting. **Write with AI** lets your
model write the explanation. The verdict and the score always come from the rules above.

## Why it's there and what makes it easy

- **The decision has evidence.** "We think it's fine" becomes a number with a list of reasons.
- **Nobody fills in a report.** The score comes from tests and bugs the team records anyway.
- **It can't be talked round.** AI may word the brief, but never sets the verdict.

## Technical notes

| | |
| --- | --- |
| Permissions | Manage releases and sprints. An agent can't approve for its owner |
| Web | `ReleaseList.tsx`, `release/`, `Release.tsx` |
| API | `apps/api/src/releases` (score in `readiness.ts`), `apps/api/src/risk` (gaps and brief) |
| Tables | `releases`, `release_links`, `release_approvers`, `release_briefs`, `criterion_coverage` |
| CLI | `trace readiness RELEASE_ID`, `trace gaps SHOP`, `trace brief RELEASE_ID --markdown` |
