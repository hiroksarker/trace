#!/usr/bin/env bash
# Fills a fresh workspace with a small, realistic web shop project so you can
# try Trace or take screenshots: a release, a sprint, stories with criteria,
# test cases, five CI runs (one flaky test), bugs, an agent claim and a dashboard.
# Usage: API=http://localhost:3000 INGEST=http://localhost:3001 scripts/seed-demo.sh
# With DATABASE_URL set (and psql installed), the project's history is spread over
# the last two weeks so trend charts have a shape; without it, everything is today.
# Prints the sign-in email, password and workspace id at the end.
set -euo pipefail
API=${API:-http://localhost:3000}
INGEST=${INGEST:-http://localhost:3001}
n=$RANDOM
EMAIL=${EMAIL:-demo$n@example.com}
PASSWORD=${PASSWORD:-$(openssl rand -base64 18)}
TOKEN="" WS=""

call() {
  curl -fsS -X "$1" "$API$2" -H 'content-type: application/json' \
    ${TOKEN:+-H "authorization: Bearer $TOKEN"} ${WS:+-H "x-trace-workspace: $WS"} ${3:+-d "$3"}
}

S=$(call POST /v1/auth/signup "{\"email\":\"$EMAIL\",\"name\":\"Demo\",\"password\":\"$PASSWORD\",\"workspaceName\":\"Acme Shop\"}")
TOKEN=$(echo "$S" | jq -r .token); WS=$(echo "$S" | jq -r .workspace.id)
ME=$(echo "$S" | jq -r '.user.id // empty')
[ -z "$ME" ] && ME=$(call GET /v1/me | jq -r ".workspaces[] | select(.id == \"$WS\") | .user_id")

call POST /v1/projects '{"key":"SHOP","name":"Web shop","access":"open"}' >/dev/null
REL=$(call POST /v1/projects/SHOP/releases '{"name":"2.0","targetDate":"2027-01-31"}' | jq -r .id)
START=$(date -u -d '-4 days' +%F); END=$(date -u -d '+10 days' +%F)
SPRINT=$(call POST /v1/projects/SHOP/sprints "{\"name\":\"Sprint 7\",\"startsOn\":\"$START\",\"endsOn\":\"$END\"}" | jq -r .id)

EPIC=$(call POST /v1/projects/SHOP/items "{\"type\":\"epic\",\"title\":\"Checkout\",\"status\":\"in_progress\",\"priority\":\"high\",\"releaseId\":\"$REL\"}" | jq -r .ref)
story() { # story TITLE STATUS PRIORITY CRITERION...
  local title=$1 status=$2 prio=$3; shift 3
  local crit; crit=$(printf '%s\n' "$@" | jq -R . | jq -sc .)
  call POST /v1/projects/SHOP/items "{\"type\":\"story\",\"title\":\"$title\",\"status\":\"$status\",\"priority\":\"$prio\",\"releaseId\":\"$REL\",\"sprintId\":\"$SPRINT\",\"assigneeId\":\"$ME\",\"parentRef\":\"$EPIC\",\"criteria\":$crit}" | jq -r .ref
}
case_for() { # case_for STORY_REF CRITERION_INDEX TITLE AUTOMATION_KEY
  local ref; ref=$(call POST /v1/projects/SHOP/cases "{\"title\":\"$3\",\"steps\":[{\"action\":\"Run $3\",\"expected\":\"It works\"}],\"automationKey\":\"$4\"}" | jq -r .ref)
  local cid; cid=$(call GET "/v1/items/$1" | jq -r ".criteria[$2].id")
  call POST "/v1/criteria/$cid/coverage" "{\"testCaseRef\":\"$ref\"}" >/dev/null
}

S1=$(story "Pay by card at checkout" in_review urgent "A valid card is charged" "A declined card shows an error" "3-D Secure challenge opens when the bank asks")
S2=$(story "Save cards for next time" in_progress high "Shoppers can save a card" "Saved cards show the last four digits")
S3=$(story "Apply a discount code" todo medium "A valid code lowers the total" "An expired code shows why it failed")
S4=$(story "Order confirmation email" done medium "An email is sent after payment")
S5=$(story "Guest checkout" todo high "Shoppers can pay without an account" "Guests can create an account after paying")
call POST /v1/projects/SHOP/items "{\"type\":\"story\",\"title\":\"Gift cards at checkout\",\"status\":\"backlog\",\"priority\":\"medium\",\"releaseId\":\"$REL\"}" >/dev/null
call POST /v1/projects/SHOP/items "{\"type\":\"task\",\"title\":\"Upgrade the payment SDK\",\"status\":\"todo\",\"priority\":\"high\",\"sprintId\":\"$SPRINT\"}" >/dev/null
call POST /v1/projects/SHOP/items "{\"type\":\"task\",\"title\":\"Add checkout analytics events\",\"status\":\"backlog\",\"priority\":\"low\"}" >/dev/null

case_for "$S1" 0 "Pay with a valid card" "checkout.spec.ts > pays by card"
case_for "$S1" 1 "Declined card shows an error" "checkout.spec.ts > shows decline error"
case_for "$S2" 0 "Save a card" "cards.spec.ts > saves a card"
case_for "$S2" 1 "Saved card shows last four digits" "cards.spec.ts > masks saved card"
case_for "$S3" 0 "Valid discount code" "discount.spec.ts > applies code"
case_for "$S4" 0 "Confirmation email is sent" "email.spec.ts > sends confirmation"

# QA's test cases, TestRail style: in feature folders, each mapped to the story or epic it tests.
folder() { # folder FEATURE CASE_REF... (and map each to the story its criterion belongs to)
  local f=$1; shift
  for c in "$@"; do call PATCH "/v1/cases/$c" "{\"feature\":\"$f\"}" >/dev/null; done
}
folder "Checkout > Payments" SHOP-TC-1 SHOP-TC-2
folder "Checkout > Saved cards" SHOP-TC-3 SHOP-TC-4
folder "Checkout > Discounts" SHOP-TC-5
folder "Notifications > Email" SHOP-TC-6
for m in "SHOP-TC-1 $S1" "SHOP-TC-2 $S1" "SHOP-TC-3 $S2" "SHOP-TC-4 $S2" "SHOP-TC-5 $S3" "SHOP-TC-6 $S4"; do
  set -- $m; call POST "/v1/cases/$1/items" "{\"ref\":\"$2\"}" >/dev/null
done
qa_case() { # qa_case FEATURE ITEM TITLE PRECONDITION "action|expected"...
  local f=$1 item=$2 title=$3 pre=$4; shift 4
  local steps; steps=$(printf '%s\n' "$@" | jq -R 'split("|") | {action: .[0], expected: (.[1] // "")}' | jq -sc .)
  call POST /v1/projects/SHOP/cases "{\"title\":\"$title\",\"feature\":\"$f\",\"preconditions\":\"$pre\",\"steps\":$steps,\"itemRefs\":[\"$item\"]}" | jq -r .ref
}
QA1=$(qa_case "Checkout > Payments" "$S1" "3-D Secure challenge opens for a card that asks" "A test card that needs 3-D Secure" "Add an item and open checkout|The card form shows" "Pay with card 4000 0027 6000 3184|The bank's challenge opens" "Approve the challenge|The order confirmation shows")
QA2=$(qa_case "Checkout > Payments" "$S1" "Pay by card on mobile Safari" "An iPhone with Safari" "Open checkout on the phone|The card form fits the screen" "Type a card number|Focus stays in the field" "Press Pay|The order confirmation shows")
QA3=$(qa_case "Checkout > Guest checkout" "$S5" "Guest pays without an account" "Signed out" "Add an item and open checkout|Checkout offers Continue as guest" "Pay as a guest|The order confirmation shows")
QA4=$(qa_case "Checkout" "$EPIC" "End-to-end checkout smoke" "Staging with test cards" "Add two items, apply SAVE10, pay by card|The order is placed with the discount" "Open the order email|The email shows the right total")
call POST /v1/projects/SHOP/items "{\"issueType\":\"Subtask\",\"title\":\"QA: run the payment cases on mobile\",\"parentRef\":\"$S1\",\"status\":\"in_progress\"}" >/dev/null || true

# Five CI runs. "shows decline error" flips between pass and fail (flaky);
# "applies code" breaks in the last two runs.
result() { # result CLASS NAME PASS(1/0)
  if [ "$3" = 1 ]; then echo "<testcase classname=\"$1\" name=\"$2\" time=\"0.8\"/>"
  else echo "<testcase classname=\"$1\" name=\"$2\" time=\"1.1\"><failure message=\"${4:-assertion failed}\"/></testcase>"; fi
}
for run in 1 2 3 4 5; do
  flaky=$(( run % 2 )); code=$(( run < 4 ))
  xml="<testsuites><testsuite name=\"e2e\">
    $(result checkout.spec.ts "pays by card" 1)
    $(result checkout.spec.ts "shows decline error" $flaky)
    $(result cards.spec.ts "saves a card" 1)
    $(result cards.spec.ts "masks saved card" 1)
    $(result discount.spec.ts "applies code" $code)
    $(result email.spec.ts "sends confirmation" 1)
  </testsuite></testsuites>"
  curl -fsS -X POST "$INGEST/v1/projects/SHOP/junit?name=CI%20%23$((800 + run))&release=$REL&commit=$(printf "abc%04d" $run)" \
    -H "authorization: Bearer $TOKEN" -H "x-trace-workspace: $WS" --data-binary "$xml" >/dev/null
done

# Last night's run broke in four different ways, for failure triage to sort out.
xml="<testsuites><testsuite name=\"e2e\">
  $(result checkout.spec.ts "pays by card" 0 "Expected status 200 but got 500 for order 1042")
  $(result checkout.spec.ts "shows decline error" 0 "Timed out after 5000ms waiting for toast 'Card declined'")
  $(result cards.spec.ts "saves a card" 0 "Expected status 200 but got 500 for order 1043")
  $(result cards.spec.ts "masks saved card" 1)
  $(result discount.spec.ts "applies code" 0 "locator('#promo-input') resolved to 0 elements")
  $(result email.spec.ts "sends confirmation" 0 "connect ECONNREFUSED 10.0.4.12:1025")
</testsuite></testsuites>"
curl -fsS -X POST "$INGEST/v1/projects/SHOP/junit?name=Nightly%20%23806&release=$REL&commit=abc0006" \
  -H "authorization: Bearer $TOKEN" -H "x-trace-workspace: $WS" --data-binary "$xml" >/dev/null

# What each CI commit changed, as CI reports it when it asks for test picks.
changed() { # changed SHA FILE...
  local sha=$1; shift
  call POST /v1/projects/SHOP/test-picks "{\"commit\":\"$sha\",\"files\":$(printf '%s\n' "$@" | jq -R . | jq -sc .)}" >/dev/null
}
changed abc0004 src/discount/codes.ts src/cart/totals.ts
changed abc0005 src/discount/codes.ts
changed abc0006 src/payments/charge.ts src/cards/vault.ts

# A manual regression run for the Checkout epic, TestRail style, part way through.
MRUN=$(call POST /v1/projects/SHOP/runs "{\"name\":\"Release 2.0 regression\",\"description\":\"Build 2.0.0-rc1 on staging\",\"scope\":\"item\",\"itemRef\":\"$EPIC\",\"releaseId\":\"$REL\"}" | jq -r .ref)
res() { call POST "/v1/runs/$MRUN/results" "{\"caseRef\":\"$1\",\"status\":\"$2\",\"message\":\"$3\",\"durationMs\":$4}" >/dev/null; }
res SHOP-TC-3 passed "Saved a Visa and a Mastercard." 240000
res SHOP-TC-4 passed "" 60000
res "$QA1" failed "The challenge never opens; checkout spins and then shows Payment failed. Card 4000 0027 6000 3184, Chrome 131." 480000
res "$QA2" blocked "No iPhone in the lab today." 0
res "$QA3" retest "Passed after a page reload; first try showed a blank page." 300000
res SHOP-TC-6 passed "" 120000
res "$QA4" passed "Total matched the email." 600000
# What's left is on the tester's todo list, and the next milestone has a run of its own.
call POST "/v1/runs/$MRUN/assign" "{\"userId\":\"$ME\"}" >/dev/null
REL21=$(call POST /v1/projects/SHOP/releases '{"name":"2.1","targetDate":"2027-03-15"}' | jq -r .id)
NRUN=$(call POST /v1/projects/SHOP/runs "{\"name\":\"Payments smoke, 2.1 builds\",\"scope\":\"feature\",\"feature\":\"Checkout > Payments\",\"releaseId\":\"$REL21\",\"assignTo\":\"$ME\"}" | jq -r .ref)
call POST "/v1/runs/$NRUN/results" '{"caseRef":"SHOP-TC-1","status":"passed"}' >/dev/null

# The pipeline for the card-payments pull request posts its JUnit report for SHOP-1.
xml="<testsuites><testsuite name=\"e2e\">
  $(result checkout.spec.ts "pays by card" 0 "Expected status 200 but got 502 from /api/charge")
  $(result checkout.spec.ts "shows decline error" 1)
</testsuite></testsuites>"
curl -fsS -X POST "$INGEST/v1/projects/SHOP/junit?name=PR%20%2341%20pipeline&items=$S1&commit=3c4d5e6" \
  -H "authorization: Bearer $TOKEN" -H "x-trace-workspace: $WS" --data-binary "$xml" >/dev/null

# Commits pushed to GitHub that mention a story, through the signed webhook.
GH=$(call PUT /v1/integrations/github)
SECRET=$(echo "$GH" | jq -r .secret); HOOK="$API$(echo "$GH" | jq -r .webhookPath)"
push() { # push SHA STORY MESSAGE FILE
  local body="{\"ref\":\"refs/heads/main\",\"repository\":{\"full_name\":\"acme/shop\"},\"commits\":[{\"id\":\"$1\",\"message\":\"$2 $3\",\"url\":\"https://github.com/acme/shop/commit/$1\",\"author\":{\"username\":\"ann\"},\"added\":[],\"modified\":[\"$4\"],\"removed\":[]}]}"
  local sig; sig="sha256=$(printf '%s' "$body" | openssl dgst -sha256 -hmac "$SECRET" | awk '{print $NF}')"
  curl -fsS -X POST "$HOOK" -H 'content-type: application/json' -H 'x-github-event: push' -H "x-hub-signature-256: $sig" -d "$body" >/dev/null
}
push 1a2b3c4 "$S1" "charge cards through the new gateway" src/payments/charge.ts
push 5d6e7f8 "$S1" "retry declined charges once" src/payments/charge.ts
push 9a8b7c6 "$S2" "store card tokens in the vault" src/cards/vault.ts
push 3c4d5e6 "$S1" "show the gateway error when a charge fails" src/checkout/CardForm.tsx
hook() { # hook EVENT BODY
  local sig; sig="sha256=$(printf '%s' "$2" | openssl dgst -sha256 -hmac "$SECRET" | awk '{print $NF}')"
  curl -fsS -X POST "$HOOK" -H 'content-type: application/json' -H "x-github-event: $1" -H "x-hub-signature-256: $sig" -d "$2" >/dev/null
}
hook pull_request "{\"action\":\"closed\",\"repository\":{\"full_name\":\"acme/shop\"},\"pull_request\":{\"number\":41,\"title\":\"$S1 Card payments through the new gateway\",\"html_url\":\"https://github.com/acme/shop/pull/41\",\"state\":\"closed\",\"merged\":true,\"head\":{\"ref\":\"feature/card-gateway\"},\"user\":{\"login\":\"ann\"}}}"
# Commits that name no item, for the Commits page to suggest where they belong.
loose() { # loose BRANCH SHA AUTHOR MESSAGE FILE...
  local branch=$1 sha=$2 who=$3 msg=$4; shift 4
  hook push "{\"ref\":\"refs/heads/$branch\",\"repository\":{\"full_name\":\"acme/shop\"},\"commits\":[{\"id\":\"$sha\",\"message\":\"$msg\",\"url\":\"https://github.com/acme/shop/commit/$sha\",\"author\":{\"username\":\"$who\"},\"added\":[],\"modified\":$(printf '%s\n' "$@" | jq -R . | jq -sc .),\"removed\":[]}]}"
}
loose "feature/$(echo "$S3" | tr 'A-Z' 'a-z')-stacking" 7e1f0a2 raj "stack discount codes with sale prices" src/discount/codes.ts src/cart/totals.ts
loose main 4b9c2d1 ann "encrypt card tokens at rest" src/cards/vault.ts src/cards/keys.ts
loose main 8f3e6a0 mei "fix focus jump in the card form on iOS" src/checkout/CardForm.tsx
loose main 2d7b5c9 bot "bump stripe-node to 14.2" package.json package-lock.json

call POST /v1/projects/SHOP/items "{\"type\":\"bug\",\"title\":\"Discount code is ignored when the cart has a sale item\",\"severity\":\"major\",\"status\":\"todo\",\"priority\":\"high\",\"releaseId\":\"$REL\"}" >/dev/null
call POST /v1/projects/SHOP/items "{\"type\":\"bug\",\"title\":\"Card form loses focus on mobile Safari\",\"severity\":\"minor\",\"status\":\"in_progress\",\"releaseId\":\"$REL\"}" >/dev/null

# Sprint chores, most of them finished, for the burndown.
for t in "Upgrade the payment SDK" "Add checkout analytics events" "Remove the old cart page" \
         "Translate checkout errors" "Speed up the card form" "Write the release notes"; do
  ref=$(call POST /v1/projects/SHOP/items "{\"type\":\"task\",\"title\":\"$t\",\"status\":\"todo\",\"sprintId\":\"$SPRINT\"}" | jq -r .ref)
  case $t in Translate*|Write*) ;; *) call PATCH "/v1/items/$ref" '{"status":"done"}' >/dev/null ;; esac
