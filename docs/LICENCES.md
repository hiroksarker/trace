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

1. On your own computer, run `node scripts/licence.mjs keygen`. It keeps a private key in `~/.trace/licence-private-key.pem` and prints a
   public one. **Back up the private key and share it with nobody**: whoever has it can make licences.
2. On the hosted server only, put the public key in `.env` and run `./install.sh` again:

```sh
TRACE_LICENCE_PUBLIC_KEY=MCowBQYDK2VwAyEA...
TRACE_LICENCE_BUY_AT=https://example.com/buy   # optional: where "Get a licence" goes, https:// or mailto:
```

Without `TRACE_LICENCE_PUBLIC_KEY`, no feature is paid.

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

## What it doesn't do

It takes no payment itself. And Trace is [AGPL-3.0](../LICENSE): anyone may run their own copy without the lock.

## Behind it

`apps/api/src/core/licence.ts` · `apps/api/src/core/feature.guard.ts` · `apps/api/src/licence` · `apps/web/src/features` · `scripts/licence.mjs`
