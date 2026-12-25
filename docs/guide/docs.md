# Wiki

[Guide index](README.md) · Next: [Test cases](test-cases.md)

Every project has a space for pages: requirements, test plans, runbooks, meeting notes. Pages know about the
work they mention, so they don't quietly go out of date.

![The Wiki home: pages you viewed and what changed](../images/guide/docs.webp)

## Read a page

![A requirements page: live ticket statuses, linked work, and a warning that the work has moved on](../images/guide/docs-page.webp)

- A ticket such as `SHOP-12` shows its title and status **now**, not when the page was written.
- **Linked work** and **Connected pages** list what the page mentions and what links back to it.
- The yellow box says when the work moved on since someone last checked the page. Choose **Update the page** or
  **It's still right**.
- A verified page asks to be checked again after 90 days.

## Write a page

![The editor: formatting bar, blocks, live lists and who is editing](../images/guide/docs-editor.webp)

1. Choose **Create page** and start from a template (requirements, test plan, release notes, meeting notes,
   retrospective, decision record, runbook) or a blank page.
2. Type `/` for blocks, `[[` to link a page and `@` to mention a ticket.
3. **Live list** embeds a search that is always current. **Readiness** embeds a release's score.
4. **Save** makes a version. The history shows what changed line by line and restores any version in one click.

Several people can edit at once, and see each other's cursors and changes as they type. **Markdown** switches
to the source.

**Create work items** turns the unticked lines of a checklist into tickets, and writes each new key into its line.

## Bring pages from Confluence

Under **Confluence**, a project admin can import one page or keep **whole spaces** in step. The page tree, pictures,
files and comments come too, and links to Jira become live tickets. Linked spaces sync again every hour. If a page
changed in both places, Confluence's version wins and your Trace edit stays in the page's history. Trace never
writes to Confluence.

## Why it's there and what makes it easy

- **A spec that tells you when it's wrong** is worth more than one that looks tidy.
- **No copying between tools.** The requirements, their tickets and their tests link to each other.
- **Your text stays yours.** Pages are stored as Markdown and can be exported.

## Technical notes

| | |
| --- | --- |
| Permissions | Browse to read and comment; Edit work items to write |
| Web | `Docs.tsx`, `editor/` (Tiptap) |
| API | `apps/api/src/docs`; live editing in `collab.ts` on `/v1/collab` (Hocuspocus and Yjs) |
| Tables | `doc_pages`, `doc_page_versions`, `doc_comments`, `doc_refs`, `doc_attachments`, `confluence_links`, `confluence_syncs` |
| Limits | 20,000 pages a project, an 8 MB live draft; larger Confluence files are linked rather than copied |
| Running it | Keep one API process while people edit together, as each page's live draft is in that process |
| CLI | `trace confluence-sync SHOP ACME --wait` |
