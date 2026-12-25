#!/usr/bin/env bash
# Checks the engine of the Mac app from nothing to signed in, and through a crash, a restart and an update.
#   apps/mac/e2e.sh <engine> <resources>
# On a Mac: apps/mac/e2e.sh Trace.app/Contents/MacOS/trace-engine Trace.app/Contents/Resources
# It uses a new, empty data folder and leaves nothing running. Postgres refuses to run as root.
# The tunnels are checked with a stand-in for cloudflared; REAL_TUNNEL=1 opens a real one for a moment instead.
set -euo pipefail
engine=$1 resources=$(cd "$2" && pwd) # whole, as the stand-in below runs elsewhere
data="$(mktemp -d)/Trace data" # a space, as in "Application Support"
out="$data.out"
pid=""
trap '[ -z "$pid" ] || kill "$pid" 2>/dev/null || true; wait 2>/dev/null || true; rm -rf "$(dirname "$data")"' EXIT

ok() { echo "ok   $1"; }
fail() { echo "FAIL $1"; cat "$out"; tail -n 15 "$data"/logs/*.log || true; exit 1; }
start() {
  : > "$out"
  "$engine" -resources "$resources" -data "$data" > "$out" 2>&1 &
  pid=$!
  for _ in $(seq 300); do
    grep -q '^READY' "$out" && { url=$(sed -n 's/^READY //p' "$out"); return; }
    kill -0 "$pid" 2>/dev/null || return 1
    sleep 0.2
  done
  return 1
}
stop() { kill "$pid"; wait "$pid" || fail "stops cleanly"; pid=""; }
status() { curl -s -o /dev/null -w '%{http_code}' "$@"; }
login() { status "$url/v1/auth/login" -H 'content-type: application/json' -d '{"email":"ada@example.com","password":"correct horse battery"}'; }
# Processes of this data folder, whatever they are called.
running() { ps -axww -o pid=,command= | grep -F "$data" | grep -vc -e grep -e e2e.sh || true; }

[ -n "${REAL_TUNNEL:-}" ] || export TRACE_TUNNEL_DNS=none # the stand-in's address is made up; the engine reads this as it starts
start || fail "starts from nothing"
ok "starts from nothing at $url"
curl -s "$url/" | grep -q 'Welcome to Trace' || fail "opens on the welcome page"
ok "opens on the welcome page"
curl -sf "$url/v1/auth/signup" -H 'content-type: application/json' \
  -d '{"email":"ada@example.com","name":"Ada","workspaceName":"Ada","password":"correct horse battery"}' > "$out.signup" || fail "makes the first account"
token=$(sed -n 's/^{"token":"\([^"]*\)".*/\1/p' "$out.signup")
[ -n "$token" ] || fail "signs in"
ok "makes the first account"
[ "$(status "$url/v1/auth/signup" -H 'content-type: application/json' -d '{"email":"eve@example.com","name":"Eve","workspaceName":"Eve","password":"correct horse battery"}')" = 403 ] || fail "refuses a second sign-up"
ok "refuses a second sign-up"
curl -s "$url/" | grep -q '<div id="root">' || fail "then opens the app"
[ "$(status "$url/board/anything")" = 200 ] || fail "opens an address inside the app"
[ "$(status "$url/assets/none.js")" = 404 ] || fail "says when a file is missing"
[ "$(status -H 'Host: evil.example' "$url/")" = 421 ] || fail "refuses other host names"
[ "$(status --path-as-is "$url/../api/package.json")" != 000 ] && ! curl -s --path-as-is "$url/../api/package.json" | grep -q '@trace/api' || fail "keeps to the web folder"
ok "serves the app and nothing else"
code=$(status --max-time 2 "$url/mqtt" -H 'Connection: Upgrade' -H 'Upgrade: websocket' -H 'Sec-WebSocket-Version: 13' -H 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==' -H 'Sec-WebSocket-Protocol: mqtt' || true)
[ "$code" = 101 ] || fail "opens live updates (got $code)"
ok "opens live updates"
ingest=$(sed -n 's/.*"ingestPort": \([0-9]*\).*/\1/p' "$data/settings.json")
[ "$(status "http://127.0.0.1:$ingest/health")" = 200 ] || fail "takes CI results"
ok "takes CI results"
{ "$engine" -resources "$resources" -data "$data" 2>&1 || true; } | grep -q 'already running' || fail "refuses to run twice"
ok "refuses to run twice"

# As the app does it, with the token of the first account.
json() { "$resources/node" -pe "JSON.parse(require('fs').readFileSync(0, 'utf8'))$1"; }
ws=$(json .workspace.id < "$out.signup")
call() { curl -s -X "$1" "$url/v1$2" -H "authorization: Bearer $token" -H "x-trace-workspace: $ws" -H 'content-type: application/json' ${3:+-d "$3"}; }
wait_for() { # seconds, text to look for, method and address
  local end=$(($(date +%s) + $1))
  until call GET "$3" | grep -q "$2"; do [ "$(date +%s)" -lt $end ] || return 1; sleep 0.5; done
}
call POST /projects '{"key":"SHOP","name":"Web shop"}' | grep -q '"key":"SHOP"' || fail "makes a project"
ok "makes a project"

call POST /projects/SHOP/cases '{"title":"Sign-in page","steps":[{"action":"Go to /","expected":"See \"Sign in\""}]}' | grep -q SHOP-TC-1 || fail "makes a test case"
run=$(call POST /projects/SHOP/browser-runs "{\"baseUrl\":\"$url\",\"caseRefs\":[\"SHOP-TC-1\"]}" | json .run)
wait_for 60 '"status":"passed"' "/runs/$run" || { call GET "/runs/$run"; fail "runs a browser test"; }
ok "runs a browser test, with no runner to set up"

if [ -z "${REAL_TUNNEL:-}" ]; then
  mkdir -p "$data/tools"
  cat > "$data/tools/cloudflared-2026.10.4" <<END
#!/bin/bash
exec -a "\$0" "$resources/node" -e 'const a = process.argv, v = (n) => a[a.indexOf(n) + 1];
require("http").createServer((q, r) => r.end(JSON.stringify({ hostname: "calm-fox.trycloudflare.com", to: v("--url") }))).listen(Number(v("--metrics").split(":")[1]), "127.0.0.1");' -- "\$@"
END
  chmod +x "$data/tools/cloudflared-2026.10.4"
fi
call GET /server/share | grep -q '"state":"off","control":true' || fail "is closed to other computers at first"
call PUT /server/share '{"on":true}' > /dev/null
wait_for 120 '"state":"ready"' /server/share || { call GET /server/share; fail "opens a share address"; }
if [ -n "${REAL_TUNNEL:-}" ]; then
  public=$(call GET /server/share | json .url)
  # Its name is in the DNS half a minute later. Asked before that, a Mac remembers there is none, so ask Cloudflare.
  host=${public#https://} ip=""
  for _ in $(seq 45); do ip=$(dig +short +time=2 +tries=1 @1.1.1.1 "$host" | grep -m 1 '^[0-9.]*$' || true); [ -n "$ip" ] && break; sleep 2; done
  [ -n "$ip" ] || fail "finds $host in the DNS"
  there="$host:443:$ip"
  for _ in $(seq 10); do [ "$(status --resolve "$there" "$public/v1/me")" = 401 ] && break; sleep 2; done
  [ "$(status --resolve "$there" "$public/v1/me")" = 401 ] || fail "opens at $public"
  [ "$(status --resolve "$there" "$public/v1/auth/signup" -H 'content-type: application/json' -d '{}')" = 403 ] || fail "makes no accounts through $public"
fi
call PUT /server/share '{"on":false}' > /dev/null
wait_for 20 '"state":"off"' /server/share || fail "closes it again"
ok "opens Trace to other computers and closes it again"
call PUT /server/webhook-tunnel '{"on":true}' > /dev/null
wait_for 60 '"state":"ready"' /projects/SHOP/repositories || { call GET /projects/SHOP/repositories; fail "opens the tunnel for GitHub"; }
ok "opens the tunnel for GitHub"

# One part dies.
api=$(sed -n 's/.*"\([0-9]*\)":"[^"]*\/node".*/\1/p' "$data/running.json")
kill -9 "$api"
for _ in $(seq 100); do sleep 0.2; [ "$(status "$url/v1/me")" != 502 ] && break; done
[ "$(login)" = 200 ] || fail "starts a part again when it dies"
ok "starts a part again when it dies"

stop
[ "$(running)" = 0 ] || fail "leaves nothing running"
ok "stops and leaves nothing running"
start || fail "starts again"
[ "$(login)" = 200 ] || fail "keeps the account"
ok "keeps the account after a restart"
wait_for 60 '"state":"ready"' /projects/SHOP/repositories || fail "opens the tunnel for GitHub again"
call GET /server/share | grep -q '"state":"off"' || fail "stays closed to other computers after a restart"
ok "opens the tunnel for GitHub again, and not the other one"

# The engine itself is killed: its parts are left behind, and the next start clears them.
kill -9 "$pid"; wait "$pid" 2>/dev/null || true
[ "$(running)" != 0 ] || fail "expected Postgres to be left behind"
start || fail "starts after a crash"
[ "$(login)" = 200 ] || fail "keeps the account after a crash"
ok "recovers from a crash"
stop

# An update that changes the database copies it first.
echo 0001_init.sql > "$data/schema-version"
start || fail "starts after an update"
[ -f "$data/database-before-update/PG_VERSION" ] || fail "copies the database before an update"
stop
ok "copies the database before an update"

mv "$data/settings.json" "$data/settings.away"
start && fail "refuses to start without its passwords"
grep -q 'put back a copy' "$out" || fail "says what is wrong"
pid=""
ok "never makes new passwords for an existing database"
