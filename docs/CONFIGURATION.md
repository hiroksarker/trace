# Configuration

Trace reads its settings from environment variables. With Docker Compose they live in `.env`
(copy [`.env.example`](../.env.example) to start); with Helm they go in `values.yaml`
(`api.env` for plain settings, `api.extraEnv` for secrets). Everything else, such as Jira
connections, AI keys, apps and automation rules, is set per workspace inside Trace and stored
in Postgres.

## The settings you need

| Variable | Used by | What it does |
| --- | --- | --- |
| `POSTGRES_PASSWORD` | Compose | Password of the bundled Postgres. Required. |
| `MQTT_SERVICE_PASSWORD` | Compose | Password the Trace services use to sign in to the MQTT broker (16+ characters). Required. |
| `PUBLIC_URL` | api, notifier | The address people open Trace at, such as `https://trace.example.com`. Used in links inside emails and chat messages, and for Google, Microsoft and SAML sign-in callbacks. Default `http://localhost:8080`. |
| `ALLOW_SIGNUP` | api | `true` lets anyone create an account. With `false`, only the first account on a new server can sign up; everyone after that is invited, and only admins and owners can make more workspaces. Default `false`. |
| `TRACE_SECRET_KEY` | api | 32+ random characters. Encrypts AI keys, Jira and TestRail credentials, app addresses, webhook secrets and two-step sign-in secrets at rest (AES-256-GCM). Leave it empty to turn AI, two-step sign-in and the Jira and TestRail connections off. If it changes, those credentials must be entered again, and people with two-step sign-in get in with a recovery code to set it up again. |
| `WEB_PORT` | Compose | Port the web app (and the API behind it) listens on. Default `8080`. |
| `INGEST_PORT` | Compose | Port of the CI results service. Default `3001`. |

## Memory

Trace is set up for a small computer. You only need these on a big server, or for very large imports.

| Variable | Used by | What it does |
| --- | --- | --- |
| `TRACE_API_MEMORY` | Compose | The most the API may use for data, in MB. Default `512`. If an import stops and the API's log says "heap out of memory", set `1024`. With Helm, set `NODE_OPTIONS` in `api.env` and raise `api.resources`. |
| `TRACE_DB_CACHE` | Compose | How much the bundled Postgres keeps in its own memory, such as `512MB`. Default `48MB`. Raise it when the database is several gigabytes. |

## Voice typing

Off until an admin turns it on under Settings, Features. The API then downloads the voice files from GitHub, one language at a time,
when someone first speaks it. [How it works](guide/voice-typing.md).

| Variable | Used by | What it does |
| --- | --- | --- |
| `TRACE_SPEECH_DIR` | api | The folder the voice files are kept in. Default: `trace-speech` in the system's temporary folder, so a new container downloads them again. |
| `TRACE_SPEECH_URL` | api | Where to download them from instead of GitHub, such as a web server inside a network without internet. |

