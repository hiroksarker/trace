# Developing Trace

How to run each part from source, run the tests and load demo data. See [ARCHITECTURE.md](ARCHITECTURE.md) for how the parts fit together and
[CONTRIBUTING.md](CONTRIBUTING.md) for how to make a change.

Needs Node 22, Go 1.26 and Postgres 16+.

```sh
export DATABASE_URL=postgres://trace:trace@localhost:5432/trace
export MQTT_SERVICE_USERNAME=trace-service MQTT_SERVICE_PASSWORD=dev-service-password
export MQTT_USERNAME=$MQTT_SERVICE_USERNAME MQTT_PASSWORD=$MQTT_SERVICE_PASSWORD

# MQTT broker on :1883 and :9001
cd services && go run ./cmd/broker

# API on :3000 (runs migrations on start)
cd apps/api && npm install && npm run build && MQTT_URL=mqtt://localhost:1883 npm start

# Go services
cd services
MQTT_URL=tcp://localhost:1883 go run ./cmd/ingest      # :3001
MQTT_URL=tcp://localhost:1883 go run ./cmd/notifier  # SMTP_URL=smtp://localhost:2525 SMTP_FROM=trace@example.com to email

# Web on :5173 (proxies /v1 and /mqtt)
cd apps/web && npm install && npm run dev

# Tests
cd apps/api && npm test
cd services && go test ./...
cd apps/runner && npm test
scripts/smoke.sh                           # full loop against the running stack
```

### The packed API

The image doesn't carry `node_modules`. `npm run bundle` (after `npm run build`) packs the API and the
library code it uses into `apps/api/dist-app`, about 7 MB, and that is what runs. The end-to-end checks
run it too. Two things to know:

- A library that finds its own files or loads others by name at run time may work from `dist` and fail
  once packed. Try it: `cd apps/api && npm run bundle && node dist-app/main.js`.
- Load a big library that few servers use when it is first needed, `await import('…')`, as
  `ai/provider.ts` and `auth/sso.service.ts` do. It then takes no memory anywhere else.

The three Go services share one program, `services/cmd/services`, so their images take the space of one.

## Browser runner

The runner claims queued cases from the API, follows them in Chrome or Chromium and reports
each step with a screenshot. Run one or many, anywhere that can reach both Trace and the app
under test (a workspace member or agent token is enough):

```sh
cd apps/runner && npm ci && npm run build
TRACE_URL=http://localhost:3000 TRACE_TOKEN=trc_... TRACE_WORKSPACE=<id> \
  RUNNER_NAME=qa-laptop npm start            # --once to stop when the queue is empty, --headed to watch
```

`CHROMIUM_PATH` picks the browser (it looks in the usual places otherwise),
`RUNNER_STEP_TIMEOUT` sets how long a step may wait in ms (5000), and `RUNNER_IDLE_MS` how
often an idle runner asks for work. `PORT=4050 node scripts/demo-shop.mjs` starts a small shop
to try it against. With Docker Compose, `docker compose --profile runner up -d` starts one
(set `RUNNER_TOKEN` and `RUNNER_WORKSPACE` in `.env`); the Helm chart has `runner.enabled`.


## Try it with demo data

`scripts/seed-demo.sh` creates a workspace with a web shop project: a release, a sprint,
stories with criteria and tests, five CI runs with a flaky test, bugs and an agent claim. It
prints an email and password to sign in with.
After `scripts/seed-access.sh` adds the team, `scripts/seed-cases.sh` turns on case review in that project and writes cases in each
review status.
`scripts/seed-ownership-workflow.sh` (EMAIL, PASSWORD, KEY) sets a project up with the ownership
workflow: Dev, Review and QA subtasks, Initiative, side
statuses, enforced moves with entry rules, DoR and DoD checklists, WIP limits and a kanban board.

`scripts/seed-docs.sh`, run after `scripts/seed-demo.sh`, adds Wiki pages to the demo project.

`node scripts/demo-project.mjs https://trace.example.com` adds a demo project to a workspace you already have,
also on a live server: 18 tickets, 13 Wiki pages, 20 test cases and a test run in progress. It asks for your
sign-in and needs only Node and a copy of this code. **Add a demo project** in the app makes the same one; both read
`apps/web/src/demo/shop.mjs`. Delete it in **Project settings > Delete project**.
