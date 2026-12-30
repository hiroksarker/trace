#!/usr/bin/env bash
# Fills out the demo workspace for the pictures in docs/guide: run after seed-demo.sh, seed-access.sh,
# seed-docs.sh, seed-cases.sh and seed-lifecycle.sh. Adds two finished sprints with reviews and a
# retrospective, a Product Goal, story points, components, due dates, more epics for the roadmap, custom
# fields and checklists, a QA board, comments and work logs, a test plan with runs, custom result
# statuses, automation rules, chat apps, an AI evaluation, a release with approvers and a project plan.
# Everything is made up. Usage:
#   EMAIL=... PASSWORD=... TEAM_PASSWORD=... DATABASE_URL=... scripts/seed-guide.sh
# With the stand-ins from scripts/fake-*.mjs running it also connects Jira, TestRail, GitHub and an AI key:
#   JIRA_SITE=http://localhost:4030 TR_SITE=http://localhost:4040 HOOKS=http://localhost:4060 GH=1 AI_KEY=sk-ant-smoke-test-key-000001 SHOP_SITE=http://localhost:4050
set -euo pipefail
API=${API:-http://localhost:3000}
EMAIL=${EMAIL:?the demo owner\'s email}
PASSWORD=${PASSWORD:?the demo owner password that seed-demo.sh printed}
TEAM_PASSWORD=${TEAM_PASSWORD:?the team password that seed-access.sh printed}
: "${DATABASE_URL:?needed to date the finished sprints in the past}"
TOKEN="" WS=""
call() {
  curl -fsS -X "$1" "$API$2" -H 'content-type: application/json' \
    ${TOKEN:+-H "authorization: Bearer $TOKEN"} ${WS:+-H "x-trace-workspace: $WS"} ${3:+-d "$3"} ||
    { echo "failed: $1 $2 ${3:-}" >&2; return 1; }
}
login() { TOKEN='' WS='' call POST /v1/auth/login "{\"email\":\"$1\",\"password\":\"$2\"}" | jq -r .token; }
TOKEN=$(login "$EMAIL" "$PASSWORD")
WS=$(call GET /v1/me | jq -r '.workspaces[0].id')
PRIYA_T=$(login priya@example.com "$TEAM_PASSWORD") SAM_T=$(login sam@example.com "$TEAM_PASSWORD") ALEX_T=$(login alex@example.com "$TEAM_PASSWORD")
MEMBERS=$(call GET /v1/members)
who() { echo "$MEMBERS" | jq -r ".[] | select(.email == \"$1\") | .id"; }
ME=$(who "$EMAIL") PRIYA=$(who priya@example.com) SAM=$(who sam@example.com) ALEX=$(who alex@example.com)
day() { date -u -d "$1 days" +%F; }
db() { psql -q "$DATABASE_URL" -v ON_ERROR_STOP=1 -v ws="$WS" "$@"; }
item() { call POST /v1/projects/SHOP/items "$1" | jq -r .ref; }
edit() { call PATCH "/v1/items/$1" "$2" >/dev/null; }

# Components, with leads.
for c in "Payments:$SAM:Cards, charges and refunds" "Cart:$SAM:Basket, totals and discounts" "Accounts:$ALEX:Sign-in, guests and saved cards" "Notifications:$PRIYA:Emails to shoppers"; do
  IFS=: read -r name lead about <<<"$c"
  call POST /v1/projects/SHOP/components "{\"name\":\"$name\",\"leadId\":\"$lead\",\"description\":\"$about\"}" >/dev/null
done

# The Product Goal, then two finished sprints before Sprint 7.
call POST /v1/projects/SHOP/product-goals '{"statement":"Shoppers finish checkout on their phone in under a minute","measure":"Median mobile checkout time under 60 seconds, measured weekly"}' >/dev/null
SPRINTS=$(call GET /v1/projects/SHOP | jq -c .sprints)
S7=$(echo "$SPRINTS" | jq -r '.[] | select(.name == "Sprint 7") | .id')
db <<SQL
UPDATE sprints SET state = 'future' WHERE id = '$S7';
SQL
# The teams behind the sprint reports, set up before the sprints so each kept report has them.
team() { call POST /v1/projects/SHOP/teams "$1" | jq -r .id; }
WEB=$(team "{\"name\":\"Web\",\"members\":[\"$SAM\",\"$ME\"],\"setAside\":true}")
team "{\"name\":\"Mobile\",\"members\":[\"$ALEX\"],\"capacity\":10}" >/dev/null
team "{\"name\":\"QA\",\"members\":[\"$PRIYA\"],\"matchBy\":\"qa\"}" >/dev/null
CARRIED=()
past() { # past NAME GOAL OUTCOME REVIEW DAYS_AGO_END TITLE:POINTS:done|open[:ALEX][:qa]...
  local name=$1 goal=$2 outcome=$3 review=$4 ago=$5; shift 5
  local id; id=$(call POST /v1/projects/SHOP/sprints "{\"name\":\"$name\",\"future\":true}" | jq -r .id)
  local open=() i title points state who qa ref
  for ref in "${CARRIED[@]}"; do edit "$ref" "{\"sprintId\":\"$id\"}"; open+=("$ref:open"); done
  for i in "$@"; do
    IFS=: read -r title points state who qa <<<"$i"
    ref=$(item "{\"type\":\"task\",\"title\":\"$title\",\"sprintId\":\"$id\",\"storyPoints\":$points,\"assigneeId\":\"$([ "$who" = ALEX ] && echo "$ALEX" || echo "$SAM")\"${qa:+,\"qaAssigneeId\":\"$PRIYA\"}}")
    open+=("$ref:$state")
  done
  call POST "/v1/projects/SHOP/sprints/$id/start" "{\"goal\":\"$goal\"}" >/dev/null
  CARRIED=()
  for i in "${open[@]}"; do if [ "${i#*:}" = done ]; then edit "${i%%:*}" '{"status":"done"}'; else CARRIED+=("${i%%:*}"); fi; done
  call POST "/v1/projects/SHOP/sprints/$id/complete" "{\"moveTo\":\"$S7\",\"goalOutcome\":\"$outcome\",\"reviewNotes\":\"$review\"}" >/dev/null
  psql -q "$DATABASE_URL" -c "UPDATE sprints SET starts_on = current_date - $((ago + 14)), ends_on = current_date - $ago, started_at = now() - interval '$((ago + 14)) days', completed_at = now() - interval '$ago days', created_at = now() - interval '$((ago + 16)) days' WHERE id = '$id'"
  # Its kept report, with those dates.
  call POST "/v1/projects/SHOP/sprint-reports/$id/rebuild" >/dev/null
  psql -q "$DATABASE_URL" -c "UPDATE sprint_reports SET created_at = now() - interval '$ago days' WHERE sprint_id = '$id'"
  LAST=$id
}
past "Sprint 5" "Shoppers see their total before paying" met "Support asked for the tax line to be clearer." 19 \
  "Show tax in the cart:3:done" "Keep the cart after signing in:5:done:ALEX:qa" "Cart loads in under a second:5:done::qa" "Empty cart page:2:done:ALEX" "Quantity picker:3:done" "Undo removing an item:2:open:ALEX"
call POST "/v1/projects/SHOP/sprints/$LAST/retro" '{"wentWell":"Pairing on the cart sped up reviews.","improve":"Stories arrived without criteria.","actions":"Write criteria before sprint planning","actionsTo":"backlog"}' >/dev/null
past "Sprint 6" "Shoppers can pay by card on staging" partly "The demo worked. 3-D Secure still needs a test bank." 5 \
  "Card form on staging:5:done::qa" "Hosted fields for card numbers:8:done::qa" "Charge webhook:3:done" "Sign in with a fingerprint:5:done:ALEX" "Receipt page:3:done" "Card form in dark mode:2:open"
call POST "/v1/projects/SHOP/sprints/$LAST/retro" '{"wentWell":"QA joined refinement, so fewer questions came back.","improve":"CI took 20 minutes at the end of the sprint.","actions":"Split the slow end-to-end suite\nAgree test cards with the bank earlier","actionsTo":"backlog"}' >/dev/null

# People, points, components, dates and descriptions on the running sprint's work.
edit SHOP-2 "{\"storyPoints\":8,\"components\":[\"Payments\"],\"assigneeId\":\"$SAM\",\"qaAssigneeId\":\"$PRIYA\",\"dueDate\":\"$(day 2)\",\"labels\":[\"checkout\",\"cards\"],\"estimate\":\"3d\",\"description\":\"Shoppers pay with a credit or debit card without leaving the checkout page.\n\n**Why now:** a third of shoppers leave at the payment step.\n\n- Card number, expiry and CVC on one screen\n- Errors say what to do next\n- Works with a keyboard and a screen reader\n\n- [x] Copy agreed with support\n- [ ] Test cards shared with QA\"}"
edit SHOP-3 "{\"storyPoints\":5,\"components\":[\"Accounts\",\"Payments\"],\"assigneeId\":\"$SAM\",\"qaAssigneeId\":\"$PRIYA\",\"dueDate\":\"$(day 5)\",\"description\":\"Returning shoppers pick a saved card instead of typing it again.\"}"
edit SHOP-4 "{\"storyPoints\":3,\"components\":[\"Cart\"],\"assigneeId\":\"$ALEX\",\"dueDate\":\"$(day -2)\",\"description\":\"Marketing runs a code most weeks. Shoppers enter it in the cart.\"}"
edit SHOP-5 "{\"storyPoints\":3,\"components\":[\"Notifications\"],\"assigneeId\":\"$PRIYA\"}"
edit SHOP-6 "{\"storyPoints\":5,\"components\":[\"Accounts\"],\"dueDate\":\"$(day 0)\",\"description\":\"First-time shoppers pay without making an account.\"}"
edit SHOP-7 '{"components":["Payments"]}'
edit SHOP-8 "{\"storyPoints\":2,\"components\":[\"Payments\"],\"assigneeId\":\"$ME\",\"dueDate\":\"$(day -1)\"}"
edit SHOP-11 "{\"components\":[\"Cart\"],\"assigneeId\":\"$ME\",\"sprintId\":\"$S7\",\"storyPoints\":2,\"dueDate\":\"$(day 1)\"}"
edit SHOP-12 "{\"components\":[\"Payments\"],\"assigneeId\":\"$SAM\",\"sprintId\":\"$S7\",\"storyPoints\":3}"
edit SHOP-16 "{\"storyPoints\":1,\"assigneeId\":\"$ALEX\"}"
edit SHOP-18 "{\"storyPoints\":1,\"assigneeId\":\"$ALEX\",\"dueDate\":\"$(day 9)\"}"
edit SHOP-19 "{\"storyPoints\":5,\"components\":[\"Payments\"],\"assigneeId\":\"$SAM\",\"qaAssigneeId\":\"$PRIYA\",\"dueDate\":\"$(day 6)\"}"
for n in 13 14 15 17; do edit "SHOP-$n" '{"storyPoints":2}'; done
call POST "/v1/projects/SHOP/sprints/$S7/start" "{\"goal\":\"Shoppers can pay by card and save it for next time\",\"startsOn\":\"$(day -4)\",\"endsOn\":\"$(day 10)\"}" >/dev/null
S8=$(call POST /v1/projects/SHOP/sprints '{"name":"Sprint 8","future":true}' | jq -r .id)
item "{\"type\":\"story\",\"title\":\"Remember the last delivery address\",\"storyPoints\":3,\"sprintId\":\"$S8\",\"assigneeId\":\"$ALEX\"}" >/dev/null
item "{\"type\":\"task\",\"title\":\"Bigger buttons on small phones\",\"storyPoints\":2,\"sprintId\":\"$S8\",\"assigneeId\":\"$ALEX\"}" >/dev/null

# What a sprint report has to tell apart: a production bug and a request that came in after the start.
item "{\"type\":\"bug\",\"title\":\"Receipts show the wrong time zone\",\"severity\":\"major\",\"labels\":[\"production\"],\"storyPoints\":1,\"sprintId\":\"$S7\",\"assigneeId\":\"$SAM\",\"status\":\"done\"}" >/dev/null
item "{\"type\":\"task\",\"title\":\"Summer sale banner\",\"storyPoints\":2,\"sprintId\":\"$S7\",\"assigneeId\":\"$SAM\"}" >/dev/null
call PUT "/v1/projects/SHOP/sprint-reports/$S7/teams/$WEB" '{"notes":"Sam is away on Friday. 3-D Secure waits for test cards from the bank."}' >/dev/null

# The roadmap: more epics, each with a few stories.
RELS=$(call GET /v1/projects/SHOP | jq -c .releases)
R20=$(echo "$RELS" | jq -r '.[] | select(.name == "2.0") | .id') R21=$(echo "$RELS" | jq -r '.[] | select(.name == "2.1") | .id')
edit SHOP-1 "{\"startDate\":\"$(day -30)\",\"dueDate\":\"$(day 40)\"}"
epic() { # epic TITLE START DUE RELEASE STATUS STORY:STATUS...
  local e title status; e=$(item "{\"type\":\"epic\",\"title\":\"$1\",\"startDate\":\"$(day "$2")\",\"dueDate\":\"$(day "$3")\",\"releaseId\":\"$4\",\"status\":\"$5\"}"); shift 5
  for s in "$@"; do IFS=: read -r title status <<<"$s"; item "{\"type\":\"story\",\"title\":\"$title\",\"parentRef\":\"$e\",\"status\":\"$status\"}" >/dev/null; done
  echo "$e"
}
E2=$(epic "Order tracking" 10 75 "$R21" todo "Show where a parcel is:todo" "Email when a parcel ships:backlog" "Map of the delivery:backlog")
E3=$(epic "Faster product pages" -45 -3 "$R20" in_progress "Smaller product pictures:done" "Load reviews last:done" "Cache prices for a minute:in_progress")
E4=$(epic "Gift cards" 45 110 "$R21" backlog "Buy a gift card:backlog" "Pay with a gift card:backlog")
call POST "/v1/items/SHOP-1/links" "{\"label\":\"blocks\",\"ref\":\"$E4\"}" >/dev/null

# Custom fields, checklists, resolutions, a WIP limit, issue types and a QA board.
call PUT /v1/projects/SHOP/fields '{"fields":[{"name":"Customer impact","kind":"select","options":["Low","Medium","High"]},{"name":"Browser","kind":"multi","options":["Chrome","Safari","Firefox","Edge"]},{"name":"Design link","kind":"url"}]}' >/dev/null
call PUT /v1/projects/SHOP/checklists '{"checklists":[{"name":"Definition of Ready","items":["Acceptance criteria written","Sized by the team","Design agreed"],"itemTypes":["Story"]},{"name":"Definition of Done","items":["Code reviewed","Tests pass in CI","Docs updated"],"itemTypes":["Story"]}]}' >/dev/null
edit SHOP-2 '{"fields":{"Customer impact":"High","Browser":["Chrome","Safari"]}}'
for l in "Acceptance criteria written" "Sized by the team" "Design agreed"; do call PUT /v1/items/SHOP-2/checks "{\"checklist\":\"Definition of Ready\",\"text\":\"$l\",\"done\":true}" >/dev/null; done
call PUT /v1/items/SHOP-2/checks '{"checklist":"Definition of Done","text":"Code reviewed","done":true}' >/dev/null
call PUT /v1/projects/SHOP/work-settings '{"personWipLimit":4}' >/dev/null
call PUT /v1/projects/SHOP/issue-types "$(call GET /v1/projects/SHOP/issue-types | jq '{types: ([.[] | {id, name, base, subtask}] + [{name: "QA Subtask", base: "task", subtask: true}, {name: "Customer Ask", base: "story", subtask: false}])}')" >/dev/null
STATES=$(call GET /v1/projects/SHOP/workflow)
st() { echo "$STATES" | jq -r ".[] | select(.stage == \"$1\") | .name" | head -1; }
call POST /v1/projects/SHOP/boards "{\"name\":\"QA board\",\"query\":\"type IN (story, bug)\",\"columns\":[{\"name\":\"Waiting\",\"states\":[\"$(st todo)\"]},{\"name\":\"Being built\",\"states\":[\"$(st in_progress)\"]},{\"name\":\"Testing\",\"states\":[\"$(st in_review)\"]},{\"name\":\"Shipped\",\"states\":[\"$(st done)\"]}]}" >/dev/null

# Conversation on the main story: comments, a reply, a reaction, work logged and a file.
C1=$(TOKEN=$PRIYA_T call POST /v1/items/SHOP-2/comments "{\"body\":\"The 3-D Secure window never opens on staging for the test card ending 3184. Filed as a bug. @[Sam Lee](user:$SAM) can you look?\"}" | jq -r .id)
TOKEN=$SAM_T call POST /v1/items/SHOP-2/comments "{\"body\":\"Found it: the challenge address is blocked by our content policy. Fix is in review.\",\"parentId\":\"$C1\"}" >/dev/null
TOKEN=$ALEX_T call PUT "/v1/items/SHOP-2/comments/$C1/reactions" '{"emoji":"👍","on":true}' >/dev/null
TOKEN=$SAM_T call POST /v1/items/SHOP-2/worklogs '{"time":"6h","note":"Gateway client"}' >/dev/null
TOKEN=$SAM_T call POST /v1/items/SHOP-2/worklogs '{"time":"3h 30m","note":"Card form errors"}' >/dev/null
printf 'card,result\n4242 4242 4242 4242,paid\n4000 0000 0000 0002,declined\n' |
  curl -fsS -X POST "$API/v1/items/SHOP-2/attachments?name=test-cards.csv&type=text/csv" -H "authorization: Bearer $TOKEN" -H "x-trace-workspace: $WS" -H 'content-type: application/octet-stream' --data-binary @- >/dev/null
TOKEN=$ALEX_T call POST /v1/items/SHOP-8/comments "{\"body\":\"@[Maya Torres](user:$ME) does the new SDK need a new contract?\"}" >/dev/null
TOKEN=$SAM_T edit SHOP-11 '{"priority":"urgent"}'
for r in SHOP-2 SHOP-4; do call PUT "/v1/items/$r/star" >/dev/null; done

# Release 2.0's page: dates, driver, approvers and related work.
call PATCH "/v1/projects/SHOP/releases/$R20" "{\"startDate\":\"$(day -30)\",\"stage\":\"testing\",\"driverId\":\"$ALEX\",\"description\":\"Card payments, saved cards and guest checkout.\",\"sectionTitle\":\"Rollout plan\",\"sectionBody\":\"1. 5% of shoppers on Monday\\n2. 50% on Wednesday if errors stay under 1%\\n3. Everyone on Friday\"}" >/dev/null
for u in $PRIYA $ALEX; do call POST "/v1/releases/$R20/approvers" "{\"userId\":\"$u\"}" >/dev/null; done
TOKEN=$ALEX_T call PUT "/v1/releases/$R20/approval" '{"status":"approved","note":"Scope is what we agreed."}' >/dev/null
call POST "/v1/releases/$R20/links" '{"url":"https://example.com/checkout-design","title":"Checkout design","category":"Designs"}' >/dev/null

# TestRail-style plan and the project's own result statuses.
call POST /v1/projects/SHOP/result-statuses '{"name":"Flaky","color":"#b45309","countsAs":"retest"}' >/dev/null
call POST /v1/projects/SHOP/result-statuses '{"name":"Expected failure","color":"#64748b","countsAs":"passed"}' >/dev/null
RULES=$(call GET /v1/projects/SHOP/case-rules)
call PUT /v1/projects/SHOP/case-rules "$(echo "$RULES" | jq -c '.approvedOnlyInRuns = false')" >/dev/null
PLAN=$(call POST /v1/projects/SHOP/plans "{\"name\":\"Release 2.0 browsers\",\"releaseId\":\"$R20\",\"runs\":[{\"name\":\"Chrome on desktop\",\"scope\":\"feature\",\"feature\":\"Checkout\",\"assignTo\":\"$PRIYA\"},{\"name\":\"Safari on iPhone\",\"scope\":\"feature\",\"feature\":\"Checkout\",\"assignTo\":\"$ME\"}]}")
PR=$(echo "$PLAN" | jq -r '.runs[0].ref')
call POST "/v1/runs/$PR/results/bulk" '{"caseRefs":["SHOP-TC-1","SHOP-TC-2","SHOP-TC-3","SHOP-TC-4"],"status":"passed"}' >/dev/null 2>&1 ||
  for c in 1 2 3 4; do call POST "/v1/runs/$PR/results" "{\"caseRef\":\"SHOP-TC-$c\",\"status\":\"passed\"}" >/dev/null; done

# An AI feature's evaluation, and automation rules from the library.
HERE=$(cd "$(dirname "$0")/.." && pwd)
call POST /v1/projects/SHOP/ai-evals "$(jq -c --arg r "$R20" '{evaluation: ., releaseId: $r}' "$HERE/examples/ai-eval/returns-assistant.ai-eval.json")" >/dev/null
call GET /v1/automation/library | jq -c '.rules[] | select(.needsApp | not) | .rule + {projects: ["SHOP"]}' | head -6 | while read -r rule; do call POST /v1/automation/rules "$rule" >/dev/null; done
RULE=$(call GET /v1/automation/rules | jq -r '.[] | select(.name == "Critical bugs are urgent") | .id')
BUG=$(call GET '/v1/search?q=severity%20%3D%20critical' | jq -r '.items[0].ref')
call POST "/v1/automation/rules/$RULE/run" "{\"ref\":\"$BUG\"}" >/dev/null

if [ -n "${HOOKS:-}" ]; then
  A=$(call POST /v1/apps/installs "{\"appId\":\"slack\",\"name\":\"#qa-bugs\",\"url\":\"$HOOKS/slack\",\"events\":[\"defect.created\",\"test_run.completed\"],\"projects\":[\"SHOP\"]}" | jq -r .id)
  call POST "/v1/apps/installs/$A/test" >/dev/null
  call POST /v1/apps/installs "{\"appId\":\"webhook\",\"name\":\"Release dashboard\",\"url\":\"$HOOKS/release\",\"events\":[\"test_run.completed\"]}" >/dev/null
fi
# Shared steps, a case that repeats for a table of cards, and a run part way through it.
SIGN_IN=$(call POST /v1/projects/SHOP/shared-steps '{"title":"Sign in as a shopper","steps":[{"action":"Open the shop and choose Sign in","expected":"The sign-in page opens"},{"action":"Sign in with a shopper account","data":"ann@example.com","expected":"The shopper'"'"'s name is in the header"}]}' | jq -r .id)
FILL=$(call POST /v1/projects/SHOP/shared-steps '{"title":"Fill a cart","steps":[{"action":"Add two T-shirts to the cart","expected":"The cart shows 2"},{"action":"Open the cart","expected":"The total is the price of both"}]}' | jq -r .id)
use() { echo "{\"action\":\"$1\",\"shared\":\"$2\",\"part\":0}"; }
CARDS=$(call POST /v1/projects/SHOP/cases "{\"title\":\"Pay with each card we accept\",\"feature\":\"Checkout\",\"priority\":\"high\",\"itemRefs\":[\"SHOP-2\"],\"objective\":\"Every card works, and a refused card says why.\",\"steps\":[$(use 'Sign in' "$SIGN_IN"),$(use 'Fill a cart' "$FILL"),{\"action\":\"Pay with a {card} card\",\"data\":\"{number}\",\"expected\":\"{result}\"}],\"dataTable\":{\"columns\":[\"card\",\"number\",\"result\"],\"rows\":[[\"Visa\",\"4242 4242 4242 4242\",\"The order is placed\"],[\"Mastercard\",\"5555 5555 5555 4444\",\"The order is placed\"],[\"American Express\",\"3782 822463 10005\",\"The order is placed\"],[\"expired Visa\",\"4000 0000 0000 0069\",\"“This card has expired” shows\"]]}}" | jq -r .ref)
call POST /v1/projects/SHOP/cases "{\"title\":\"Order again from past orders\",\"feature\":\"Accounts\",\"steps\":[$(use 'Sign in' "$SIGN_IN"),{\"action\":\"Open Past orders and choose Order again\",\"expected\":\"The cart holds the same items\"}]}" >/dev/null
CARD_RUN=$(call POST /v1/projects/SHOP/runs "{\"name\":\"Cards on staging\",\"caseRefs\":[\"$CARDS\"]}" | jq -r .ref)
call POST "/v1/runs/$CARD_RUN/results/$CARDS/rows/0" '{"status":"passed"}' >/dev/null
call POST "/v1/runs/$CARD_RUN/results/$CARDS/rows/1" '{"status":"passed"}' >/dev/null
call POST "/v1/runs/$CARD_RUN/results/$CARDS/rows/2" '{"status":"failed","message":"The form says the number is too short"}' >/dev/null

# A regression run for 2.1 that two people have worked on for a week, with bugs, one of them fixed since.
R21=$(call GET /v1/projects/SHOP/milestones | jq -r '.[] | select(.name == "2.1") | .id')
REG=$(call POST /v1/projects/SHOP/runs "{\"name\":\"Release 2.1 regression\",\"description\":\"Build 2.1.0-rc2 on staging\",\"scope\":\"all\",\"releaseId\":\"$R21\"}" | jq -r .ref)
assign() { call POST "/v1/runs/$REG/assign" "{\"userId\":\"$1\",\"caseRefs\":[$2]}" >/dev/null; }
assign "$PRIYA" '"SHOP-TC-1","SHOP-TC-2","SHOP-TC-7","SHOP-TC-8","SHOP-TC-14","SHOP-TC-15","SHOP-TC-16","SHOP-TC-19","SHOP-TC-20"'
assign "$ME" '"SHOP-TC-3","SHOP-TC-4","SHOP-TC-5","SHOP-TC-9","SHOP-TC-18","SHOP-TC-11","SHOP-TC-12","SHOP-TC-13","SHOP-TC-17"'
# day tester case status minutes message
while IFS='|' read -r ago who case status mins note; do
  case $who in priya) T=$PRIYA_T ;; *) T=$TOKEN ;; esac
  TOKEN=$T call POST "/v1/runs/$REG/results" "{\"caseRef\":\"SHOP-TC-$case\",\"status\":\"$status\",\"durationMs\":$((mins * 60000)),\"message\":\"$note\"}" >/dev/null
  [ "$case$status" = 5failed ] && COUPON=$(TOKEN=$T call POST "/v1/runs/$REG/results/SHOP-TC-5/defect" '{}' | jq -r .ref)
  db -v key=SHOP -v num="${REG##*-}" -v case="$case" -v ago="$ago" <<'SQL'
