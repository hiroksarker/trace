# Offline and online, from both ends

[Guide index](README.md) · In detail: [Working offline](offline.md), [Trace as a Mac app](../MAC-APP.md), [Copy a project to another Trace](copy-a-project.md)

Trace works without internet in two ways. This page says which one you need, what happens on your computer and on the team's Trace, and
what to do when something doesn't arrive.

- [Which one do I need?](#which-one-do-i-need)
- [Way 1: the team's Trace, without a connection](#way-1-the-teams-trace-without-a-connection)
- [Way 2: a Trace of your own on a Mac](#way-2-a-trace-of-your-own-on-a-mac)
- [From your Mac to the team's Trace](#from-your-mac-to-the-teams-trace)
- [When both ends changed the same thing](#when-both-ends-changed-the-same-thing)
- [What needs the internet](#what-needs-the-internet)
- [When something doesn't arrive](#when-something-doesnt-arrive)

## Which one do I need?

| You want to | Use | Where the work lives |
| --- | --- | --- |
| Keep working on the team's projects on a train or plane | **Way 1:** the team's Trace in your browser. Nothing to set up | On the team's Trace, with a part kept on your device |
| Work on your own, with no server and no internet | **Way 2:** the [Mac app](../MAC-APP.md) | On your Mac |
| Start alone and give it to the team later | **Way 2**, then [copy the project](#from-your-mac-to-the-teams-trace) | On your Mac, and a copy on the team's Trace |
| Give a whole team a Trace on a network without internet | [An air-gapped install](../SELF-HOSTING.md#no-internet-air-gapped) | On your own server |

```mermaid
flowchart LR
  subgraph You[Your computer]
    B["Browser<br>keeps the open project"]
    M["Mac app<br>a whole Trace, with its own database"]
  end
  T[("The team's Trace<br>online")]
  B <-->|"Way 1: by itself, both ways"| T
  M -->|"Way 2: when you press Copy, one way"| T
```

The two are separate. A ticket you make in the Mac app isn't on the team's Trace until you copy its project, and a ticket the team makes never
appears in the Mac app.

| | Way 1: browser | Way 2: Mac app |
| --- | --- | --- |
| Goes to the team's Trace | By itself, when the connection is back | When you press **Copy now** or **Copy again** |
| Comes from the team's Trace | Yes, all the time | Never |
| What you can do offline | Most daily work on a project you had open | Everything except [what needs the internet](#what-needs-the-internet) |
| Same field changed on both ends | Trace asks you | The team's value stays, and the page lists it |
| How long it can be offline | What you read is kept for 30 days. Changes wait until they are sent | As long as you like |

## Way 1: the team's Trace, without a connection

### On your computer

1. **Before you go,** open the project in your browser and give it a minute. The dot at the top right says when it was brought to your device.
2. **Offline,** the dot becomes **Offline** with the number of changes that wait. Create and move tickets, comment, record test results and
   edit wiki pages as usual.
3. **Back online,** Trace notices within 30 seconds and sends the changes in the order you made them. Tickets made offline get their real number.

![A ticket changed offline: the menu lists a new title and a comment that wait to be sent](../images/guide/offline.webp)

### On the team's Trace

- Nobody sees your changes until they are sent. Then they show up like any other change, under your name.
- Rules are checked when a change arrives. A move that a rule no longer allows is refused, and you see why.
- Each change is made once, even if the connection drops halfway and it is sent again.

### To open Trace again while offline

The team's Trace needs an `https://` address. With plain `http://` it works offline only while the tab stays open. Use a browser for this, not the
Mac app's window: a window on the team's address can't be opened again without a connection.

Everything that works offline, and everything that doesn't: [Working offline](offline.md#while-you-are-offline).

## Way 2: a Trace of your own on a Mac

The Mac app holds the whole of Trace: the database, the server and the web app. It asks nothing of the internet, so there is no offline mode to
think about.

1. [Install the app](../MAC-APP.md#install) and choose **Run on This Mac**.
2. Fill in your name, email, team and a password. This account is for this Mac only.
3. Choose **Create project** in the Projects menu, and work.

![The first page of a new Trace on this Mac](../images/guide/mac-welcome.webp)

Your data is in one folder on your Mac. [Back it up](../MAC-APP.md#your-data), because nobody else has a copy until you make one.

## From your Mac to the team's Trace

### What each end needs

| Your Mac | The team's Trace |
| --- | --- |
| Trace 0.3.0 or later | A version that can take a copy: [update it](../INSTALL.md#day-to-day) if the page says it is older |
| To be the owner or an admin | An account for you that is the owner or an admin |
| A connection, only while it copies | An `https://` address, or the same computer or network as your Mac |

### The first time

1. On your Mac, open **Project settings > Copy to another Trace**.
2. Enter the team's address, and the email and password you use **there**, not the ones of your Mac's Trace.
3. Press **Connect**, then **Copy now**. You can leave the page while it runs.
4. On the team's Trace, open the project and add people under **Project settings > People**. It starts private.

### Every time after that

Work offline for as long as you like. When you have a connection, press **Copy again**. Only what is new or changed is updated. Trace doesn't copy by
itself.

![Project settings, Copy to another Trace: what the last copy did and what it left alone](../images/guide/copy-to-trace.webp)

What is copied and what stays behind: [Copy a project to another Trace](copy-a-project.md#what-comes-across).

### A good way to share the work

Nothing comes back to your Mac, so decide where a project is worked on:

- **While you are alone on it,** work on your Mac and copy when you want to show it.
- **Once the team works on it,** do your work on the team's Trace too, and use way 1 when you travel.

## When both ends changed the same thing

| What happened | Way 1: browser | Way 2: copy from the Mac |
| --- | --- | --- |
| The same field of a ticket | You choose **Keep mine** or **Keep theirs** | The team's value stays. The page lists the ticket and the field |
| Different fields of a ticket | Both are kept | Both are kept |
| The text of a wiki page | You choose one of the two | The team's text stays. The page lists it |
| A new ticket on both ends | Yours gets its number when it is sent, so they can't clash | Yours gets the next free number there, and the page says which |
| You deleted something | It is deleted there when your change is sent | Links, criteria, files and work logs are deleted there too, unless someone changed them there. Tickets, tests and pages stay |
| The team deleted what you changed | The server refuses the change and says why | Nothing is deleted on your Mac |

![Two people changed one title: yours and theirs, with a button for each](../images/guide/offline-choice.webp)

## What needs the internet

In the Mac app everything works without it, except:

| | Why |
| --- | --- |
| Copying a project to another Trace | It has to reach that Trace. On the same network, internet isn't needed |
| GitHub, Jira, Confluence and TestRail | They are online |
| Chat apps, webhooks and email | They send to another server |
| AI help | It uses your Claude API key |
| Sharing this Mac's Trace, and the GitHub tunnel | They go through Cloudflare |
| Browser tests of a website that is online | Tests of a site on your Mac work without it |

## When something doesn't arrive

| You see | What to do |
| --- | --- |
| **Offline** although you have a connection | Click it, then **Try now**. If it stays, the team's Trace itself is down |
| **1 to check** | Click it. A teammate changed the same field, or the server refused a change |
| **Sign in again** | Sign in as the same person. What waits is sent after that |
| "does not answer" while copying | You are offline, or the address is wrong. **Copy again** when you are back; it carries on safely |
| "that Trace is an older version" | [Update the team's Trace](../INSTALL.md#day-to-day), then copy again |
| "wrong email or password for that Trace" | Use your account on the team's Trace. If you sign in there with Google, Microsoft or SAML, choose that under the form |
| "there is already another project with the key" | Choose **Change** and enter another key for the copy |
| "that Trace no longer knows this token" | Choose **Change** and sign in again. It lasts a year |
| Tickets there have nobody assigned | Add those people there with the same email, then **Copy again** |

## Keep it safe

- **Browser:** what waits is only on your device until it is sent. Signing out clears it, and Trace warns you first.
- **Mac app:** everything is only on your Mac until you copy or back it up. A copy brings the project, not the whole Trace, so it doesn't
  replace a [backup](../MAC-APP.md#your-data).
- **Passwords:** the one for the team's Trace is used once and not kept.

## Technical notes

| | |
| --- | --- |
| Kept in the browser | The open project: its lists, up to 300 tickets, 200 wiki pages and the 5 latest runs with up to 150 of their tests. It is brought up to date at most every 30 minutes while you work. Everything you opened is kept too |
| Way 1 | `apps/web/src/offline`; [how it is stored and sent](offline.md#technical-notes) |
| Way 2 | `apps/mac`, `services/internal/desktop`; [how it works](../MAC-APP.md#how-it-works) |
| The copy | `apps/api/src/project-copy`; [permissions, tables and limits](copy-a-project.md#technical-notes) |
