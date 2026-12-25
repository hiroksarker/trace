# QA practice

[Guide index](README.md) · Next: [AI help](ai.md)

Three pages that bring a senior tester's habits to every project. All of them use fixed rules. None calls an AI model.

## Case review

![Case review: weak cases on the left, checks the criteria still owe on the right](../images/guide/case-review.webp)

Checks every case for problems that make a test worthless:

- **Can't fail**: "works as expected" passes whatever the app does.
- **Two outcomes**: "an error or a refund" passes either way.
- **Nothing saved is checked**: the steps change data, but no result looks at what was stored.
- **Near duplicates**: two cases that say the same thing.

**Checks the criteria owe** reads the wording of each criterion and lists what is still missing:

| The criterion mentions | It owes |
| --- | --- |
| A limit | A value below, at and above it |
| A role | The screen and the API, for other roles |
| A submit | A double submit, and a retry after a timeout |
| A cut-off | Just before and just after |

## Test plans and sign-off

![A milestone's plan: risk per story, known gaps, checklist and sign-off](../images/guide/plan-signoff.webp)

Choose a milestone. Trace fills in each story's **risk** (high, medium or low, with the reason), its tests and the
**known gaps**. You add scope, approach, environments, and entry and exit criteria.

A milestone stays a draft until a named person **signs it off** with a note on what they checked. Checklist items that
aren't met are kept with the sign-off. A result recorded later marks it "changed since sign-off". Agents can't sign off.

## Exploratory sessions

![Exploratory sessions: one in progress with setup, ideas and notes, and suggestions by risk](../images/guide/charters.webp)

A **charter** says what to explore, with what, to discover what. Trace suggests some from each story's risk, such
as a double submit, a slow network, two people on one record or a session that expires. Choose **Plan**, start it,
write notes as you go, then **Finish session**. Sessions never count as test coverage.

## Why it's there and what makes it easy

- **The gaps are said plainly.** The sign-off page lists what is *not* tested before what is.
- **Good habits without a course.** The page teaches boundary, role and retry checks by asking for them.
- **The same answer every time**, as it is rules rather than a model.

## Technical notes

| | |
| --- | --- |
| Web | `QaPractice.tsx` |
| API | `apps/api/src/testing` (the rules are plain functions with unit tests in `design.test.ts`) |
| Tables | `test_plans`, `test_charters` |
| CLI | `trace case-review SHOP`, `trace plan SHOP RELEASE_ID`, `trace signoff SHOP RELEASE_ID --note "…"`, `trace charters SHOP` |
