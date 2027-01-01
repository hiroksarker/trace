# People, roles and security

[Guide index](README.md) · Next: [Architecture](../ARCHITECTURE.md)

Trace has two levels of access: a **workspace role** for the whole team, and a **project role** in each project.

## Invite people

![People: invite by email, change roles, reset a password or remove someone](../images/guide/people.webp)

1. Workspace admins open the gear in the top bar, then **People**.
2. Enter an email, a name and a role, then **Invite**. Copy the link, or let Trace email it when email is set up.

Invite links work once, for 7 days. Password links work once, for 24 hours. A password link also ends the person's
tokens. **Remove** ends someone's access at once, along with the
tokens they made here. Their work and history stay, and they can be added back.

**An email that has an account already.** Whoever types an email first makes its account, so it may not be the person you mean. If
nobody showed that the email is theirs, Trace says so and waits for **Add them anyway**. Ask them first. An email counts as theirs
after they sign in with Google, Microsoft or SAML, or use a link that Trace emailed to them.

The first of those single sign-ons ends the password, two-step sign-in, sessions and tokens the account had before, and says so. This
happens once.

## Approve sign-ups on a hosted Trace

If you host Trace for others, people can sign up by themselves and you decide who gets in. Set `ALLOW_SIGNUP=approval`, and
[set up email](../CONFIGURATION.md), since Trace sends a link to prove each address.

1. **They confirm their email.** On the sign-in page they choose **Create an account** and type their email. Trace sends a link.
2. **They ask for access,** with their name, their team's name, a password and a line about why.

![Asking for access after confirming the email](../images/guide/signup-ask.webp)

3. **They wait.** They can sign in, but see only that their request is waiting. They can't open or make anything.
4. **You decide.** You get an email, and **Approve** shows in the top bar with how many wait. Click it, or open the gear, then **Access requests**, and choose **Approve** or **Refuse**. They get an email either way.

![Where to approve: the button in the top bar, or Access requests in the gear menu](../images/guide/approve-button.webp)

![Access requests: approve or refuse each person](../images/guide/access-requests.webp)

Approving makes a workspace of their own, which you can't see into.
You can still approve someone you refused.