WITH r AS (SELECT t.id FROM test_runs t JOIN projects p ON p.id = t.project_id WHERE p.workspace_id = :'ws' AND p.key = :'key' AND t.number = :num),
w AS (SELECT now() - make_interval(days => :ago::int) - make_interval(mins => (:case::int * 7) % 50) AS at)
, h AS (UPDATE history SET at = w.at FROM r, w WHERE entity_type = 'test_run' AND entity_id = r.id AND action = 'result_recorded'
    AND changes->>'case' = 'SHOP-TC-' || :'case' AND history.at > now() - interval '1 minute')
UPDATE test_results SET recorded_at = w.at FROM r, w WHERE run_id = r.id
  AND test_case_id = (SELECT c.id FROM test_cases c JOIN projects p ON p.id = c.project_id WHERE p.workspace_id = :'ws' AND p.key = :'key' AND c.number = :case);
SQL
done <<'RESULTS'
6|priya|1|passed|4|
6|priya|2|passed|3|
6|owner|3|passed|5|
5|priya|8|failed|6|The Pay button stays grey on iPhone SE
5|owner|4|passed|4|
5|owner|5|failed|5|The code takes 10% off twice
5|owner|11|passed|8|
4|owner|12|passed|6|
4|priya|14|passed|4|
2|owner|5|retest|2|Fixed in 2.1.0-rc2, test again
2|owner|13|blocked|3|The support console is down on staging
1|priya|15|passed|4|
1|owner|9|passed|7|
RESULTS
db -v key=SHOP -v num="${REG##*-}" <<'SQL'
UPDATE test_runs t SET created_at = now() - interval '6 days 2 hours' FROM projects p WHERE p.id = t.project_id AND p.workspace_id = :'ws' AND p.key = :'key' AND t.number = :num;
SQL
edit "$COUPON" "{\"severity\":\"major\",\"assigneeId\":\"$ALEX\",\"status\":\"done\"}"
IPHONE=$(TOKEN=$PRIYA_T call POST "/v1/runs/$REG/results/SHOP-TC-8/defect" '{}' | jq -r .ref)
edit "$IPHONE" "{\"severity\":\"critical\",\"assigneeId\":\"$SAM\"}"

