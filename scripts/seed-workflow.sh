#!/usr/bin/env bash
# Turns on workflow transitions in the demo SHOP project (from seed-demo.sh and seed-access.sh):
# work moves step by step, In review needs its subtasks done, and only QA (or an admin) can move
# a story to Done, once no bug found in it is open and its tests passed.
# Usage: EMAIL=... PASSWORD=... scripts/seed-workflow.sh
set -euo pipefail
API=${API:-http://localhost:3000}
EMAIL=${EMAIL:?the demo owner\'s email}
PASSWORD=${PASSWORD:?the demo owner password that seed-demo.sh printed}
TOKEN="" WS=""
call() {
  curl -fsS -X "$1" "$API$2" -H 'content-type: application/json' \
    ${TOKEN:+-H "authorization: Bearer $TOKEN"} ${WS:+-H "x-trace-workspace: $WS"} ${3:+-d "$3"}
}
TOKEN=$(call POST /v1/auth/login "{\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\"}" | jq -r .token)
WS=${WS_ID:-$(call GET /v1/me | jq -r '.workspaces[0].id')}
FLOW=$(call GET /v1/projects/SHOP/workflow/transitions)
id() { echo "$FLOW" | jq -r ".states[] | select(.name == \"$1\") | .id"; }
role() { call GET /v1/projects/SHOP/access | jq -r ".roles[] | select(.name == \"$1\") | .id"; }
BL=$(id Backlog) TD=$(id "To do") IP=$(id "In progress") IR=$(id "In review") DN=$(id Done)
QA=$(role QA) ADM=$(role Administrator)
call PUT /v1/projects/SHOP/workflow/transitions "$(jq -n --arg bl "$BL" --arg td "$TD" --arg ip "$IP" --arg ir "$IR" --arg dn "$DN" --arg qa "$QA" --arg adm "$ADM" '{
  enforced: true,
  transitions: [
    {from:$bl,to:$td},{from:$td,to:$bl},{from:$td,to:$ip},{from:$ip,to:$td},
    {from:$ip,to:$ir},{from:$ir,to:$ip},{from:$ir,to:$dn},{from:$dn,to:$ip}
  ],
  rules: {
    ($ir): {roles: [], checks: ["subtasks_done"]},
    ($dn): {roles: [$qa, $adm], checks: ["no_open_bugs", "tests_passed"]}
  }
}')" >/dev/null
echo "Transitions on in SHOP."
