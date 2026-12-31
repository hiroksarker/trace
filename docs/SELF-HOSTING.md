# Self-hosting Trace

Run Trace on one machine with Docker Compose, on Kubernetes with Helm, or with no internet at all. The [configuration reference](CONFIGURATION.md) lists every setting.

## Docker Compose

```sh
./install.sh
```

[Installing Trace](INSTALL.md) covers the script and its options, teammates, updates, backups and
troubleshooting.

### By hand

```sh
cp .env.example .env    # fill in POSTGRES_PASSWORD, MQTT_SERVICE_PASSWORD (16+ characters) and, for AI, TRACE_SECRET_KEY
docker compose up -d --build
# create the first account and workspace
curl -X POST http://localhost:8080/v1/auth/signup -H 'content-type: application/json' \
  -d '{"email":"you@example.com","name":"You","password":"a long password","workspaceName":"My team"}'
open http://localhost:8080
```

Sign-up is off by default (`ALLOW_SIGNUP=false`), so only that first account can be created; add
everyone else with invites (`POST /v1/members`). Set `ALLOW_SIGNUP=true` only if you deliberately
want anyone who can reach the server to create their own account.

### Your own domain with https

On any server with Docker, such as a VPS from OVH, Hetzner or DigitalOcean:

1. At the company you bought the domain from, add an `A` record from the domain to the server's IPv4 address. Add an `AAAA` record
   only if the server answers on IPv6.
2. Open ports 80 and 443 in the server's firewall. Leave 8080 and 3001 closed: Trace keeps them to the server itself.
3. Install:

   ```sh
   git clone https://github.com/hiroksarker/trace.git && cd trace
   ./install.sh --domain trace.example.com
   ```

Trace opens at `https://trace.example.com`. The `https` service (Caddy) gets the certificate from Let's Encrypt and renews it.
If the page doesn't open, `docker compose logs https` says why, most often a domain that doesn't point at the server yet.

For a Trace you already have, set these in `.env` and run `./install.sh`:

```sh
TRACE_DOMAIN=trace.example.com
COMPOSE_PROFILES=https
PUBLIC_URL=https://trace.example.com
```

**Already have a web server on ports 80 and 443?** Install with `--public-url https://trace.example.com` and let it pass the domain
on to `http://127.0.0.1:8080`, WebSockets included. Trace then sees every visitor as one address, so the limit on sign-in tries
is shared by everyone.

### Working offline needs https

Trace works [without a connection](guide/offline.md) in an open tab on any address. To open it again after the browser was
closed, browsers want `https://` (or `localhost`). Put a proxy with a certificate in front of the web port, and set `PUBLIC_URL` to that
address. A proxy that caches must not keep `/sw.js`; Trace sends it with `Cache-Control: no-cache`.
[Offline and online](guide/offline-and-online.md) compares this with a Trace on one person's Mac.

## How much room it takes

| | |
| --- | --- |
| Trace itself, without your data | 26 MB: the API 8 MB, the web app 5 MB, the broker, ingest and notifier 13 MB together |
| What it runs on | Node, nginx and Postgres, which Docker downloads the first time |
| Memory with nobody working | About 100 MB for everything, Postgres included |
| Memory when busy | About 200 MB, with six people at once opening boards of 5,000 tickets and lists of 5,000 test cases |

![Memory and size, before and after Trace was packed](images/guide/memory.webp)

Measured with Docker Compose on Linux, on a project with 5,000 tickets and 5,000 test cases.