if [ -n "${AI_KEY:-}" ]; then
  call PUT /v1/ai/settings "{\"apiKey\":\"$AI_KEY\"}" >/dev/null
  call POST /v1/items/SHOP-6/test-drafts >/dev/null
  call POST /v1/items/SHOP-2/test-design '{"surfaces":["Web","API"],"notes":"Product: a failed payment never creates an order."}' >/dev/null
  call POST /v1/items/SHOP-2/code-summary '{"useAi":true}' >/dev/null
  # A month of AI requests and what people did with them, for AI quality > Trace's own AI. The older
  # instructions for test drafts were kept less often, so the page has two versions to compare.
  db -v key=SHOP <<'SQL'
WITH p AS (SELECT id, workspace_id FROM projects WHERE workspace_id = :'ws' AND key = :'key'),
f(feature, version, calls, first_day, last_day, ms, sent, got) AS (VALUES
  ('draft_tests', 'a41c09e2', 16, 28, 15, 9000, 1900, 2100), ('draft_tests', NULL, 18, 14, 1, 8200, 2300, 1900),
  ('design_tests', NULL, 9, 24, 1, 31000, 9800, 6200), ('assist_reply', NULL, 26, 27, 1, 3100, 1500, 240),
  ('assist_summary', NULL, 14, 20, 1, 3600, 2600, 310), ('triage', NULL, 11, 26, 1, 12500, 5200, 1700))
