#!/usr/bin/env bash
# Adds a story lifecycle to the demo SHOP project (from seed-demo.sh): QA and dev subtasks,
# bugs found while testing (under the story, or linked as "found in"), and Jira-style links
# such as "blocks" and "duplicates". Usage: EMAIL=... PASSWORD=... scripts/seed-lifecycle.sh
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
item() { call POST /v1/projects/SHOP/items "$1" | jq -r .ref; }
link() { call POST "/v1/items/$1/links" "{\"label\":\"$2\",\"ref\":\"$3\"}" >/dev/null; }

# Pay by card (SHOP-2): dev and QA subtasks, then bugs QA found while testing it.
item '{"issueType":"Subtask","title":"Dev: call the 3-D Secure API","parentRef":"SHOP-2","status":"done"}' >/dev/null
item '{"issueType":"Subtask","title":"QA: write and run the card test cases","parentRef":"SHOP-2","status":"in_progress"}' >/dev/null
B1=$(item '{"type":"bug","title":"Expired card is charged instead of refused","parentRef":"SHOP-2","severity":"critical","priority":"urgent","status":"in_progress"}')
B2=$(item '{"type":"bug","title":"Card form loses the name on a 3-D Secure retry","parentRef":"SHOP-2","severity":"major","status":"todo"}')
item '{"type":"bug","title":"Decline message has a typo","parentRef":"SHOP-2","severity":"minor","status":"done"}' >/dev/null
# A bug found in Save cards, filed on its own and linked back to the story.
B4=$(item '{"type":"bug","title":"Saved card shows the first four digits","severity":"major","status":"todo"}')
link "$B4" "was found in" SHOP-3
B5=$(item '{"type":"bug","title":"Second card overwrites the first","severity":"major","status":"todo"}')
link "$B5" "was found in" SHOP-3
link "$B5" "duplicates" "$B4"
# Work that waits on other work.
link SHOP-8 blocks SHOP-2
link SHOP-8 blocks SHOP-3
link SHOP-6 "relates to" SHOP-5
link "$B2" "is caused by" SHOP-8
echo "Lifecycle added: open SHOP-1 (the epic) or SHOP-2 to see it."
