# Privacy policy of Trace for Jira

Last changed: 31 December 2026. This covers the app **Trace for Jira** in Jira Cloud, published by OrbitX LLC. Trace itself is separate software that your own team runs;
what you keep in it stays with your team.

**In short:** the app runs on Atlassian's servers only. Its maker receives none of your data, and it has no tracking, advertising or analytics.

## What the app keeps

| What | Where | How long |
|---|---|---|
| For each ticket with tagged test cases: their references, titles and latest results, the references of their test runs, and a link to the ticket in your Trace | On the ticket in your Jira, as the issue property `trace-tests` | Until it is replaced or deleted. It stays on the ticket when the app is removed. |
| The key that your Trace signs its messages with | The app's encrypted storage at Atlassian | Until you make a new code, disconnect, or remove the app |
| When your Trace was last heard from | The app's storage at Atlassian | The same |

The app asks for no names, e-mail addresses or account ids and keeps none. A test case's title is text your team wrote, so leave personal
data out of titles.

## Who can see it

Anyone who can see a ticket in Jira can see its list of test cases. The app gives its maker no way to see your Jira or the app's storage for your
site. Errors in the app's log hold only Jira's status number, never the content of tickets or lists.

## Where it goes

Your Trace sends the list to the app at Atlassian. The app sends nothing anywhere else. Atlassian hosts all of it under
[its own privacy policy](https://www.atlassian.com/legal/privacy-policy).

## Removing it

Remove the app in Jira, and Atlassian deletes the app's storage on its own schedule. To remove a list from a ticket, delete the property
`trace-tests` with Jira's REST API.

## Changes and questions

Changes are made on this page, and its history shows them. Ask in [GitHub issues](https://github.com/hiroksarker/trace/issues), or
[privately](https://github.com/hiroksarker/trace/security/advisories/new) if it is about security.