**Without internet:** copy `silero_vad.onnx.gz` and the languages you need, such as `bn.tzf.gz`, from the `models` folder of
[tinyasr](https://github.com/dkaraush/tinyasr/tree/c2e03f26442ab2e4b9e14c3919a85eede2f86d84/models) to `TRACE_SPEECH_DIR` or to that web server. Trace uses a file only if it
is exactly the one it was tested with.

## Email notifications

Every notification always lands in the person's inbox inside Trace. To email them too:

| Variable | Used by | What it does |
| --- | --- | --- |
| `SMTP_URL` | notifier, api | Mail server, such as `smtp://user:password@smtp.example.com:587` (STARTTLS) or `smtps://user:password@smtp.example.com:465`. Empty means no email. The API only reads it to tell people whether email is on. |
| `SMTP_FROM` | notifier | The address emails come from, such as `trace@example.com`. |
| `NOTIFY_TIME_ZONE` | notifier | The time zone due dates turn overdue in for people whose browser hasn't told Trace theirs. Default `UTC`. |

An email that doesn't go out is tried again after 1, 5 and 30 minutes, then 2, 6 and 24 hours.
Each person can turn email off for themselves.

## Sign-in with Google, Microsoft or SAML

| Variable | What it does |
| --- | --- |
| `SSO_GOOGLE_CLIENT_ID`, `SSO_GOOGLE_CLIENT_SECRET` | An OAuth client of type "Web application" from Google Cloud console. |
| `SSO_MICROSOFT_CLIENT_ID`, `SSO_MICROSOFT_CLIENT_SECRET` | An app registration in Microsoft Entra ID. |
| `SSO_MICROSOFT_TENANT` | Your directory id or domain, so work emails are trusted. Default `organizations`. |
| `SSO_SAML_URL`, `SSO_SAML_ISSUER`, `SSO_SAML_CERT` | Your SAML provider's sign-on address, its entity ID and its signing certificate. All three turn SAML on. |
| `SSO_SAML_NAME` | What the button says after "Continue with", such as `Okta`. Default `single sign-on`. |
| `SSO_ALLOWED_DOMAINS` | Only these email domains may sign in this way (comma separated). |

Register `PUBLIC_URL/v1/auth/sso/google/callback` (and `.../microsoft/callback`) as the
redirect URI with each provider. See [SELF-HOSTING.md](SELF-HOSTING.md#google-microsoft-and-saml-sign-in), which has the SAML steps too.

## Webhooks, chat apps and integrations

Slack, Teams, Discord, Google Chat, Mattermost and the signed JSON webhook are installed from
the **Apps** page inside Trace; nothing is needed in `.env` unless a receiver lives inside your
network. The outgoing JSON webhook format and its `x-trace-signature` check are described in
[FEATURES.md](FEATURES.md#writing-an-app-or-a-webhook-receiver).

| Variable | Used by | What it does |
| --- | --- | --- |
| `WEBHOOK_EXTRA_HOSTS` | api | Apps send only to public https addresses. List hosts inside your network here (`host[:port]`, comma separated), such as a self-hosted Mattermost, or another Trace to copy projects to. |
| `JIRA_EXTRA_HOSTS` | api | Only `*.atlassian.net` is allowed for Jira; add other Jira hosts here. |
| `TESTRAIL_EXTRA_HOSTS` | api | TestRail Cloud is allowed; a self-hosted TestRail Server needs its host here. |
| `TRACE_SYNC_BATCH` | api | Issues per batch when copying a whole Jira project. Default `500`. |
| `TRACE_CONFLUENCE_SYNC_MINUTES` | api | How often linked Confluence spaces sync again on their own. Default `60`; `0` turns it off. |
| `TRACE_DOCS_MAX_FILE_MB` | api | Confluence files larger than this stay in Confluence and are linked from the page. Default `25`. |
| `TRACE_CONFLUENCE_WORKERS` | api | Confluence pages copied at once during a sync (each also downloads up to 3 files at once). Default `4`, at most `16`. |
| `TRACE_DOCS_MIN_FREE_GB` | api | Disk guard: below this much free disk (at `TRACE_DOCS_DISK_PATH`, default `/`), a Confluence sync links new files to Confluence instead of copying them, and copies them on a later sync once there is room. Default `5`. |
| `TRACE_DOCS_MAX_DB_GB` | api | Disk guard: the same, once the database is larger than this. Useful where the API can't see the database's disk. Default off. |
| `TRACE_DOCS_MAX_PAGES` | api | Most pages one project's Wiki can hold. Default `20000`. |
| `ANTHROPIC_BASE_URL` | api | Send AI calls to a model gateway instead of Anthropic, such as one inside an air-gapped network. Each workspace still uses its own key. |

GitHub needs no server setting: an admin turns it on under Settings > Security > GitHub, which shows the
webhook address (`/v1/hooks/github/<workspace id>`) and a secret to paste into GitHub.

## Browser runner

| Variable | What it does |
| --- | --- |
| `RUNNER_TOKEN` / `TRACE_TOKEN` | An agent or member token for the workspace (Compose uses `RUNNER_TOKEN`). Its owner needs Execute tests in the projects whose cases it runs. |
| `RUNNER_WORKSPACE` / `TRACE_WORKSPACE` | The workspace id the runner takes work from. |
| `RUNNER_NAME` | How the runner shows up in Trace. Defaults to the host name. |
| `TRACE_URL` | Where the runner reaches the API. Default `http://localhost:3000`. |
| `CHROMIUM_PATH` | The browser to drive; the runner looks in the usual places without it. |
| `RUNNER_STEP_TIMEOUT` | How long a step may wait, in ms. Default `5000`. |
| `RUNNER_IDLE_MS` | How often an idle runner asks for work, in ms. Default `3000`. |
| `RUNNER_VIDEO` | `off` records no video of browser tests, and shows no live screens. Default `on`. |
| `RUNNER_PARALLEL` | Tests one runner follows at the same time, 1 to 20. Default: half the processor's cores, at most `3`. |
| `TRACE_PROJECTS` | Folders with git projects whose own tests the runner may read and run, with a `:` between them (`;` on Windows). The same as `--projects`. Default: none. |
| `RUNNER_SLOW` | Waits so many ms before each thing the browser does, to follow a test by eye. Default `0`. |

Start it with `docker compose --profile runner up -d`, or `runner.enabled=true` in Helm.

## Advanced

| Variable | Used by | What it does |
| --- | --- | --- |
| `DATABASE_URL` | all | Postgres connection string. Compose sets it for you. |
| `MQTT_RECHECK_EVERY` | broker | How often it checks that open connections may still listen. Default `30s`. |
| `MQTT_URL`, `MQTT_USERNAME`, `MQTT_PASSWORD` | api, ingest, notifier | How each service reaches the broker. Compose sets them. |
| `TRUST_PROXY` | api | Set when the API sits behind a proxy (`1`, or `loopback`) so the audit log records the person's address. Compose sets `1`. |
| `MIGRATE_ON_START` | api | `false` stops the API applying database migrations on start (run `npm run migrate` yourself). |
| `AUTOMATION_WORKER` | api | `off` stops this replica running automation rules. |
| `APPS_WORKER` | api | `off` stops this replica delivering app and webhook messages. |
| `MARKETPLACE_DIR` | api | Where the app catalog's JSON files live. Default `marketplace/`. |
| `PORT` | api, ingest | Listen port. Defaults `3000` and `3001`. |
| `TRACE_TUNNEL_CONTROL`, `TRACE_TUNNEL_CONTROL_TOKEN` | api | Set by the Mac app, so its two tunnels can be turned on and off in Trace. |
| `TRACE_BIND` | api, ingest | The one address to listen on, such as `127.0.0.1`. Every address when empty. The Mac app sets it. |
