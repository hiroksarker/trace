#!/usr/bin/env bash
# Checks sign-up with approval (ALLOW_SIGNUP=approval) on a new server: prove the email, ask, wait, get a yes or a no.
# Makes a database of its own beside the one in DATABASE_URL, and starts the built API on it. Sends no email: it reads
# the link from the queue the notifier sends from.
#
#   DATABASE_URL=postgres://trace:trace@localhost:5432/trace scripts/signup-e2e.sh
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
port=${PORT:-3010}
base=${DATABASE_URL:?set DATABASE_URL}
name=signup_e2e_$$
db="${base%/*}/$name"
psql -q "$base" -c "CREATE DATABASE $name"
log=$(mktemp)
(cd "$here/../apps/api" && exec env PORT="$port" DATABASE_URL="$db" ALLOW_SIGNUP=approval SMTP_URL=smtp://localhost:1 PUBLIC_URL=https://trace.example.com \
  TRACE_LICENCE_PUBLIC_KEY="$(node -e 'console.log(require("crypto").generateKeyPairSync("ed25519").publicKey.export({format:"der",type:"spki"}).toString("base64"))')" \
  node dist/main.js > "$log" 2>&1) &
api=$!
done_with() { kill "$api" 2>/dev/null || true; wait "$api" 2>/dev/null || true; psql -q "$base" -c "DROP DATABASE IF EXISTS $name WITH (FORCE)"; }
trap done_with EXIT
for _ in $(seq 60); do curl -sf "localhost:$port/health" >/dev/null && break; sleep 0.5; done
curl -sf "localhost:$port/health" >/dev/null || { tail -n 30 "$log"; exit 1; }

failed=0
expect() { if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1: got '$2', expected '$3'"; failed=1; fi; }
# api METHOD PATH [BODY] prints the answer, then its status on the last line.
api() { curl -s -w '\n%{http_code}' -X "$1" "localhost:$port/v1$2" -H 'content-type: application/json' ${TOKEN:+-H "authorization: Bearer $TOKEN"} ${WS:+-H "x-trace-workspace: $WS"} ${3:+-d "$3"}; }
status() { api "$@" | tail -n 1; }
body() { api "$@" | sed '$d'; }
sql() { psql -qtA "$db" -c "$1"; }
mails() { sql "SELECT count(*) FROM account_emails WHERE to_email = '$1' AND subject LIKE '$2%'"; }
link_for() { sql "SELECT substring(body from '#signup=(\S+)') FROM account_emails WHERE to_email = '$1' AND subject LIKE 'Confirm%' ORDER BY created_at DESC LIMIT 1"; }
wait_mail() { for _ in $(seq 40); do [ "$(mails "$1" "$2")" -ge 1 ] && return; sleep 0.1; done; }
finish() { echo "{\"token\":\"$1\",\"name\":\"$2\",\"password\":\"correct horse battery\",\"workspaceName\":\"$3\",\"note\":\"To test our shop\"}"; }
TOKEN="" WS=""

owner=$(body POST /auth/signup '{"email":"olga@example.com","name":"Olga","password":"correct horse battery","workspaceName":"Host"}')
OWNER=$(echo "$owner" | jq -r .token) HOST=$(echo "$owner" | jq -r .workspace.id)
expect "the first account needs no approval" "$(echo "$owner" | jq -r .workspace.name)" Host
expect "nobody else can sign up the open way" "$(status POST /auth/signup '{"email":"eve@example.com","name":"Eve","password":"correct horse battery","workspaceName":"Eve"}')" 403
expect "the sign-in page is told people may ask" "$(body GET /auth/sso | jq .register)" true

expect "someone new gives their email" "$(status POST /auth/register '{"email":"Nina@example.com"}')" 200
wait_mail nina@example.com Confirm
LINK=$(link_for nina@example.com)
expect "asking again at once answers the same" "$(status POST /auth/register '{"email":"nina@example.com"}')" 200
sleep 0.5
expect "and sends no second email" "$(mails nina@example.com Confirm)" 1
expect "an email with an account gets the same answer" "$(status POST /auth/register '{"email":"olga@example.com"}')" 200
wait_mail olga@example.com 'You already'
expect "and an email that has no sign-up link" "$(mails olga@example.com 'You already') $(mails olga@example.com Confirm)" "1 0"
expect "a made-up link does nothing" "$(status POST /auth/register/finish "$(finish trc_made_up_token Eve Eve)")" 401
expect "the link says whose it is" "$(body POST /auth/register/link "{\"token\":\"$LINK\"}" | jq -r .email)" nina@example.com
NINA=$(body POST /auth/register/finish "$(finish "$LINK" Nina "Nina Ltd")" | jq -r .token)
expect "the link works once" "$(status POST /auth/register/finish "$(finish "$LINK" Nina "Nina Ltd")")" 401
expect "the owner hears about it by email" "$(mails olga@example.com 'Nina asks')" 1

TOKEN=$NINA
ID=$(body GET /me | jq -r .account.id)
expect "she waits, in no workspace" "$(body GET /access-request | jq -r '"\(.request.status) \(.decides)"') $(body GET /me | jq '.workspaces | length')" "waiting false 0"
expect "she can't make a workspace" "$(status POST /workspaces '{"name":"Mine"}')" 403
expect "nor open someone else's" "$(WS=$HOST status GET /projects)" 403
expect "nor read who asked" "$(status GET /access-requests)" 403
expect "nor approve herself" "$(status POST "/access-requests/$ID/approve")" 403
expect "nor ask twice" "$(status POST /access-request '{"workspaceName":"Again"}')" 409

TOKEN=$OWNER
expect "the owner is told one is waiting, and she isn't" "$(body GET /access-request | jq .waiting) $(TOKEN=$NINA body GET /access-request | jq .waiting)" "1 0"
PAT=$(body POST /tokens '{"name":"script","kind":"personal"}' | jq -r .token)
expect "a token of the owner's can't approve" "$(TOKEN=$PAT status POST "/access-requests/$ID/approve")" 403
expect "the owner sees the request" "$(body GET /access-requests | jq -r '.[0] | "\(.email) \(.workspaceName) \(.note)"')" "nina@example.com Nina Ltd To test our shop"
expect "the owner refuses, then changes their mind" "$(status POST "/access-requests/$ID/refuse") $(status POST "/access-requests/$ID/refuse") $(status POST "/access-requests/$ID/approve") $(status POST "/access-requests/$ID/approve")" "200 409 200 409"
expect "she gets an email with the yes" "$(mails nina@example.com 'You can use')" 1
expect "the owner can't see into her workspace" "$(body GET /me | jq '.workspaces | length')" 1

TOKEN=$NINA
expect "she owns her workspace" "$(body GET /me | jq -r '.workspaces[0] | "\(.name) \(.role)"')" "Nina Ltd owner"
expect "her free month starts on approval, not with the owner's" "$(sql "SELECT trial_ends_at > now() + interval '27 days' FROM workspaces WHERE name = 'Nina Ltd'")" t
expect "she still can't approve anyone" "$(status GET /access-requests)" 403

sql "INSERT INTO signups (email, token_hash, expires_at) SELECT 'x' || n || '@example.com', 'x' || n, now() FROM generate_series(1, 100) n"
expect "a flood of sign-ups stops" "$(TOKEN="" status POST /auth/register '{"email":"late@example.com"}')" 429
[ "$failed" = 0 ] && echo "sign-up with approval works"
exit "$failed"