INSERT INTO ai_calls (workspace_id, project_id, feature, prompt_version, model, error, input_tokens, output_tokens, duration_ms, attempts, masked, outcome, actor, created_at)
SELECT p.workspace_id, p.id, f.feature,
  COALESCE(f.version, (SELECT prompt_version FROM ai_calls c WHERE c.feature = f.feature AND c.project_id = p.id LIMIT 1), left(md5(f.feature), 8)),
  'claude-opus-5-5', CASE WHEN n % 13 = 0 THEN 'rate_limited' END,
  CASE WHEN n % 13 = 0 THEN 0 ELSE f.sent + (n * 137) % 900 END, CASE WHEN n % 13 = 0 THEN 0 ELSE f.got + (n * 71) % 400 END,
  f.ms + (n * 977) % (f.ms / 2) + CASE WHEN n % 9 = 0 THEN f.ms ELSE 0 END, CASE WHEN n % 11 = 0 THEN 2 ELSE 1 END, (n % 4 = 0)::int,
  CASE WHEN n % 13 <> 0 AND f.feature LIKE 'assist%' AND n % 7 <> 0 THEN (ARRAY['used', CASE WHEN f.feature = 'assist_summary' THEN 'used' ELSE 'edited' END, 'used', 'used', 'not_used'])[n % 5 + 1] END,
  'sam@example.com', now() - make_interval(days => f.first_day - (n * (f.first_day - f.last_day)) / f.calls)
