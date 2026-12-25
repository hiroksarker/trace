# Test cases

[Guide index](README.md) · Next: [Test runs and results](test-runs.md)

A test case says how to check something and what should happen. Cases live in folders, as in TestRail, and point
at the ticket they test.

![The test case repository: folders on the left, cases with type, priority and review status](../images/guide/test-cases.webp)

## Write one

1. Open **Test Management**, then **Test cases**, then **Add test case**.
2. Give it a title and a **section** (folder), such as `Checkout > Payments`.
3. Write the steps. Each has an action, optional test data and an expected result. Or switch to one block of
   text for the steps and one for the result.
4. Under **Tests these stories and epics**, choose the ticket it checks. On the ticket, link it to the
   acceptance criterion it covers.

![A case: preconditions, steps with test data and expected results, and the story it tests](../images/guide/test-case.webp)

The tabs show every run the case was in (**Tests & results**), bugs filed from it (**Defects**) and its **History**.

Tick several cases to move, copy, change or delete them together. A deleted case leaves new runs and reports but
keeps its past results, and **Show deleted** brings it back. **Export CSV** downloads the repository with steps.

## Shared steps

![Shared steps: “Sign in as a shopper” with its steps and the cases that use it](../images/guide/shared-steps.webp)

Many cases start the same way, such as signing in. Write those steps once:

1. Open **Shared steps** and choose **Add shared steps**. Give them a name and write the steps.
2. In a test case, pick them under **Use shared steps**. They take one line, and you can move them like any step.
3. When the sign-in page changes, edit the shared steps. Every case that uses them changes too.

If the project asks for review, approved cases that change go back to Draft. Deleting shared steps leaves the steps in
the cases, as their own. **Make them this case's own** does the same for one case.

## Test data

![A case that pays with four cards: each row of test data is one card and what should happen](../images/guide/case-data.webp)

When the steps are the same and only the values differ, write one case and list the values:

1. In the case, choose **Add test data**. Name the columns, such as `card` and `result`.
2. Fill in a row for each card, or paste rows from a spreadsheet.
3. Write `{card}` in a step or an expected result. Each row puts its own value there.

In a run, [each row gets its own result](test-runs.md#tests-with-rows-of-data). A case takes up to 20 columns and 200 rows.

## Rules and review

![Test case rules: what every case needs, and who approves](../images/guide/settings-case-rules.webp)

**Project settings > Test case rules** decides what a case needs before it counts:

- Steps and an expected result, for the case or for every step
- A story, epic or criterion that it tests
- A review: **Draft → In review → Approved**, by someone other than its author
- Runs that take approved cases only

Changing the steps of an approved case sends it back to Draft. A reviewer can return a case with a note. A case
whose expected result can't fail, such as "it works", can't go for review.

## Why it's there and what makes it easy

- **Every test traces to a requirement**, so "what have we not tested?" has an answer.
- **Weak tests are caught early**, by rules rather than by opinion.
- **Familiar to TestRail and Zephyr users**, down to types, estimates and folders.

## Technical notes

| | |
| --- | --- |
| Permissions | Write test cases; Approve test cases to approve or send back; Administer project for the rules |
| Web | `TestCases.tsx`, `CaseRules.tsx`, `tests/` |
| API | `apps/api/src/testing`; `POST /v1/projects/SHOP/cases`, `PATCH /v1/cases/SHOP-TC-4` |
| Rules by API | `PUT /v1/projects/SHOP/case-rules` replaces all the rules, so send every one. Any you leave out goes back to its default |
| Shared steps by API | `POST /v1/projects/SHOP/shared-steps`; `PUT …/shared-steps/:id` changes every case that uses them in one go. A case's steps are always saved in full, so exports, runs and the browser runner need nothing extra |
| Tables | `test_cases`, `shared_steps`, `case_items`, `criterion_coverage` |
| CLI | `trace case-add SHOP "Pay with a saved card" --feature "Checkout > Payments" --item SHOP-3 --step "Pay \| Order placed"` |
