#!/usr/bin/env bash
# Adds a team to a demo workspace (from seed-demo.sh) so project roles can be tried:
# a QA engineer, a developer, a product owner, a workspace viewer and a contractor, each with a password,
# their roles in SHOP, and a private PAY project that only some of them can see.
# Usage: EMAIL=... PASSWORD=... API=http://localhost:3000 scripts/seed-access.sh
set -euo pipefail
API=${API:-http://localhost:3000}
EMAIL=${EMAIL:?the demo owner\'s email}
PASSWORD=${PASSWORD:?the demo owner password that seed-demo.sh printed}
TEAM_PASSWORD=${TEAM_PASSWORD:-$(openssl rand -base64 18)}
TOKEN="" WS=""

call() {
  curl -fsS -X "$1" "$API$2" -H 'content-type: application/json' \
    ${TOKEN:+-H "authorization: Bearer $TOKEN"} ${WS:+-H "x-trace-workspace: $WS"} ${3:+-d "$3"}
}

S=$(call POST /v1/auth/login "{\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\"}")
TOKEN=$(echo "$S" | jq -r .token)
WS=${WS_ID:-$(call GET /v1/me | jq -r '.workspaces[0].id')}

person() { # person EMAIL NAME WORKSPACE_ROLE -> member id
  local r; r=$(call POST /v1/members "{\"email\":\"$1\",\"name\":\"$2\",\"role\":\"$3\"}")
  local invite; invite=$(echo "$r" | jq -r '.inviteToken // empty')
  [ -n "$invite" ] && call POST /v1/auth/accept-invite "{\"token\":\"$invite\",\"password\":\"$TEAM_PASSWORD\"}" >/dev/null
  echo "$r" | jq -r .id
}
PRIYA=$(person priya@example.com "Priya Shah" member)
SAM=$(person sam@example.com "Sam Lee" member)
ALEX=$(person alex@example.com "Alex Kim" member)
VIC=$(person vic@example.com "Vic Chen" viewer)

role_id() { # role_id PROJECT NAME
  call GET "/v1/projects/$1/access" | jq -r ".roles[] | select(.name == \"$2\") | .id"
}

# SHOP stays open; Priya tests, Sam builds, Alex is product owner with a role of his own.
call POST /v1/projects/SHOP/access/roles \
  '{"name":"Product owner","description":"Writes and prioritises stories, plans releases, reads tests.","permissions":["browse","create_items","edit_items","transition_items","manage_releases"]}' >/dev/null
call PUT "/v1/projects/SHOP/access/members/$PRIYA" "{\"roleId\":\"$(role_id SHOP QA)\"}" >/dev/null
call PUT "/v1/projects/SHOP/access/members/$SAM" "{\"roleId\":\"$(role_id SHOP Developer)\"}" >/dev/null
call PUT "/v1/projects/SHOP/access/members/$ALEX" "{\"roleId\":\"$(role_id SHOP 'Product owner')\"}" >/dev/null
call PUT "/v1/projects/SHOP/access/members/$VIC" "{\"roleId\":\"$(role_id SHOP Viewer)\"}" >/dev/null
call PUT /v1/projects/SHOP/access "{\"defaultRoleId\":\"$(role_id SHOP Viewer)\"}" >/dev/null

# PAY is private: only Sam (developer) and Priya (QA) are in it.
call POST /v1/projects '{"key":"PAY","name":"Payments platform"}' >/dev/null
call PUT /v1/projects/PAY/access '{"access":"private"}' >/dev/null
call PUT "/v1/projects/PAY/access/members/$SAM" "{\"roleId\":\"$(role_id PAY Developer)\"}" >/dev/null
call PUT "/v1/projects/PAY/access/members/$PRIYA" "{\"roleId\":\"$(role_id PAY QA)\"}" >/dev/null
call POST /v1/projects/PAY/items '{"type":"epic","title":"Card vault migration","status":"in_progress","priority":"high"}' >/dev/null
call POST /v1/projects/PAY/items '{"type":"story","title":"Tokenise stored cards","status":"todo","priority":"high","parentRef":"PAY-1"}' >/dev/null

# Contractors get in as a group, until next month. Vic is shut out of PAY by name.
NOOR=$(person noor@example.com "Noor Ahmed" member)
CONTRACTORS=$(call POST /v1/groups '{"name":"Contractors","description":"People from outside, for a while."}' | jq -r '.[] | select(.name == "Contractors") | .id')
call PUT "/v1/groups/$CONTRACTORS/members/$NOOR" >/dev/null
call PUT "/v1/projects/SHOP/access/groups/$CONTRACTORS" \
  "{\"roleId\":\"$(role_id SHOP Developer)\",\"expiresAt\":\"$(date -u -d '+30 days' +%FT23:59:59Z)\"}" >/dev/null
call PUT "/v1/projects/PAY/access/members/$VIC/block" >/dev/null

echo "Team added. Sign in as priya@example.com, sam@example.com, alex@example.com or vic@example.com with: $TEAM_PASSWORD"