FROM p, f, generate_series(1, f.calls) n;
-- Three decided drafts for each request that worked.
INSERT INTO ai_drafts (project_id, work_item_id, kind, status, payload, model, created_by, created_at, decided_by, decided_at, call_id, edited, reject_reason, reject_note)
SELECT c.project_id, (SELECT id FROM work_items w WHERE w.project_id = c.project_id AND w.number = 6), 'test_case', d.status,
  jsonb_build_object('title', CASE WHEN d.status = 'rejected' THEN (ARRAY['Checkout works on every phone', 'Pay by card with a valid card', 'The page loads fast', 'Gift cards can be combined'])[(d.r / 2) % 4 + 1] ELSE 'Kept draft' END,
    'preconditions', '', 'steps', '[]'::jsonb, 'criteria', '[]'::jsonb, 'criterionIds', '[]'::jsonb, 'kind', 'happy_path'),
  c.model, 'sam@example.com', c.created_at, 'priya@example.com', c.created_at + interval '20 minutes', c.id, CASE WHEN d.status = 'accepted' THEN d.r % 3 = 0 END,
  CASE WHEN d.status = 'rejected' THEN (ARRAY['vague', 'duplicate', 'vague', 'wrong'])[(d.r / 2) % 4 + 1] END,
  CASE WHEN d.status = 'rejected' THEN (ARRAY['Name the phones', NULL, 'Say how many seconds', 'Gift cards are not in this story'])[(d.r / 2) % 4 + 1] END
