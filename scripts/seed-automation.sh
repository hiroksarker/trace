#!/usr/bin/env bash
# Adds automated tests to the demo project: an environment with a secret, suites of browser and API tests,
# schedules, an exploration with drafts, and a step that was healed. Needs scripts/demo-shop.mjs on :4050 and
# apps/runner built:
#   PORT=4050 node scripts/demo-shop.mjs &
#   TOKEN=... WS=... scripts/seed-automation.sh        # what scripts/seed-demo.sh printed
# With DATABASE_URL too, the runs are spread over the last days.
set -euo pipefail
API=${API:-http://localhost:3000}; KEY=${KEY:-SHOP}; SHOP=${SHOP_SITE:-http://localhost:4050}
here=$(cd "$(dirname "$0")" && pwd)
call() { curl -fsS -X "$1" "$API$2" -H "authorization: Bearer $TOKEN" -H "x-trace-workspace: $WS" -H 'content-type: application/json' ${3:+-d "$3"}; }
P=/v1/projects/$KEY
runner() { TRACE_URL=$API TRACE_TOKEN=$TOKEN TRACE_WORKSPACE=$WS RUNNER_NAME=qa-laptop node "$here/../apps/runner/dist/main.js" --once >/dev/null; }
case_() { call POST $P/cases "$1" | jq -r .ref; }

E1=$(call POST $P/environments "{\"name\":\"Staging\",\"baseUrl\":\"$SHOP\",\"variables\":[{\"name\":\"user\",\"value\":\"ann@example.com\"},{\"name\":\"password\",\"value\":\"pizza123\",\"secret\":true},{\"name\":\"apiKey\",\"value\":\"slice-key\",\"secret\":true}]}" | jq -r .id)
call POST $P/environments '{"name":"Preview","baseUrl":"https://preview.example.com","variables":[{"name":"user","value":"ann@example.com"}]}' >/dev/null

# The shop's button says "Sign in"; this test still calls it "Log in".
SIGNIN=$(case_ '{"title":"Sign in opens the menu","feature":"Slice > Account","type":"automated","tags":["slice-smoke"],"steps":[{"action":"Go to \"/login\"","expected":"See \"Sign in\""},{"action":"Type \"{{user}}\" into \"Email\", then type \"{{password}}\" into \"Password\"","expected":""},{"action":"Click \"Log in\"","expected":"See \"Welcome back, Ann\"; URL contains \"/menu\""}]}')
case_ '{"title":"Order a pizza","feature":"Slice > Orders","type":"automated","tags":["slice-smoke"],"steps":[{"action":"Go to \"/menu\"","expected":"See \"Margherita\""},{"action":"Click \"Add Margherita\"","expected":"See \"Cart (1)\""},{"action":"Click \"Cart (1)\", then click \"Place order\"","expected":"See \"Order placed\""}]}' >/dev/null
COUPON=$(case_ '{"title":"A coupon lowers the total","feature":"Slice > Orders","type":"automated","tags":["slice-regression"],"steps":[{"action":"Go to \"/cart\"","expected":""},{"action":"Type \"SAVE10\" into \"Coupon\", then click \"Apply\"","expected":"See \"Coupon applied\""}]}')
ORDER=$(case_ '{"title":"Orders API: create, read and remove an order","feature":"Slice > API","type":"automated","tags":["slice-api"],"steps":[{"action":"Set header \"Authorization\" to \"Bearer {{apiKey}}\"","expected":""},{"action":"Send POST /api/orders","data":"{\"pizza\": \"Margherita\", \"quantity\": 2, \"note\": \"test {{random}}\"}","expected":"Status is 201; response \"total\" is 25"},{"action":"Save response \"id\" as \"orderId\"","expected":""},{"action":"Send GET /api/orders/{{orderId}}","expected":"Status is 200; response \"status\" is \"placed\"; response takes under 2 seconds"},{"action":"Cleanup: send DELETE /api/orders/{{orderId}}","expected":"Status is 204"}]}')
NOKEY=$(case_ '{"title":"Orders API refuses a request without a key","feature":"Slice > API","type":"automated","tags":["slice-api"],"steps":[{"action":"Send POST /api/orders with {\"pizza\": \"Margherita\"}","expected":"Status is 401; response contains \"Send your key\""}]}')

suite() { call POST $P/suites "$1" | jq -r .id; }
S1=$(suite "{\"name\":\"Smoke\",\"description\":\"Can people sign in and order?\",\"tag\":\"slice-smoke\",\"environmentId\":\"$E1\"}")
S2=$(suite "{\"name\":\"Orders API\",\"tag\":\"slice-api\",\"environmentId\":\"$E1\"}")
S3=$(suite "{\"name\":\"Regression\",\"description\":\"Everything we run before a release\",\"tag\":\"slice-smoke\",\"caseRefs\":[\"$COUPON\",\"$ORDER\",\"$NOKEY\"],\"environmentId\":\"$E1\"}")

when() { call POST $P/suite-schedules "$1" | jq -r .id; }
H1=$(when "{\"suiteId\":\"$S1\",\"every\":\"hour\",\"step\":1,\"atTime\":\"08:00\",\"timezone\":\"Asia/Dhaka\"}")
when "{\"suiteId\":\"$S3\",\"every\":\"week\",\"weekdays\":[1,2,3,4,5],\"atTime\":\"02:00\",\"timezone\":\"Asia/Dhaka\"}" >/dev/null
H3=$(when "{\"suiteId\":\"$S2\",\"every\":\"day\",\"step\":1,\"atTime\":\"06:30\",\"timezone\":\"UTC\"}")
call POST $P/suite-schedules/$H3/pause >/dev/null

for s in $S1 $S2 $S3 $S1 $S2 $S1 $S3 $S2 $S1; do call POST $P/suites/$s/run '{}' >/dev/null; done
X=$(call POST $P/explorations "{\"environmentId\":\"$E1\",\"startPath\":\"/welcome\",\"goal\":\"Ordering a pizza\",\"maxPages\":25}" | jq -r .id)
runner
# Placing an order breaks once, so there is a new failure to look into.
curl -fsS -o /dev/null -X POST "$SHOP/break"
call POST $P/suites/$S1/run '{}' >/dev/null; runner
curl -fsS -o /dev/null -X POST "$SHOP/break"
# Three pages compared with their pictures: one as approved, one that changed since, one still new.
look() { case_ "{\"title\":\"$1 looks right\",\"feature\":\"Slice > Looks\",\"type\":\"automated\",\"tags\":[\"slice-look\"],\"steps\":[{\"action\":\"Go to \\\"$2\\\"\",\"expected\":\"Page looks like \\\"$1\\\"\"}]}" >/dev/null; }
look "Sign in" /login; look Cart /cart
S4=$(suite "{\"name\":\"Looks\",\"description\":\"Do the pages look the way we approved?\",\"tag\":\"slice-look\",\"environmentId\":\"$E1\"}")
call POST $P/suites/$S4/run '{}' >/dev/null; runner
call GET $P/pictures | jq -r '.[] | [.id, .latestVersion] | @tsv' | while read -r id version; do call POST $P/pictures/$id/approve "{\"version\":\"$version\"}" >/dev/null; done
look Menu /menu
curl -fsS -o /dev/null -X POST "$SHOP/restyle"
call POST $P/suites/$S4/run '{}' >/dev/null; runner
curl -fsS -o /dev/null -X POST "$SHOP/restyle"
# Work behind a sign-in: the suite signs in once, and its tests upload a file, answer a pop-up and find a row.
case_ '{"title":"Mark one order ready","feature":"Slice > Kitchen","type":"automated","tags":["slice-kitchen"],"steps":[{"action":"Go to \"/kitchen\"","expected":"See \"All orders today\""},{"action":"Click \"Mark ready\" in the row with \"Noor\"","expected":"See \"Noor'"'"'s order is ready\"; not see \"Pepperoni\""}]}' >/dev/null
case_ '{"title":"Import a price list","feature":"Slice > Kitchen","type":"automated","tags":["slice-kitchen"],"steps":[{"action":"Go to \"/kitchen\"","expected":""},{"action":"Upload \"prices.csv\" to \"Import prices\"","data":"pizza,price\nMargherita,12.5\nPepperoni,14","expected":"See \"2 prices imported from prices.csv\""}]}' >/dev/null
case_ '{"title":"Clear the orders on a phone","feature":"Slice > Kitchen","type":"automated","tags":["slice-kitchen"],"steps":[{"action":"Use a phone screen; go to \"/kitchen\"","expected":"See \"Tap an order to open it\""},{"action":"Accept the pop-up; click \"Clear all orders\"","expected":"See \"No orders waiting\""}]}' >/dev/null
S5=$(suite "{\"name\":\"Kitchen\",\"description\":\"What only signed-in staff can do\",\"tag\":\"slice-kitchen\",\"environmentId\":\"$E1\",\"firstCaseRef\":\"$SIGNIN\"}")
call POST $P/suites/$S5/run '{}' >/dev/null; runner
S6=$(suite "{\"name\":\"Everything\",\"description\":\"The whole shop\",\"tag\":\"slice-smoke\",\"caseRefs\":$(call GET $P/cases | jq -c '[.[] | select(.tags | any(. == "slice-kitchen" or . == "slice-api" or . == "slice-regression")) | .ref]'),\"environmentId\":\"$E1\",\"firstCaseRef\":\"$SIGNIN\"}")
call POST $P/suites/$S6/run '{}' >/dev/null; runner
# With a database to hand, the runs came in over the last days, not all in one minute.
if [ -n "${DATABASE_URL:-}" ]; then
  psql -q "$DATABASE_URL" -v ON_ERROR_STOP=1 -v ws="$WS" -v key="$KEY" <<'SQL'
UPDATE test_runs r SET created_at = r.created_at - interval '19 hours' * (x.n - 1), completed_at = r.completed_at - interval '19 hours' * (x.n - 1)
FROM (SELECT t.id, row_number() OVER (ORDER BY t.number DESC) AS n FROM test_runs t JOIN projects p ON p.id = t.project_id
      WHERE p.workspace_id = :'ws' AND p.key = :'key' AND t.suite_id IS NOT NULL) x WHERE x.id = r.id;
SQL
fi
echo "Automation added to $KEY: suites $S1 $S2 $S3, schedule $H1, exploration $X, healed case $SIGNIN."
