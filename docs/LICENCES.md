# Licences for a hosted Trace

**You host Trace yourself?** Then nothing here is for you: every feature is free, online and offline, and nothing locks.

This page is for whoever runs a **hosted (cloud) Trace** for other teams and charges for some of it.

## What people see

- **The first month** everything works. It starts when a workspace is first opened on a Trace that sells licences.
- **After it**, the paid features lock: Test automation, AI quality, Project plan and Sprint reports. Their menus stay, with a lock,
  and their pages say how to get a licence. The API, the CLI and agents are refused too, and scheduled suites don't start.
- **Tickets, boards, test cases, test runs and the Wiki stay free,** and nothing is deleted.
- In the last seven days, the paid pages say when they will lock.

![A paid page after the free month](images/guide/licence-locked.webp)

## Set it up, once

1. On the Mac that will make licences, run `node scripts/licence.mjs keygen` in a copy of this repository. It needs Apple's command line
   tools (`xcode-select --install`) and an Apple silicon Mac, or an Intel one with a T2 chip. The private key is made **inside the Mac's
   Secure Enclave**, a chip that signs but never gives a key out. **Only that Mac can make licences**, and each one asks for
   Touch ID or the Mac's password. It prints the public keys, and a recovery code for the [backup key](#the-backup-key-for-when-the-mac-breaks).
2. On the hosted server only, put the public keys in `.env` and run `./install.sh` again:

```sh
TRACE_LICENCE_PUBLIC_KEY=MFkwEwYHKoZIzj0C...,MCowBQYDK2VwAyEA...
TRACE_LICENCE_BUY_AT=https://example.com/buy   # optional: where "Get a licence" goes, https:// or mailto:
```

Without `TRACE_LICENCE_PUBLIC_KEY`, no feature is paid. With a wrong one, Trace refuses to start.

### The backup key, for when the Mac breaks

Nothing stops the day the Mac dies: the server doesn't need it, and licences you sold go on working. What you need is a way to make new ones,
and the Mac's own key can't be copied. So `keygen` makes a second, **backup** key, and the server trusts both from the first day.

| Keep | Where |
| --- | --- |
| The file `~/.trace/licence-backup-key` | A USB stick or another computer |
| The recovery code, which `keygen` shows once | On paper, somewhere else |

Neither is of use alone. With both, make licences on any computer that has Node and this repository:

```sh
TRACE_LICENCE_KEY=/path/to/licence-backup-key node scripts/licence.mjs issue WORKSPACE_ID "Acme Ltd" 2028-01-31
```

**Try it once** before you sell anything. When a Mac is gone, run `keygen` on a new one and add its public keys to the server's setting, with commas
between. If someone may have the old Mac and its password, or the backup file and its code, take that public key out. Licences
it signed then end, so send those customers new ones.

Without a Mac, `keygen --file` keeps the private key in a file. Then whoever gets the file can make licences, so guard it like a password.

## Sell one

1. The customer sends you their workspace ID, from **Settings > Features**, and pays you however you agree.
2. Make their key. It works until the end of that day, in UTC, and only in that workspace:

```sh
node scripts/licence.mjs issue 11111111-2222-4333-8444-555555555555 "Acme Ltd" 2028-01-31
```

3. They paste it under **Settings > Features > Licence**. Everything opens at once.

To renew, make a key with a later date. A key can't be taken back before its end date, so for monthly payment make monthly keys.

![Where an admin adds a licence](images/guide/licence.webp)

## Choose what is paid

A feature is paid when its `feature.ts` says `paid: true` under `optional`. See [the core engine](ENGINE.md).

## How hard it is to break

The code is public, so nothing depends on it being secret. Someone who has read all of it still can't do these on your hosted Trace:

| They try to | What stops them |
| --- | --- |
| Make or change a licence | It is signed. Without the private key, nobody can sign one, and the server has only the public half |
| Use someone else's licence | It names one workspace |
| Open a locked page by its address, the API, the CLI or an agent | The server refuses, not only the page |
| Start another workspace for another free month | It ends with the first month of any workspace its owner has |
| Write a later date into the database | The signed licence is checked on each use, and a date alone opens nothing |

And what no lock can stop:

- **Another email address.** Where sign-up is open, a new account gets a new month. Set `ALLOW_SIGNUP=approval` and [say yes or no to each](guide/people-and-security.md#approve-sign-ups-on-a-hosted-trace) to stop that.
- **Someone who controls your server.** They can change the code or its settings, so keep it to people you trust.
- **Hosting it themselves.** Trace is [AGPL-3.0](../LICENSE), so anyone may run their own copy without the lock.

Trace takes no payment itself.

## Behind it

`apps/api/src/core/licence.ts` · `apps/api/src/core/feature.guard.ts` · `apps/api/src/licence` · `apps/web/src/features` · `scripts/licence.mjs` · `scripts/licence-mac.swift`
