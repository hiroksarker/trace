# Working offline

[Guide index](README.md) · Before: [Your work](your-work.md) · Next: [Keyboard shortcuts](shortcuts.md)

On a train, on a plane, or while the server restarts: Trace keeps working. You read what is on your device, change
it as usual, and Trace sends your changes when the connection is back.

This page is about your team's Trace in a browser. To run a whole Trace on your own Mac, or to see how the two fit together, read
[Offline and online](offline-and-online.md).

![A ticket changed offline: the menu lists a new title and a comment that wait to be sent](../images/guide/offline.webp)

## Before you go

There is nothing to turn on. While you work, Trace brings the open project to your device: its board, backlog, roadmap,
releases, reports, wiki pages, test cases, the 300 tickets that matter most (yours first) and the latest test runs.

1. Open the project while you have a connection, and give it a minute.
2. Click the green dot at the top right. It says when the project was brought to your device.

To take a second project along, open that one too.

## While you are offline

The green dot becomes **Offline**, with the number of changes that wait. Click it to see them, or to take one back.

| Works offline | Needs a connection |
| --- | --- |
| Open tickets, boards, backlog, roadmap, wiki, cases, runs and reports | Pages this device never had |
| Create tickets, test cases and wiki pages | Create projects, releases, sprints and test runs |
| Change a ticket: status, people, dates, fields, checklists, links | Automation, apps and all settings |
| Move tickets on the board and in the backlog | Bulk changes |
| Comment, react, attach files, log work, star and watch | AI help |
| Record test results | Import and export |
| Edit wiki pages and comment on them | Editing a wiki page together, live |
| Find tickets by their words | Searches with more than simple `AND` parts |

A new ticket has a number such as `SHOP-9000001` until it is sent. Then it gets its real number, and everything that
points to it follows.

An action that needs a connection says so. It is never dropped silently.

## When you are back

Trace notices by itself, within 30 seconds, and sends your changes in the order you made them. **Try now** in the menu is faster.

**If a teammate changed the same field**, Trace doesn't guess. It shows both, and you pick **Keep mine** or **Keep theirs**.
Different fields on the same ticket both go through.

![Two people changed one title: yours and theirs, with a button for each](../images/guide/offline-choice.webp)

**If the server refuses a change**, for example a status move that a rule no longer allows, the menu shows the reason with
**Try again** and **Discard**. The other changes are still sent.

**If your sign-in ran out**, your changes wait until you sign in again as the same person.

## Keep it safe

- Your changes are only on your device until they are sent. Trace warns you before you sign out while some wait.
- **Signing out clears this device.** Do it on a computer you share.
- To keep only what you open, turn off **Keep projects on this device** in the same menu.

## Opening Trace while offline

Browsers can only open a site without a connection if its address starts with `https://`, or is `localhost`.

- **With https or on localhost:** close the browser, open it again on the train, and Trace is there. In Chrome or Edge you can also
  install it as an app from the address bar.
- **With plain `http://` on your network:** Trace works offline as long as the tab stays open. The menu reminds you.
  [Put HTTPS in front](../INSTALL.md) to lift this.

## Why it's there

A lost connection should cost you nothing. Many tools show an error page, or let two people overwrite each other. Here
nothing you typed is lost, nothing is saved twice, and nobody's work is replaced without someone choosing it.

## Technical notes

| | |
| --- | --- |
| Reading | Every answer from the API is kept in the browser's IndexedDB, for each account and workspace. The server is asked first; the kept answer is used when it can't be reached |
| Changing | Changes wait in an outbox. Each is shown on top of the kept answers, so nothing has to be undone if one is refused |
| Never twice | Each change has an `idempotency-key`. If the answer got lost on the way, sending it again returns the first answer ([API](../API.md#send-a-change-safely-twice)) |
| Two people | Before a change goes, the ticket is read again and the changed fields are compared with what they were when you changed them. Wiki pages compare versions |
| Opening offline | A service worker (`apps/web/worker.js`) keeps the app's own files. It never keeps API answers |
| Kept for | 30 days after it was last read from the server, or until sign-out. The audit log, tokens and server settings are never kept |
| Not counted | Bringing a project to a device doesn't mark its tickets or pages as viewed |
| Web | `apps/web/src/offline`: `client.ts` (reads, outbox, sending), `overlay.ts` (what works offline), `download.ts` (bringing a project), `OfflineStatus.tsx` (the menu) |
| API | `apps/api/src/common/once.ts`, table `request_keys` |