FROM (SELECT c.*, k, row_number() OVER (ORDER BY c.created_at, k) AS i FROM ai_calls c, generate_series(1, 3) k
  WHERE c.workspace_id = :'ws' AND c.actor = 'sam@example.com' AND c.error IS NULL AND c.feature IN ('draft_tests', 'design_tests')) c,
  LATERAL (SELECT c.i::int AS r, CASE WHEN c.i % CASE WHEN c.prompt_version = 'a41c09e2' THEN 2 ELSE 6 END = 0 THEN 'rejected' ELSE 'accepted' END AS status) d;
SQL
  call PUT /v1/ai/settings '{"monthlyTokenLimit":2000000}' >/dev/null
fi
if [ -n "${GH:-}" ]; then
  call POST /v1/projects/SHOP/repositories '{"repo":"acme/shop","token":"fake-github-token","baseUrl":"'"$API"'"}' >/dev/null
fi
if [ -n "${JIRA_SITE:-}" ]; then
  call POST /v1/projects '{"key":"FJ","name":"Moved from Jira","access":"open"}' >/dev/null
  call PUT /v1/jira/settings "{\"site\":\"$JIRA_SITE\",\"email\":\"qa@example.com\",\"token\":\"fake-jira-token\"}" >/dev/null
  call POST /v1/projects/FJ/import/jira-api/sync '{"jql":"project = FJ"}' >/dev/null
  while [ "$(call GET /v1/projects/FJ/import/jira-api/sync | jq -r .status)" = running ]; do sleep 0.5; done