done

# QA practice: a refund story whose wording owes role, limit and repeat checks, some
# weak or duplicate cases for case review, exploratory charters and a test plan.
S6=$(story "Refund an order" in_progress high "Only admins can refund an order" "A refund is at most the amount paid" "Refunds are allowed up to 30 days after the order")
qa_case "Orders > Refunds" "$S6" "Admin refunds an order in full" "Signed in as an admin, a paid order of 40.00" "Open the order and press Refund|The refund form shows 40.00" "Refund 40.00|The order status changes to Refunded and the refund history lists 40.00" >/dev/null
qa_case "Orders > Refunds" "$S6" "Refund more than was paid" "Signed in as an admin, a paid order of 40.00" "Refund 40.01|Either an error or a partial refund (or nothing)" >/dev/null
qa_case "Orders > Refunds" "$S6" "Refund button" "" "Open an order as an admin|The refund button is shown" "Press Refund and confirm|A toast appears" >/dev/null
qa_case "Checkout > Payments" "$S1" "Pay with a valid card number" "A test card" "Add an item and open checkout|The card form shows" "Pay with a valid card|The order confirmation shows" >/dev/null
qa_case "Checkout > Payments" "$S1" "Pay with valid card" "A test card" "Add an item and pay with a valid card|Works as expected" >/dev/null
charter() { call POST /v1/projects/SHOP/charters "{\"kind\":\"$1\",\"itemRef\":\"$2\",\"testerId\":\"$ME\"}" | jq -r .id; }
C1=$(charter double_submit "$S1")
call PATCH "/v1/charters/$C1" '{"status":"in_progress"}' >/dev/null
call PATCH "/v1/charters/$C1" '{"status":"done","notes":"Double-clicking Pay on a slow connection placed two orders (1051 and 1052) for one cart. Filed as a bug. Pressing Enter and clicking together was fine: one order. Refresh after success did not re-submit."}' >/dev/null
C2=$(charter session "$S6")
call PATCH "/v1/charters/$C2" '{"status":"in_progress","notes":"Role removed mid-refund: the refund still went through. Checking whether the API re-checks the role."}' >/dev/null
charter open_session "$S2" >/dev/null
call PUT "/v1/projects/SHOP/milestones/$REL/plan" '{"environments":"Staging on build 2.0.0-rc1: Chrome, Firefox and Safari on desktop; Safari on iPhone 15. Stripe test mode.","out_of_scope":"Gift cards (moved to 2.1). Load testing, covered by the platform team."}' >/dev/null