Two settings in `.env` trade memory for speed on a big server: `TRACE_DB_CACHE` and `TRACE_API_MEMORY`
(see [Configuration](CONFIGURATION.md#memory)).

## Kubernetes (Helm)

The chart in `deploy/helm/trace` runs the API, web app, MQTT broker, CI ingest, notifier, an
optional browser runner and, for trials and small teams, its own Postgres. Passwords and the
key that encrypts AI, Jira and TestRail credentials are generated on install and kept on upgrade.

```sh
helm install trace deploy/helm/trace -n trace --create-namespace \
  --set publicUrl=https://trace.example.com \
  --set ingress.enabled=true --set ingress.host=trace.example.com
helm test trace -n trace
```

- Your own Postgres: `--set postgresql.enabled=false --set externalDatabase.existingSecret=trace-db`
  (a Secret with key `database-url`).
- Browser runner: make an agent token, then `--set runner.enabled=true --set runner.workspace=<id>
  --set runner.token=trc_...` (or `runner.existingSecret`). Raise `runner.replicas` to run cases in parallel.
- SSO and other settings go in `api.env`, secrets in `api.extraEnv`. Ingest for CI uploads gets
  its own host with `ingress.ingestHost`. See `values.yaml` for the rest.
- Several API replicas are safe: migrations take a database lock, so one applies them.

## No internet (air-gapped)

`scripts/airgap-bundle.sh VERSION` writes one file with every image (Postgres and the
Chromium runner included, about 550 MB), the chart, a values file and `load.sh`. Each GitHub
release attaches it. Inside the network:

```sh
tar -xzf trace-airgap-VERSION.tar.gz && cd trace-airgap-VERSION
./load.sh registry.internal:5000        # or ./load.sh --k3s for a single-node k3s
helm install trace ./trace-VERSION.tgz -n trace --create-namespace -f values-airgap.yaml
```

Nothing is fetched at install or run time. AI stays optional; point `ANTHROPIC_BASE_URL` in
`api.env` at a model gateway inside the network if you have one.

## Google, Microsoft and SAML sign-in

Set `PUBLIC_URL` to the address people open, then register
`PUBLIC_URL/v1/auth/sso/google/callback` (and `.../microsoft/callback`) as the redirect URI:

- Google: Google Cloud console, APIs and services, Credentials, an OAuth client of type
  "Web application". Put its id and secret in `SSO_GOOGLE_CLIENT_ID` and `SSO_GOOGLE_CLIENT_SECRET`.
- Microsoft: Microsoft Entra admin center, App registrations, a "Web" platform redirect URI and a
  client secret. Set `SSO_MICROSOFT_CLIENT_ID`, `SSO_MICROSOFT_CLIENT_SECRET` and
  `SSO_MICROSOFT_TENANT` to your directory, so work emails can match existing Trace accounts.

### SAML (Okta, Entra ID, Google Workspace, Keycloak and others)

1. In your provider, add a SAML 2.0 app. It asks for two addresses:

   | It may call it | Value |
   | --- | --- |
   | ACS URL, single sign-on URL, reply URL | `PUBLIC_URL/v1/auth/sso/saml/callback` |
   | Entity ID, audience URI, identifier | `PUBLIC_URL/v1/auth/sso/saml/metadata` |

2. Let it send the person's email, as an attribute called `email` or as the Name ID. `displayName`, or `firstName` and `lastName`,
   fill in their name.
3. Copy three values it shows you into Trace's settings and restart the API:

   ```
   SSO_SAML_NAME=Okta
   SSO_SAML_URL=https://example.okta.com/app/abc/sso/saml
   SSO_SAML_ISSUER=http://www.okta.com/abc
   SSO_SAML_CERT=MIID...
   ```

   The certificate goes on one line, without the BEGIN and END lines. While your provider changes to a new one, list both with a
   comma between.
4. The sign-in page now has **Continue with Okta**. People can also open Trace from the provider's own list of apps.

`PUBLIC_URL/v1/auth/sso/saml/metadata` is a file most providers can load in place of step 1. It works after step 3.

Trace trusts the email your provider sends and opens the Trace account with that email, so don't let people change their own email there
without confirming it. Leave assertion encryption off. If a sign-in is refused, the API's log says why, such as a wrong audience or
certificate.

`SSO_ALLOWED_DOMAINS` limits sign-in to your email domains. With `ALLOW_SIGNUP=false`, only people
who already have an account or invite can sign in this way. `scripts/fake-oidc.mjs` is a local
stand-in for Google and Microsoft, and `scripts/fake-saml.mjs` for a SAML provider. CI uses both.