fi
if [ -n "${TR_SITE:-}" ]; then
  call PUT /v1/testrail/settings "{\"site\":\"$TR_SITE\",\"email\":\"qa@example.com\",\"key\":\"fake-testrail-key\"}" >/dev/null
fi
if [ -n "${SHOP_SITE:-}" ]; then # scripts/demo-shop.mjs, followed by the built browser runner
  web_case() { call POST /v1/projects/SHOP/cases "{\"title\":\"$1\",\"feature\":\"Pizza shop\",\"tags\":[\"browser\"],\"itemRefs\":[\"SHOP-6\"],\"steps\":$2}" >/dev/null; }
  web_case "Sign in and see the menu" '[{"action":"Go to \"/login\"","expected":"See \"Sign in\""},{"action":"Type \"ann@example.com\" into \"Email\", then type \"pizza123\" into \"Password\"","expected":"See \"Password\""},{"action":"Click \"Sign in\"","expected":"See \"Welcome back, Ann\""}]'
  web_case "Order a Margherita" '[{"action":"Open \"/login\"","expected":"See \"Sign in\""},{"action":"Sign in as Ann","expected":"The menu opens"},{"action":"Click \"Add Margherita\"","expected":"See \"Cart (1)\""},{"action":"Click \"Cart (1)\"","expected":"See \"Total: $12.50\""},{"action":"Click \"Place order\"","expected":"See \"Order placed\""}]'
  web_case "A coupon lowers the total" '[{"action":"Go to \"/cart\"","expected":"See \"Your cart\""},{"action":"Type \"SAVE10\" into \"Coupon\" and then click \"Apply\"","expected":"See \"Coupon applied\""}]'
  call POST /v1/projects/SHOP/browser-runs "{\"baseUrl\":\"$SHOP_SITE\",\"name\":\"Pizza shop in Chrome\",\"tag\":\"browser\"}" >/dev/null
  TRACE_URL=$API TRACE_TOKEN=$TOKEN TRACE_WORKSPACE=$WS RUNNER_NAME=guide node "$HERE/apps/runner/dist/main.js" --once >/dev/null