AGENT=$(call POST /v1/tokens "{\"name\":\"claude\",\"kind\":\"agent\",\"workspaceId\":\"$WS\"}" | jq -r .token)
TOKEN=$AGENT call POST /v1/items/$S5/claim >/dev/null

call POST /v1/queries '{"name":"Untested stories","query":"type = story AND status != done AND coverage != full","shared":true}' >/dev/null
call POST /v1/queries '{"name":"My open work","query":"assignee = me AND status != done ORDER BY priority DESC","shared":false}' >/dev/null

call POST /v1/dashboards "{\"name\":\"Checkout health\",\"shared\":true,\"widgets\":[
  {\"id\":\"open\",\"type\":\"count\",\"title\":\"Open\",\"query\":\"project = SHOP AND status != done\",\"tone\":\"open\"},
  {\"id\":\"doing\",\"type\":\"count\",\"title\":\"In progress\",\"query\":\"project = SHOP AND status IN (in_progress, in_review)\",\"tone\":\"progress\"},
  {\"id\":\"bugs\",\"type\":\"count\",\"title\":\"Open bugs\",\"query\":\"project = SHOP AND type = bug AND status != done\",\"tone\":\"critical\"},
  {\"id\":\"done\",\"type\":\"count\",\"title\":\"Done\",\"query\":\"project = SHOP AND status = done\",\"tone\":\"good\"},
  {\"id\":\"progress\",\"type\":\"breakdown\",\"title\":\"Progress\",\"query\":\"project = SHOP\",\"groupBy\":\"status\",\"width\":2},
  {\"id\":\"burndown\",\"type\":\"trend\",\"title\":\"Sprint 7 burndown\",\"query\":\"sprint = \\\"Sprint 7\\\"\",\"days\":14},
  {\"id\":\"top\",\"type\":\"list\",\"title\":\"Top open work\",\"query\":\"project = SHOP AND status != done ORDER BY priority DESC\",\"limit\":5},
  {\"id\":\"ready\",\"type\":\"readiness\",\"title\":\"Release 2.0\",\"releaseId\":\"$REL\"},
  {\"id\":\"runs\",\"type\":\"runs\",\"title\":\"Recent test runs\",\"project\":\"SHOP\"}]}" >/dev/null

# Spread the project over the last two weeks (demo data only): items appear over
# ten days, and each status change lands a day or more after the one before.
if [ -n "${DATABASE_URL:-}" ] && command -v psql >/dev/null; then
  psql -q "$DATABASE_URL" -v ON_ERROR_STOP=1 -v ws="$WS" <<'SQL'
UPDATE work_items w SET created_at = now() - interval '1 day' * CASE WHEN w.type = 'task' THEN 5 ELSE 13 - least(w.number, 9) END
FROM projects p WHERE p.id = w.project_id AND p.workspace_id = :'ws' AND p.key = 'SHOP';
UPDATE history h SET at = least(now() - interval '2 hours', x.created_at + interval '1 day' * (x.rn + x.number % 4))
FROM (SELECT h2.id, w.created_at, w.number, row_number() OVER (PARTITION BY h2.entity_id ORDER BY h2.id) AS rn
      FROM history h2 JOIN work_items w ON w.id = h2.entity_id JOIN projects p ON p.id = w.project_id
      WHERE h2.entity_type = 'work_item' AND p.workspace_id = :'ws' AND p.key = 'SHOP') x
WHERE h.id = x.id;
-- Exploratory sessions took real time.
UPDATE test_charters c SET started_at = c.ended_at - interval '40 minutes'
FROM projects p WHERE p.id = c.project_id AND p.workspace_id = :'ws' AND c.status = 'done';
UPDATE test_charters c SET started_at = now() - interval '25 minutes'
FROM projects p WHERE p.id = c.project_id AND p.workspace_id = :'ws' AND c.status = 'in_progress';
SQL
fi

echo "email:     $EMAIL"
echo "password:  $PASSWORD"
echo "workspace: $WS"
echo "token:     $TOKEN"
