#!/usr/bin/env bash
# Checks install.sh the way a new person meets it: piped into sh, in an empty folder, with port
# 8080 already taken. Then runs it again, updates it to good and broken versions, and tries to break
# an existing install.
# Downloads the code from GitHub: set GH_TOKEN (while private), TRACE_REPO and TRACE_REF.
# CODE=dir uses that copy of the code instead. Needs Docker, curl and jq.
set -euo pipefail
script=$(cd "$(dirname "$0")/.." && pwd)/install.sh
work=$(mktemp -d)
name=trace-install-e2e
expect() { [ "$2" = "$3" ] && echo "ok: $1" || { echo "FAIL: $1 (got $2, want $3)"; exit 1; }; }
cleanup() {
  docker rm -f "$name-busy" >/dev/null 2>&1 || true
  [ ! -f "$work/$name/.env" ] || (cd "$work/$name" && docker compose down -v >/dev/null 2>&1) || true
  rm -rf "$work"
}
trap cleanup EXIT

[ -z "${CODE:-}" ] || cp -R "$CODE" "$work/$name"
rm -f "$work/$name/.env"
docker run -d --name "$name-busy" -p 127.0.0.1:8080:80 --entrypoint sleep postgres:17-alpine 3600 >/dev/null

cd "$work"
sh -s -- --yes --email owner@example.com --workspace 'Team "A" & co' --dir "$name" < "$script" | tee out.txt
cd "$name"
url=$(sed -n 's/^PUBLIC_URL=//p' .env)
password=$(sed -n 's/^  Password  //p' ../out.txt)
post() { curl -s -o ../body.json -w '%{http_code}' -X POST "$url/v1/auth/$1" -H 'content-type: application/json' -d "$2"; }
login() { post login "$(jq -n --arg p "$password" '{email: "owner@example.com", password: $p}')"; }

expect "a taken port is skipped" "$url" http://localhost:8081
expect "the app opens" "$(curl -s -o /dev/null -w '%{http_code}' "$url/")" 200
expect "the printed password signs in" "$(login)" 200
expect "the team name survives odd characters" "$(jq -r '.workspaces[0].name' ../body.json)" 'Team "A" & co'
expect "nobody else can sign up" "$(post signup '{"email":"x@example.com","name":"X","password":"long enough 1","workspaceName":"X"}')" 403
expect "no example password is left" "$(grep -c change-me .env || true)" 0
expect "every secret is made" "$(grep -cE '^(POSTGRES_PASSWORD|MQTT_SERVICE_PASSWORD|TRACE_SECRET_KEY)=[0-9a-f]{48,64}$' .env)" 3
expect ".env is private" "$(ls -l .env | cut -c1-10)" -rw-------
expect "ports open on this computer only" "$(docker compose ps --format json | jq -rs '[.[] | (if type == "array" then .[] else . end) | .Publishers[]? | select(.PublishedPort > 0) | .URL] | unique | join(",")')" 127.0.0.1
expect "every service runs" "$(docker compose ps --status running -q | wc -l | tr -d ' ')" 6

before=$(cksum < .env)
./install.sh --yes > ../again.txt || { cat ../again.txt; exit 1; }
expect "a second run keeps the settings" "$(cksum < .env)" "$before"
expect "and the account" "$(login)" 200
expect "and makes no new one" "$(grep -c Password ../again.txt || true)" 0