**Only the server's first account decides,** the one made when Trace was installed, and only when signed in, not with a token. Turn on
[two-step sign-in](#two-step-sign-in) for it. Google, Microsoft and SAML sign-in make no new accounts in this mode.

## Workspace roles

| Workspace role | Can |
| --- | --- |
| Owner | Opens every project, and everything else, including requiring single sign-on |
| Admin | Manages people, groups, apps, automation and the AI key. Needs a role in each project, like everyone else |
| Member | Work in projects, with a role in each |
| Viewer | Look, never change |

## Who can do what in a project

![Project people: open or private, and a role for each person](../images/guide/settings-people.webp)

**Nobody opens a project unless something lets them in.** To someone without access, the project doesn't exist: not in lists,
search, dashboards, roadmaps, rules, notifications, the audit log or live updates, and its address answers "not found". Only workspace
owners can always open everything, so a team can't lock itself out.

Open **Project settings > People** to decide who gets in:

- **Private or open.** A new project is **private**: only the people and groups listed get in. An **open** one lets everyone in the
  workspace in with a role you pick.
- **Add a person or a group** with a role, and a last day if you like. On that day the access ends by itself.
- **Block** shuts one person out, even when a group or an open project would let them in.
- **Copy access from another project** sets up the next project the same way, if you administer both.

When several rules fit one person, the most specific one decides:

| Order | Rule | Result |
| --- | --- | --- |
| 1 | They are a workspace owner | Everything |
| 2 | They have their own row in the project | That role. Nothing if they are blocked or the row has ended |
| 3 | A group they are in has a role | The roles of their groups, added together |
| 4 | The project is open | Its default role |
| 5 | None of these | No access |

A workspace viewer can still only look, whichever rule lets them in.

### Why can someone get in, or not?

![The answer for one person: a contractor gets in through a group until a date, with what they can and can't do](../images/guide/access-check.webp)

Pick a name under **Why can someone get in, or not?** The answer is one sentence with the rule that decided, and a list of what they can do.

### Groups, and who can open what

![Groups with their people, and a table of every person against every project](../images/guide/groups.webp)

In the gear menu, **People** also has **Groups**, such as Contractors. Put someone in a group and they get every project it opens; take
them out and they lose them at once. **Who can open what** lists every person against the projects you administer, for a regular review.

An admin can't use a group, or someone's password link, to reach a project they don't administer. Trace refuses and says who to ask.

### What each role can do

![Permissions: a grid of what each project role can do](../images/guide/settings-permissions.webp)

**Permissions** is a grid of roles and what they may do. Tick a box to allow it, or add a role of your own. The roles you start with:

| Permission | Administrator | Member | Developer | QA | Viewer |
| --- | :-: | :-: | :-: | :-: | :-: |
| Browse project | ✓ | ✓ | ✓ | ✓ | ✓ |
| Create, edit and transition work items | ✓ | ✓ | ✓ | ✓ | |
| Manage releases and sprints | ✓ | ✓ | | | |
| Write and approve test cases | ✓ | ✓ | | ✓ | |
| Manage test runs, execute tests | ✓ | ✓ | | ✓ | |
| Manage the project plan and see its budget | ✓ | | | | |
| Administer project | ✓ | | | | |

## Two-step sign-in

![Setting up two-step sign-in: a QR code to scan with an authenticator app](../images/guide/two-step.webp)

After your password, Trace asks for a code from an app on your phone. A stolen password is then not enough to get in. This is also called
MFA or 2FA.

1. Click your picture in the top right corner, then **Two-step sign-in**, and type your password.
2. Scan the code with an authenticator app, such as Google Authenticator, Microsoft Authenticator, 1Password or Authy.
3. Type the 6 digits it shows. You are signed out everywhere else.
4. Keep the ten **recovery codes** somewhere other than your phone. Each signs you in once.

**Lost your phone?** On the sign-in page choose **I don't have my phone** and type a recovery code. Without those either, an admin opens
**People** and chooses **Turn off 2-step** beside your name. They need the same rights as for a password link.

An owner can **require** it on the Security page. People without it then see the setup screen before anything else in that workspace, and
their tokens stop working there until they finish. Anyone who signs in with Google, Microsoft or SAML is left alone, since those have a second step of
their own.

## Change your password

Click your picture, then **Change password**. You are signed out everywhere else, and your tokens end too. If your scripts and CI should
keep theirs, clear the box **Also end the tokens I made for scripts and CI**. Leave it ticked if someone may know your password.

## Security page

![Security: the sign-in policy, the share address and the audit log](../images/guide/security.webp)

- **Sign-in**: an owner can require single sign-on, which is Google, Microsoft or your company's SAML provider. Password sign-ins, and tokens made from them, then stop working for the workspace.
  An owner can also require [two-step sign-in](#two-step-sign-in). The page lists who has not set it up.
- **Audit log**: sign-ins, tokens, members, settings, imports and more, with who, when and from where. Filter it or export it as
  CSV. Nobody can edit it.

Repeated wrong sign-ins from one address and email are slowed automatically: after too many failures in a short window, the login is
refused for a few minutes, so a password or two-step code cannot be guessed freely. A correct sign-in clears the count at once.

### What an agent token can't do

An [agent token](../CLI.md#ai-agents) carries the role of whoever made it, but some things are only for a signed-in person, whatever
that role is. An agent token is refused when it tries to manage people, roles or groups, hand out a password link, require or reset
two-step sign-in, change the sign-in policy or the share address, set or remove the AI key, add or change apps or automation rules, or
take a decision meant for a person: approving a test case, accepting an AI draft or deciding a change request. Everyday work — taking
tickets, moving them, writing and editing cases, recording results, filing bugs — is unchanged. So an agent can't quietly make itself a
person, and revoking the token ends its reach.

## Turn parts of Trace on or off

![The Features page with a switch for each feature](../images/guide/features.webp)

1. Workspace admins open the gear in the top bar, then **Features**.
2. Use the switch beside a feature. Its pages go away for everyone in the workspace.

**Nothing is deleted.** Turn it on again and everything is there. Use it to keep the menus short, or to stop a feature that
is causing trouble without waiting for a new version. [The core engine](../ENGINE.md) explains how it works.

## Tokens for scripts and agents

A **personal** token acts as you. An **agent** token belongs to one workspace, and its changes show as `agent:name`. A token is
shown once and lasts a year. Send `expiresInDays` for another time, or `null` for no end. Making one takes a session: a token can't make
another. The web app has no page for them yet, so make one with the API:

```sh
curl -X POST $API/v1/tokens -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"name":"claude","kind":"agent","workspaceId":"'$WS'"}'
```

Give an AI agent Trace as tools with `claude mcp add trace -e TRACE_URL=… -e TRACE_TOKEN=… -- trace mcp`
([CLI and agents](../CLI.md)). An agent claims a ticket before working on it, so two never take the same one.

## Why it works this way

- **A refusal explains itself.** It names the permission you need, so you know what to ask for.
- **Private means private** everywhere, not only in the menu, and for workspace admins too.
- **One rule decides**, so there is always one answer to "why can they see this?".
- **Rules and apps reach no further than their owner.** An automation rule or a chat app works only in projects its owner can open.
  Whoever changes one becomes its owner, and nobody can change one that reaches further than they do.
- **Agents can't pretend to be people.** Their changes are marked, and they can't sign off a milestone or approve a release.

## Technical notes

| | |
| --- | --- |
| Web | `People.tsx`, `Groups.tsx`, `ProjectAccess.tsx`, `Security.tsx`, `account/TwoStep.tsx`, `signup` |
| API | `apps/api/src/auth`, `signup`, `access` (`permissions.ts`), `audit` |
| The rule | `project_access()` in `db/migrations/0056_acl.sql` decides. Every check asks it: the API, live editing, the broker, CI uploads and notifications |
| Single sign-on | Only the browser that started a sign-in can finish it: a cookie marks it. `accounts.email_proved_at` says when an email was shown to be its owner's |
| Live updates | The broker looks at every open connection each 30 seconds (`MQTT_RECHECK_EVERY`) and ends those whose token or access ended |
| Two-step sign-in | `auth/mfa.ts` has the codes (TOTP, RFC 6238), `mfa.service.ts` the rules. A code works once. Five wrong codes lock it for 15 minutes. It needs `TRACE_SECRET_KEY` |
| Command line | `trace access`, `access-check`, `access-give`, `access-block`, `access-remove`, `groups` |
| Go services | `services/internal/authn` makes the same checks for CI uploads and live updates |
| Tables | `accounts`, `users`, `tokens`, `account_mfa`, `sso_identities`, `signups`, `access_requests`, `project_roles`, `project_members`, `user_groups`, `user_group_members`, `project_groups`, `audit_events` (a trigger refuses changes) |
| Running it safely | [Self-hosting](../SELF-HOSTING.md), [Architecture: security](../ARCHITECTURE.md#10-security) |
