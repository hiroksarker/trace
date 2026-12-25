# GitHub and code

[Guide index](README.md) · Next: [Apps and automation](apps-and-automation.md)

Put a ticket's key in a branch, commit or pull request, and the code shows up on the ticket.

![The Development panel on a ticket](../images/guide/ticket-development.webp)

## Connect a repository

![Repositories: one connected and working, with examples of how work links itself](../images/guide/settings-repositories.webp)

1. Open **Project settings > Repositories** and choose **Connect repository**.
2. Enter `owner/name`, or an organization, and a GitHub token that may read and write webhooks.
3. Trace makes the webhook and shows **Working** once GitHub reaches it. An organization needs one webhook for all its
   repositories, including new ones.

Trace on your own computer can't be reached by GitHub, so start its tunnel first with
`docker compose --profile tunnel up -d`. The page then fills in the address by itself. You can also set the webhook up by hand.

## Work as usual

```sh
git checkout -b SHOP-12-refund-emails
git commit -m "SHOP-12 send the refund email"
```

The ticket's **Development** panel then shows branches, commits, pull requests, GitHub Actions builds and
deployments, and the latest state of each. From the panel you can also:

- **Create branch** and **Create commit**: names to copy, with the key in them.
- **Open in coding tool**: the ticket as a prompt for Claude Code or another coding agent.
- Link **a commit that may belong here**: one that names no ticket, with the reason Trace thinks it fits.

**What the code changed**, further down the ticket, says which areas the linked code touched, how risky that looks and
which tests to run. The risk level comes from rules, such as payment or sign-in files, no test changes, or tests that failed
after similar changes. **Summarise with AI** adds an explanation in plain words.

## Why it's there and what makes it easy

- **No status meetings to find out whether it's merged.** The ticket knows.
- **Nothing to install in the repository.** The key in the branch name is enough.
- **When it stops working, it says why**: GitHub can't reach the address, the secret is out of date, or the token expired.

## Technical notes

| | |
| --- | --- |
| Permissions | Administer project to connect; Edit work items to link a commit |
| Web | `Development.tsx`, `Code.tsx`, `Repositories.tsx` |
| API | `apps/api/src/github`, `code`, `picks`; GitHub posts to `/v1/hooks/github/:workspaceId`, signed with HMAC-SHA256 |
| GitHub events | Pull requests, pushes, branch create and delete, `workflow_run`, `deployment_status` |
| Tables | `external_refs`, `commit_files`, `unlinked_commits`, `item_code_insights`, `github_settings`, `project_repositories` |
| Settings | `TRACE_GITHUB_API_URL` for GitHub Enterprise Server |
| CLI | `trace code SHOP-12`, `trace commits SHOP`, `trace link-commit COMMIT_ID SHOP-12` |