# An update that only adds to the database: backed up first, and the data is there after.
update() { ./install.sh --yes > ../update.txt 2>&1 && echo updated || echo failed; }
said() { grep -c "$1" ../update.txt || true; }
running() { docker inspect -f '{{.Image}}' "$(docker compose ps -q api)"; }
echo 'CREATE TABLE e2e_small (id int);' > db/migrations/29990101000000_e2e_small.sql
expect "a small update goes in" "$(update) $(login)" "updated 200"
expect "with a backup from just before it" "$(docker compose exec -T postgres pg_restore -l < "$(ls backups/*.dump)" | grep -c 'TABLE public \(accounts\|e2e_small\) ')" 1
good=$(running)

# A database change that fails, then a version that can't start: the old one keeps running.
echo 'CREATE TABLE e2e_half (id int); SELECT no_such_column;' > db/migrations/29990102000000_e2e_bad.sql
expect "a failing database change stops the update" "$(update) $(said 'The version you had is still running')" "failed 1"
expect "and nothing of it stays, and Trace still works" "$(docker compose exec -T postgres psql -U trace -d trace -tAc "SELECT to_regclass('e2e_half') IS NULL") $(login)" "t 200"
rm db/migrations/29990102000000_e2e_bad.sql
cp apps/api/src/main.ts ../main.ts
{ echo "if (process.env.PORT !== 'x') throw new Error('broken on purpose');"; cat ../main.ts; } > apps/api/src/main.ts
expect "a version that can't start is taken back" "$(update) $(said 'The version you had is running again')" "failed 1"
expect "and the one before works" "$([ "$(running)" = "$good" ] && echo same) $(login)" "same 200"
cp ../main.ts apps/api/src/main.ts
expect "and the next good one goes in" "$(update) $(login)" "updated 200"

mkdir ../other && cp -R . "../other/$name" && rm "../other/$name/.env"
expect "a folder with the same name is refused" "$("../other/$name/install.sh" --yes 2>&1 | grep -c 'another install named')" 1
expect "and the first install still works" "$(login)" 200

# The guide's other steps (docs/INSTALL.md): a teammate, a lost password, back up and restore.
login >/dev/null
token=$(jq -r .token ../body.json) ws=$(jq -r '.workspaces[0].id' ../body.json)
invite=$(curl -s "$url/v1/members" -H 'content-type: application/json' -H "authorization: Bearer $token" -H "x-trace-workspace: $ws" \
  -d '{"email":"mate@example.com","name":"Mate","role":"member"}' | jq -r .inviteToken)
expect "a teammate accepts an invite" "$(post accept-invite "{\"token\":\"$invite\",\"password\":\"their password\"}")" 200
expect "and signs in" "$(post login '{"email":"mate@example.com","password":"their password"}')" 200

old=$password
password=$(./install.sh --yes --reset-password Owner@example.com | sed -n 's/^  Password  //p')
expect "a reset password signs in" "$(login)" 200
expect "the old one doesn't" "$(post login "{\"email\":\"owner@example.com\",\"password\":\"$old\"}")" 401
expect "and old sessions end" "$(curl -s -o /dev/null -w '%{http_code}' "$url/v1/me" -H "authorization: Bearer $token")" 401
expect "an unknown email is refused" "$(./install.sh --yes --reset-password nobody@example.com 2>&1 | grep -c 'nobody here has')" 1

docker compose exec -T postgres pg_dump -U trace -Fc trace > ../trace.dump
cp .env ../trace.env
docker compose down -v >/dev/null 2>&1
rm .env
cp ../trace.env .env && chmod 600 .env
docker compose up -d --wait postgres
docker compose exec -T postgres pg_restore -U trace -d trace < ../trace.dump
./install.sh --yes > ../restored.txt || { cat ../restored.txt; exit 1; }
expect "a restored backup signs in" "$(login)" 200

# Its own domain with https (docs/SELF-HOSTING.md). For localhost, Caddy signs the certificate itself.
printf 'TRACE_DOMAIN=localhost\nCOMPOSE_PROFILES=https\n' >> .env
./install.sh --yes > ../https.txt || { cat ../https.txt; exit 1; }
url=https://localhost
curl() { command curl -k --retry 10 --retry-all-errors --retry-delay 1 "$@"; }
expect "it opens over https" "$(curl -s -o /dev/null -w '%{http_code}' "$url/")" 200
expect "and signs in there" "$(login)" 200
expect "and http goes to https" "$(curl -s -o /dev/null -w '%{redirect_url}' http://localhost/)" https://localhost/
echo "install.sh works"