fi
# The project plan: registers, a budget, a baseline with work added since, plan pages and AI drafts.
plan() { call "$1" "/v1/projects/SHOP/plan$2" ${3:+"$3"}; }
record() { plan POST /records "$1" | jq -r .id; }
R1=$(record "{\"kind\":\"risk\",\"title\":\"The card provider goes down during the summer sale\",\"ownerId\":\"$SAM\",\"reviewOn\":\"$(day 9)\",\"items\":[\"SHOP-2\"],\"details\":{\"type\":\"threat\",\"probability\":3,\"impact\":5,\"strategy\":\"reduce\",\"response\":\"Offer a second way to pay when cards fail, and practise switching to it.\",\"trigger\":\"More than 5% of card payments fail in 10 minutes\"}}")
plan POST "/records/$R1/work" '{"title":"Practise switching to the second card provider"}' >/dev/null
record "{\"kind\":\"risk\",\"title\":\"The bank sends 3-D Secure test cards late\",\"ownerId\":\"$PRIYA\",\"reviewOn\":\"$(day -1)\",\"details\":{\"type\":\"threat\",\"probability\":4,\"impact\":4,\"strategy\":\"escalate\",\"response\":\"Ask the bank’s account manager this week.\"}}" >/dev/null
record "{\"kind\":\"risk\",\"title\":\"Saved cards bring shoppers back sooner than planned\",\"ownerId\":\"$ME\",\"reviewOn\":\"$(day 20)\",\"items\":[\"SHOP-3\"],\"details\":{\"type\":\"opportunity\",\"probability\":3,\"impact\":3,\"strategy\":\"enhance\",\"response\":\"Offer to save the card on the receipt page.\"}}" >/dev/null
record "{\"kind\":\"risk\",\"title\":\"Discount codes are shared outside the campaign\",\"ownerId\":\"$ALEX\",\"reviewOn\":\"$(day 14)\",\"details\":{\"type\":\"threat\",\"probability\":2,\"impact\":2,\"strategy\":\"accept\"}}" >/dev/null
record '{"kind":"risk","title":"Two testers are away in the last week"}' >/dev/null
C1=$(record "{\"kind\":\"change\",\"title\":\"Show prices with tax in the cart\",\"ownerId\":\"$ALEX\",\"details\":{\"reason\":\"Support gets the same question every day.\",\"scheduleDays\":2,\"costImpact\":1500}}")
plan POST "/records/$C1/decision" '{"approve":true,"note":"Two days now saves support an hour a day."}' >/dev/null
record "{\"kind\":\"change\",\"title\":\"Add gift cards to release 2.0\",\"ownerId\":\"$ME\",\"details\":{\"reason\":\"Marketing wants them for the summer sale.\",\"scopeImpact\":\"Buying a gift card. Paying with one stays in 2.1.\",\"scheduleDays\":8,\"costImpact\":6400,\"qualityImpact\":\"A week less for browser testing.\"}}" >/dev/null
record "{\"kind\":\"stakeholder\",\"title\":\"Customer support team\",\"ownerId\":\"$PRIYA\",\"details\":{\"role\":\"Answers shoppers\",\"influence\":3,\"interest\":5,\"engagement\":\"neutral\",\"wanted\":\"supportive\",\"approach\":\"Show them each new payment message before it ships.\",\"channel\":\"Sprint review\",\"frequency\":\"Every two weeks\"}}" >/dev/null
record "{\"kind\":\"stakeholder\",\"title\":\"Head of marketing\",\"ownerId\":\"$ME\",\"details\":{\"role\":\"Sponsor\",\"influence\":5,\"interest\":4,\"engagement\":\"supportive\",\"wanted\":\"supportive\",\"approach\":\"One page every Friday.\"}}" >/dev/null
record '{"kind":"supplier","title":"Card provider","details":{"buys":"Card payments and saved cards","contract":"subscription"}}' >/dev/null
record '{"kind":"decision","title":"Card numbers never touch our servers","details":{"reason":"The provider’s form keeps us out of most of the card security audit."}}' >/dev/null
record '{"kind":"assumption","title":"The provider’s fees stay the same until summer","details":{"type":"assumption","ifWrong":"The budget needs a change request."}}' >/dev/null
record '{"kind":"lesson","title":"Pairing on the cart sped up reviews","details":{"type":"went_well","recommendation":"Pair on anything that touches money."}}' >/dev/null
plan PUT /budget "{\"currency\":\"USD\",\"hourlyRate\":60,\"contingency\":5000,\"startsOn\":\"$(day -45)\",\"endsOn\":\"$(day 40)\"}" >/dev/null
cost() { plan POST /costs "{\"kind\":\"$1\",\"category\":\"$2\",\"title\":\"$3\",\"amount\":$4${5:+,\"spentOn\":\"$(day "$5")\"}}" >/dev/null; }
cost planned people "Two developers and a tester" 42000
cost planned suppliers "Card provider set-up" 3500
cost planned software "Browser testing service" 1800
cost actual people "Team, first six weeks" 21500 -3
cost actual suppliers "Card provider set-up" 3500 -20
cost actual software "Browser testing service, first half" 900 -31
for k in charter quality_plan; do plan POST /pages "{\"kind\":\"$k\"}" >/dev/null; done
plan POST /baselines '{"note":"Agreed with marketing"}' >/dev/null
item '{"type":"story","title":"Pay with a phone wallet","parentRef":"SHOP-1","storyPoints":5}' >/dev/null
plan PUT /processes/sourcing '{"choice":"elsewhere","reason":"The purchasing team’s system"}' >/dev/null
plan PUT /processes/estimate_resources '{"choice":"not_needed","reason":"The team is fixed for the year"}' >/dev/null
if [ -n "${AI_KEY:-}" ]; then plan POST /drafts '{}' >/dev/null; fi
call PUT /v1/projects/SHOP/case-rules "$RULES" >/dev/null
db <<'SQL'
-- CI runs came in one a day, not all today.
UPDATE test_runs r SET created_at = r.created_at - interval '1 day' * (13 - 2 * r.number), completed_at = r.completed_at - interval '1 day' * (13 - 2 * r.number)
FROM projects p WHERE p.id = r.project_id AND p.workspace_id = :'ws' AND p.key = 'SHOP' AND r.number <= 6;
UPDATE test_results t SET recorded_at = r.created_at FROM test_runs r JOIN projects p ON p.id = r.project_id
WHERE r.id = t.run_id AND p.workspace_id = :'ws' AND p.key = 'SHOP' AND r.number <= 6;
-- The Jira copy ran a while ago, so For you shows the shop's own work.
UPDATE history h SET at = h.at - interval '95 days' FROM projects p WHERE p.id = h.project_id AND p.workspace_id = :'ws' AND p.key = 'FJ';
-- Backlog items appeared over the last month, not all today.
UPDATE work_items w SET created_at = now() - interval '1 day' * (3 + w.number % 21)
FROM projects p WHERE p.id = w.project_id AND p.workspace_id = :'ws' AND p.key = 'SHOP' AND w.number > 20;
SQL
echo "Guide data added to SHOP."
