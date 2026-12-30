# Trace as a Mac app

A normal Mac app, with no Docker and nothing to set up. It holds everything Trace needs, Node and Postgres included, and works without
internet. It needs a Mac with Apple silicon and macOS 13 or later.

## Install

Download `Trace-<version>.dmg` from the [releases](https://github.com/hiroksarker/trace/releases), open it and drag Trace to Applications. The first time, it asks where Trace should run:

| | |
| --- | --- |
| **Run on This Mac** | A Trace of your own, stored on this Mac. Fill in your name, email, team and a password, and you are in. |
| **Open This Address** | A window for a Trace that already runs, such as one in Docker on this Mac (`http://localhost:8080`) or your team's server. Nothing is copied or moved. |

![The first page of a new Trace on this Mac](images/guide/mac-welcome.webp)

**Trace, Where Trace Runs…** in the menu changes it later. Nothing is deleted when you switch.

**If macOS says it can't check the app:** a DMG that was built without an Apple developer certificate opens on the Mac that built it. On a Mac
that downloaded it, open it once, then choose **Open Anyway** in System Settings, Privacy & Security.

## Good to know

- Closing the window leaves Trace running, so syncs and reminders go on. **Quit Trace** stops all of it.
- It is a different Trace from one in Docker, with its own data. Both can run at the same time. To put a
  project from this Mac on another Trace, see [Copy a project to another Trace](guide/copy-a-project.md).
- [Offline and online](guide/offline-and-online.md) shows what works without internet, and how your Mac and the team's Trace fit together.
- Only this Mac can open it, until you share it: **Settings, Security, Open Trace from another computer, Start sharing** gives it a public
  https address through Cloudflare. People need an account to get in, and it closes when you quit Trace. For a team that needs Trace all day, use
  [Docker or Kubernetes](SELF-HOSTING.md).
- [Browser tests](guide/browser-tests.md) run by themselves in Google Chrome (or Edge, Chromium or Brave), hidden, one at a time.
- To [connect GitHub](guide/github.md), choose **Open secure tunnel** when you connect a repository. Only webhook addresses can be reached
  through it. Trace opens it again each time it starts.
- The first time you open either of these, Trace downloads Cloudflare's tunnel program (20 MB) and checks it.
- Tools on this Mac can use it too: the address is in **View, Open in Browser**, usually `http://localhost:8420`. CI results go to the next port, `8421`.

![Trace shared from this Mac, with its public address](images/guide/mac-share.webp)

## Your data

Everything is in `~/Library/Application Support/Trace`:

| | |
| --- | --- |
| `database` | Everything you add to Trace, attachments too |
| `settings.json` | The ports, the passwords and the encryption key of this install. They can't be recreated |
| `database-before-update` | The database as it was before the last update that changed it |
| `tools` | Cloudflare's tunnel program, once you have used it |
| `speech` | The files for [voice typing](guide/voice-typing.md), once you have used it |
| `logs` | What each part has written |

**Back up:** quit Trace, then copy the whole folder. The database can't be opened without `settings.json`.

**Update:** quit Trace and drag the new version to Applications. **Uninstall:** quit Trace, delete the app, and delete that folder if you
want the data gone too.

**More settings,** such as email, go under `"env"` in `settings.json`, with the names in [Configuration](CONFIGURATION.md), and apply at the next start:

```json
"env": { "SMTP_URL": "smtp://user:password@smtp.example.com:587", "SMTP_FROM": "trace@example.com" }
```

## Build it

On a Mac with Apple silicon, [Go](https://go.dev/dl/) and Apple's command line tools (`xcode-select --install`):

```sh
apps/mac/build.sh 0.1.0      # writes apps/mac/build/Trace-0.1.0.dmg
apps/mac/e2e.sh apps/mac/build/Trace.app/Contents/MacOS/trace-engine apps/mac/build/Trace.app/Contents/Resources
```

It downloads Node and Postgres at fixed versions and checks them. To give the DMG to other people without the warning above, sign it with
an Apple developer certificate and have Apple notarize it. That takes a paid [Apple Developer](https://developer.apple.com/programs/)
membership. Save your sign-in for notarizing once, then build:

```sh
xcrun notarytool store-credentials trace     # asks for your Apple ID, team id and an app-specific password
TRACE_SIGN_ID="Developer ID Application: …" TRACE_NOTARY_PROFILE=trace apps/mac/build.sh 0.4.0
```

Each build also writes `Trace-<version>.dmg.sha256`. Publish it beside the DMG, so people can check their download with `shasum -a 256 -c`.

## How it works

`Trace` (`apps/mac/main.swift`) is the window. It starts `trace-engine` (`services/internal/desktop`), which starts Postgres, the API, the
broker, the notifier and the CI ingest, runs the browser runner when tests wait for it, serves the web app in nginx's place, and starts a part again if it stops. When the window's
program ends, even in a crash, the engine stops the parts in order, Postgres last.
